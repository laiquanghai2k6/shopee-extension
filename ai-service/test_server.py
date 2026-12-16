import asyncio
import contextlib
import importlib
import json
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest import mock


def _ensure_server_module():
    """Import server.py, stubbing heavy ML/ASGI deps only if absent in local Python."""
    injected = []

    if "torch" not in sys.modules:
        try:
            importlib.import_module("torch")
        except ImportError:
            torch_stub = types.ModuleType("torch")
            torch_stub.set_num_threads = lambda n: None
            torch_stub.inference_mode = contextlib.nullcontext
            sys.modules["torch"] = torch_stub
            injected.append("torch")

    if "fastapi" not in sys.modules:
        try:
            importlib.import_module("fastapi")
        except ImportError:
            fastapi_stub = types.ModuleType("fastapi")

            class HTTPException(Exception):
                def __init__(self, status_code, detail=""):
                    super().__init__(detail)
                    self.status_code = status_code
                    self.detail = detail

            class FastAPI:
                def __init__(self, lifespan=None):
                    self.lifespan = lifespan
                    self.state = types.SimpleNamespace()

                def get(self, path, **kwargs):
                    return lambda fn: fn

                def post(self, path, **kwargs):
                    return lambda fn: fn

            class Request:
                pass

            fastapi_stub.FastAPI = FastAPI
            fastapi_stub.HTTPException = HTTPException
            fastapi_stub.Request = Request
            sys.modules["fastapi"] = fastapi_stub
            injected.append("fastapi")

    if "starlette.concurrency" not in sys.modules:
        try:
            importlib.import_module("starlette.concurrency")
        except ImportError:
            starlette_stub = types.ModuleType("starlette")
            concurrency_stub = types.ModuleType("starlette.concurrency")

            async def run_in_threadpool(func, *args, **kwargs):
                return func(*args, **kwargs)

            concurrency_stub.run_in_threadpool = run_in_threadpool
            starlette_stub.concurrency = concurrency_stub
            sys.modules["starlette"] = starlette_stub
            sys.modules["starlette.concurrency"] = concurrency_stub
            injected.extend(["starlette", "starlette.concurrency"])

    if "transformers" not in sys.modules:
        try:
            importlib.import_module("transformers")
        except ImportError:
            tf_stub = types.ModuleType("transformers")

            class AutoTokenizer:
                @classmethod
                def from_pretrained(cls, *args, **kwargs):
                    return cls()

            class AutoModelForSequenceClassification:
                @classmethod
                def from_pretrained(cls, *args, **kwargs):
                    return cls()

            tf_stub.AutoTokenizer = AutoTokenizer
            tf_stub.AutoModelForSequenceClassification = AutoModelForSequenceClassification
            sys.modules["transformers"] = tf_stub
            injected.append("transformers")

    if "relevance_model" not in sys.modules:
        try:
            importlib.import_module("relevance_model")
        except ImportError:
            rel_stub = types.ModuleType("relevance_model")
            rel_stub.E5Encoder = type("E5Encoder", (), {})
            rel_stub.RelevanceSuggestions = type("RelevanceSuggestions", (), {})
            sys.modules["relevance_model"] = rel_stub
            injected.append("relevance_model")

    server_mod = importlib.import_module("server")
    return server_mod, injected


class FakeRowProb:
    def __init__(self, probs):
        self._probs = probs

    def argmax(self):
        return max(range(len(self._probs)), key=lambda i: self._probs[i])

    def __getitem__(self, idx):
        return self._probs[idx]


class FakeLogits:
    def __init__(self, rows):
        self._rows = rows

    def softmax(self, dim=-1):
        return [FakeRowProb(row) for row in self._rows]


class FakeSentimentModel:
    def __init__(self, label_probs_by_text, num_labels=3):
        self.label_probs_by_text = label_probs_by_text
        self.config = types.SimpleNamespace(num_labels=num_labels)
        self.eval_called = False

    def eval(self):
        self.eval_called = True

    def __call__(self, texts):
        rows = [self.label_probs_by_text.get(text, [0.1, 0.2, 0.7]) for text in texts]
        return types.SimpleNamespace(logits=FakeLogits(rows))


def fake_tokenizer(texts, **kwargs):
    return {"texts": texts}


class FakeRequest:
    def __init__(self, state, headers=None, chunks=None):
        self.app = types.SimpleNamespace(state=state)
        self.headers = {k.lower(): v for k, v in (headers or {}).items()}
        self._chunks = chunks if chunks is not None else [b"{}"]

    async def stream(self):
        for chunk in self._chunks:
            yield chunk


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server, cls._injected = _ensure_server_module()

    def test_load_model_validates_token_files_and_num_labels(self):
        s = self.server
        with tempfile.TemporaryDirectory() as tmp:
            model_dir = Path(tmp)
            with mock.patch.object(s, "TOKEN", ""), mock.patch.object(s, "MODEL_DIR", model_dir):
                with self.assertRaisesRegex(RuntimeError, "AI_SERVICE_TOKEN"):
                    s.load_model()

            with mock.patch.object(s, "TOKEN", "secret"), mock.patch.object(s, "MODEL_DIR", model_dir):
                with self.assertRaisesRegex(RuntimeError, "dataset.json"):
                    s.load_model()

                (model_dir / "dataset.json").write_text("{}", encoding="utf-8")
                with self.assertRaisesRegex(RuntimeError, "model.safetensors"):
                    s.load_model()

                (model_dir / "model.safetensors").write_bytes(b"weights")
                (model_dir / "max_length.txt").write_text("128", encoding="utf-8")

                bad_model = FakeSentimentModel({}, num_labels=2)
                with (
                    mock.patch.object(s.AutoTokenizer, "from_pretrained", return_value=fake_tokenizer),
                    mock.patch.object(s.AutoModelForSequenceClassification, "from_pretrained", return_value=bad_model),
                ):
                    with self.assertRaisesRegex(RuntimeError, "three-class"):
                        s.load_model()

                good_model = FakeSentimentModel({}, num_labels=3)
                with (
                    mock.patch.object(s.AutoTokenizer, "from_pretrained", return_value=fake_tokenizer),
                    mock.patch.object(s.AutoModelForSequenceClassification, "from_pretrained", return_value=good_model),
                ):
                    tok, mdl, length = s.load_model()
                    self.assertIs(tok, fake_tokenizer)
                    self.assertIs(mdl, good_model)
                    self.assertEqual(length, 128)
                    self.assertTrue(good_model.eval_called)

    def test_analyse_validates_inputs(self):
        s = self.server
        model = FakeSentimentModel({})

        with self.assertRaises(ValueError):
            s.analyse("not-a-list", fake_tokenizer, model, 128)
        with self.assertRaises(ValueError):
            s.analyse([], fake_tokenizer, model, 128, product_title="   ")
        with self.assertRaises(ValueError):
            s.analyse([{"rating_id": 123, "comment": "ok"}], fake_tokenizer, model, 128)
        with self.assertRaises(ValueError):
            s.analyse([{"rating_id": "1", "comment": "ok", "rating_star": -1}], fake_tokenizer, model, 128)
        with self.assertRaises(ValueError):
            s.analyse([{"rating_id": "1", "comment": "ok", "has_media": "yes"}], fake_tokenizer, model, 128)

    def test_analyse_accepts_exact_review_and_title_limits(self):
        s = self.server
        model = FakeSentimentModel({})
        reviews = [{"rating_id": str(i), "comment": " "} for i in range(s.MAX_REVIEWS)]

        result = s.analyse(reviews, fake_tokenizer, model, 128, product_title="x" * 500)
        self.assertEqual(result["total"], 0)
        self.assertEqual(result["skipped"], s.MAX_REVIEWS)

        with self.assertRaisesRegex(ValueError, "at most"):
            s.analyse(reviews + [{"rating_id": "extra", "comment": " "}], fake_tokenizer, model, 128)
        with self.assertRaisesRegex(ValueError, "product_title"):
            s.analyse([], fake_tokenizer, model, 128, product_title="x" * 501)

    def test_analyse_sentiment_branches_and_optional_models(self):
        s = self.server
        # unknown sentiment (no substantive reviews: empty + insufficient)
        res_unknown = s.analyse(
            [
                {"rating_id": "1", "comment": "   ", "rating_star": 5},
                {"rating_id": "2", "comment": "Mới nhận hàng chưa dùng thử", "rating_star": 5},
            ],
            fake_tokenizer,
            FakeSentimentModel({}),
            128,
        )
        self.assertEqual(res_unknown["sentiment"], "unknown")
        self.assertEqual(res_unknown["counts"]["insufficient"], 1)
        self.assertEqual(res_unknown["review_filter"]["empty_count"], 1)

        # positive, negative, neutral, mixed branches
        cases = [
            ("positive", [0.05, 0.05, 0.90]),
            ("negative", [0.90, 0.05, 0.05]),
            ("neutral", [0.05, 0.90, 0.05]),
        ]
        for expected, probs in cases:
            text = f"Sản phẩm bánh tráng vị {expected} ăn rất rõ vị"
            res = s.analyse(
                [{"rating_id": "10", "comment": text, "rating_star": 4}],
                fake_tokenizer,
                FakeSentimentModel({text: probs}),
                128,
            )
            self.assertEqual(res["sentiment"], expected)

        # mixed + aspect + risk + relevance (success & failure) + excluded spam + food taste
        pos_text = "Bánh ăn rất ngon, giòn thơm, giao hàng nhanh"
        neg_text = "Bánh bị ỉu, giao hàng chậm, ăn rất dở"
        spam_text = "Giá chỉ 50k liên hệ em ngay để mua nhé"
        model = FakeSentimentModel({
            pos_text: [0.05, 0.05, 0.90],
            neg_text: [0.90, 0.05, 0.05],
        })
        aspect_model = mock.Mock()
        aspect_model.predict.return_value = [
            {"price": "not_mentioned", "quality": "positive", "delivery": "positive", "packaging": "not_mentioned", "shop": "not_mentioned"},
            {"price": "not_mentioned", "quality": "negative", "delivery": "negative", "packaging": "not_mentioned", "shop": "not_mentioned"},
        ]
        risk_model = mock.Mock()
        risk_model.summarize.return_value = {"model": "logistic", "review_count": 2, "flagged_count": 0, "examples": []}
        relevance_model = mock.Mock()
        relevance_model.summarize.return_value = {"model": "e5", "flagged_count": 0, "examples": []}

        rows = [
            {"rating_id": "101", "comment": pos_text, "rating_star": 5, "ctime": 1000, "has_media": True, "like_count": 2},
            {"rating_id": "102", "comment": neg_text, "rating_star": 1, "ctime": 1010, "has_media": False, "like_count": 0},
            {"rating_id": "103", "comment": spam_text, "rating_star": 5},
        ]
        res_mixed = s.analyse(
            rows,
            fake_tokenizer,
            model,
            128,
            aspect_model=aspect_model,
            risk_model=risk_model,
            product_title="Bánh tráng trộn Tây Ninh",
            relevance_model=relevance_model,
        )
        self.assertEqual(res_mixed["sentiment"], "mixed")
        self.assertEqual(res_mixed["total"], 2)
        self.assertEqual(res_mixed["skipped"], 1)
        self.assertIn("aspects", res_mixed)
        self.assertIn("review_risk", res_mixed)
        self.assertIn("review_relevance", res_mixed)
        self.assertIn("taste", res_mixed)

        # Relevance exception should be caught and logged without failing analyse()
        failing_rel = mock.Mock()
        failing_rel.summarize.side_effect = RuntimeError("e5 failed")
        res_fallback = s.analyse(
            rows[:2],
            fake_tokenizer,
            model,
            128,
            product_title="Bánh tráng trộn Tây Ninh",
            relevance_model=failing_rel,
        )
        self.assertNotIn("review_relevance", res_fallback)

    def test_http_endpoints_health_auth_analyse_and_chat(self):
        s = self.server
        chat_mock = mock.Mock()
        chat_mock.encoder = None
        chat_mock.model = "shopee-review-qwen"
        chat_mock.prepare.return_value = None
        chat_mock.answer.return_value = {"answer": "Sản phẩm được khen nhiều.", "sources": []}

        state = types.SimpleNamespace(
            sentiment=(fake_tokenizer, FakeSentimentModel({}), 128),
            aspect=None,
            risk=None,
            relevance=None,
            chat=chat_mock,
        )

        # GET /health
        health = s.health(FakeRequest(state))
        self.assertEqual(health["status"], "ok")
        self.assertTrue(health["models"]["sentiment"])
        self.assertEqual(health["models"]["ollama_model"], "shopee-review-qwen")

        with mock.patch.object(s, "TOKEN", "tok-123"):
            # 401 unauthorized
            with self.assertRaises(s.HTTPException) as ctx:
                asyncio.run(s.request_data(FakeRequest(state, headers={"authorization": "Bearer wrong"}), 1024))
            self.assertEqual(ctx.exception.status_code, 401)

            # 413 body too large
            with self.assertRaises(s.HTTPException) as ctx:
                asyncio.run(
                    s.request_data(
                        FakeRequest(state, headers={"authorization": "Bearer tok-123"}, chunks=[b"x" * 20]),
                        10,
                    )
                )
            self.assertEqual(ctx.exception.status_code, 413)

            # A request body at the byte limit is accepted; one byte over is rejected.
            exact_payload = b'{"ok":true}'
            exact = asyncio.run(s.request_data(
                FakeRequest(state, headers={"authorization": "Bearer tok-123"}, chunks=[exact_payload]),
                len(exact_payload),
            ))
            self.assertEqual(exact, {"ok": True})
            with self.assertRaises(s.HTTPException) as ctx:
                asyncio.run(s.request_data(
                    FakeRequest(state, headers={"authorization": "Bearer tok-123"},
                                chunks=[exact_payload + b" "]),
                    len(exact_payload),
                ))
            self.assertEqual(ctx.exception.status_code, 413)

            # 400 non-object JSON
            with self.assertRaises(s.HTTPException) as ctx:
                asyncio.run(
                    s.request_data(
                        FakeRequest(state, headers={"authorization": "Bearer tok-123"}, chunks=[b"[1,2]"]),
                        1024,
                    )
                )
            self.assertEqual(ctx.exception.status_code, 400)

            # POST /analyse success
            payload = json.dumps({
                "reviews": [{"rating_id": "1", "comment": "Hàng rất tốt và bền đẹp", "rating_star": 5}],
                "product_title": "Áo thun cotton",
            }).encode()
            res = asyncio.run(
                s.analyse_endpoint(
                    FakeRequest(state, headers={"authorization": "Bearer tok-123"}, chunks=[payload])
                )
            )
            self.assertEqual(res["total"], 1)
            chat_mock.prepare.assert_called_once()

            # POST /analyse invalid payload -> 400
            bad_analyse = json.dumps({"reviews": "invalid"}).encode()
            with self.assertRaises(s.HTTPException) as ctx:
                asyncio.run(
                    s.analyse_endpoint(
                        FakeRequest(state, headers={"authorization": "Bearer tok-123"}, chunks=[bad_analyse])
                    )
                )
            self.assertEqual(ctx.exception.status_code, 400)

            # POST /chat invalid snapshot -> 400
            bad_chat = json.dumps({"corpus": None, "counts": {}}).encode()
            with self.assertRaises(s.HTTPException) as ctx:
                asyncio.run(
                    s.chat_endpoint(
                        FakeRequest(state, headers={"authorization": "Bearer tok-123"}, chunks=[bad_chat])
                    )
                )
            self.assertEqual(ctx.exception.status_code, 400)

            # POST /chat invalid review inside corpus -> 400
            bad_review_chat = json.dumps({
                "corpus": {"reviews": [{"rating_id": "abc", "comment": "hi", "rating_star": 5}]},
                "counts": {"positive": 1, "neutral": 0, "negative": 0},
                "question": "Có tốt không?",
            }).encode()
            with self.assertRaises(s.HTTPException) as ctx:
                asyncio.run(
                    s.chat_endpoint(
                        FakeRequest(state, headers={"authorization": "Bearer tok-123"}, chunks=[bad_review_chat])
                    )
                )
            self.assertEqual(ctx.exception.status_code, 400)

            # POST /chat valid -> 200
            valid_chat = json.dumps({
                "corpus": {
                    "product_title": "Áo thun cotton",
                    "reviews": [{"rating_id": "101", "comment": "Vải mát mặc thích", "rating_star": 5}],
                },
                "counts": {"positive": 1, "neutral": 0, "negative": 0},
                "question": "Vải có mát không?",
            }).encode()
            chat_res = asyncio.run(
                s.chat_endpoint(
                    FakeRequest(state, headers={"authorization": "Bearer tok-123"}, chunks=[valid_chat])
                )
            )
            self.assertEqual(chat_res["answer"], "Sản phẩm được khen nhiều.")

            # Chat accepts exact review-count and passage-length limits.
            chat_mock.answer.side_effect = None
            chat_mock.answer.return_value = {"answer": "ok"}
            max_reviews_chat = json.dumps({
                "corpus": {"reviews": [
                    {"rating_id": str(i), "comment": "x"} for i in range(s.MAX_REVIEWS)
                ]},
                "counts": {"positive": 0, "neutral": 0, "negative": 0},
                "question": "ok",
            }).encode()
            max_chat_response = asyncio.run(s.chat_endpoint(
                FakeRequest(state, headers={"authorization": "Bearer tok-123"}, chunks=[max_reviews_chat])
            ))
            self.assertEqual(max_chat_response["answer"], "ok")

            over_reviews_chat = json.dumps({
                "corpus": {"reviews": [
                    {"rating_id": str(i), "comment": "x"} for i in range(s.MAX_REVIEWS + 1)
                ]},
                "counts": {"positive": 0, "neutral": 0, "negative": 0},
                "question": "ok",
            }).encode()
            with self.assertRaises(s.HTTPException) as ctx:
                asyncio.run(s.chat_endpoint(
                    FakeRequest(state, headers={"authorization": "Bearer tok-123"}, chunks=[over_reviews_chat])
                ))
            self.assertEqual(ctx.exception.status_code, 400)

            exact_passage_chat = json.dumps({
                "corpus": {"reviews": [{"rating_id": "1", "comment": "x" * 1200}]},
                "counts": {"positive": 0, "neutral": 0, "negative": 0},
                "question": "ok",
            }).encode()
            asyncio.run(s.chat_endpoint(
                FakeRequest(state, headers={"authorization": "Bearer tok-123"}, chunks=[exact_passage_chat])
            ))
            over_passage_chat = json.dumps({
                "corpus": {"reviews": [{"rating_id": "1", "comment": "x" * 1201}]},
                "counts": {"positive": 0, "neutral": 0, "negative": 0},
                "question": "ok",
            }).encode()
            with self.assertRaises(s.HTTPException) as ctx:
                asyncio.run(s.chat_endpoint(
                    FakeRequest(state, headers={"authorization": "Bearer tok-123"}, chunks=[over_passage_chat])
                ))
            self.assertEqual(ctx.exception.status_code, 400)

            # POST /chat ValueError from chat.answer -> 400
            chat_mock.answer.side_effect = ValueError("empty question")
            with self.assertRaises(s.HTTPException) as ctx:
                asyncio.run(
                    s.chat_endpoint(
                        FakeRequest(state, headers={"authorization": "Bearer tok-123"}, chunks=[valid_chat])
                    )
                )
            self.assertEqual(ctx.exception.status_code, 400)


if __name__ == "__main__":
    unittest.main()
