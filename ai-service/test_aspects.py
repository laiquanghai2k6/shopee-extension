import json
import tempfile
import unittest
from pathlib import Path
#python -m unittest discover -s ai-service -p "test_aspects.py" -v
#(Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned) ; (& c:\Users\ADMIN\Desktop\spe-extension\ai-service\.venv\Scripts\Activate.ps1)
from aspects import ASPECTS, AspectBaseline, features, summarize_aspects, vectorize


def training_rows():
    rows = []
    samples = [
        ("giá rẻ hợp lý đáng tiền", {"price": "positive"}),
        ("giá rẻ quá hời so với chất lượng", {"price": "positive"}),
        ("giá đắt quá không đáng tiền", {"price": "negative"}),
        ("giá đắt hơi cao so với thị trường", {"price": "negative"}),
        ("chất lượng tốt dùng rất bền đẹp", {"quality": "positive"}),
        ("chất lượng tốt vải mềm mịn đẹp", {"quality": "positive"}),
        ("chất lượng kém dễ hỏng quá tệ", {"quality": "negative"}),
        ("chất lượng kém mỏng dính thất vọng", {"quality": "negative"}),
        ("giao hàng nhanh đóng gói cẩn thận", {"delivery": "positive", "packaging": "positive"}),
        ("giao hàng nhanh gói hàng chắc chắn", {"delivery": "positive", "packaging": "positive"}),
        ("giao hàng chậm đóng gói móp méo", {"delivery": "negative", "packaging": "negative"}),
        ("giao hàng chậm hộp rách móp méo", {"delivery": "negative", "packaging": "negative"}),
        ("shop nhiệt tình tư vấn chu đáo", {"shop": "positive"}),
        ("shop nhiệt tình hỗ trợ nhanh", {"shop": "positive"}),
        ("shop thái độ kém trả lời chậm", {"shop": "negative"}),
        ("shop thái độ kém không hỗ trợ", {"shop": "negative"}),
    ]
    for text, overrides in samples:
        row = {"text": text, **{aspect: "not_mentioned" for aspect in ASPECTS}}
        row.update(overrides)
        rows.append(row)
    return rows


class AspectsTest(unittest.TestCase):
    def test_features_and_vectorize_extract_unigrams_bigrams_and_char_ngrams(self):
        feats = features("Giao hàng nhanh 123!")
        self.assertIn("giao", feats)
        self.assertIn("giao hàng", feats)
        self.assertTrue(any(key.startswith("#^gi") for key in feats))
        self.assertNotIn("123", feats)

        vec = vectorize(feats, {"giao": 1.5, "giao hàng": 2.0})
        self.assertAlmostEqual(sum(vec.values()), 1.0, places=6)
        self.assertEqual(vectorize(feats, {}), {})

    def test_fit_rank_predict_and_save_load_roundtrip(self):
        model = AspectBaseline.fit(training_rows())
        ranked = model.rank(["giá rẻ chất lượng tốt giao hàng nhanh", ""])
        self.assertEqual(len(ranked), 2)
        self.assertEqual(ranked[0]["price"][0], "positive")
        self.assertEqual(ranked[0]["delivery"][0], "positive")
        self.assertEqual(ranked[1]["price"][0], "not_mentioned")

        preds = model.predict(["giá rẻ giao hàng nhanh", "   "])
        self.assertEqual(preds[1]["price"], "not_mentioned")

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "baseline.json"
            model.save(path)
            loaded = AspectBaseline.load(path)
            self.assertEqual(loaded.predict(["giá rẻ giao hàng nhanh"]), preds[:1])

            bad_path = Path(tmp) / "bad.json"
            bad_path.write_text(json.dumps({"format": 2}), encoding="utf-8")
            with self.assertRaises(ValueError):
                AspectBaseline.load(bad_path)

    def test_summarize_aspects_counts_labels_and_keeps_one_evidence_per_label(self):
        rows = [
            {"rating_id": "1", "comment": "Giá rẻ hợp lý"},
            {"rating_id": "2", "comment": "Giá quá rẻ luôn"},
            {"rating_id": "3", "comment": "Giá hơi đắt"},
        ]
        preds = [
            {"price": "positive", "quality": "not_mentioned", "delivery": "not_mentioned", "packaging": "not_mentioned", "shop": "not_mentioned"},
            {"price": "positive", "quality": "not_mentioned", "delivery": "not_mentioned", "packaging": "not_mentioned", "shop": "not_mentioned"},
            {"price": "negative", "quality": "not_mentioned", "delivery": "not_mentioned", "packaging": "not_mentioned", "shop": "not_mentioned"},
        ]
        summary = summarize_aspects(rows, preds)
        self.assertEqual(summary["price"]["counts"]["positive"], 2)
        self.assertEqual(summary["price"]["counts"]["negative"], 1)
        self.assertEqual(summary["price"]["counts"]["not_mentioned"], 0)
        self.assertEqual(len(summary["price"]["evidence"]), 2)
        self.assertEqual({e["rating_id"] for e in summary["price"]["evidence"]}, {"1", "3"})
        self.assertEqual(summary["quality"]["counts"]["not_mentioned"], 3)
        self.assertEqual(summary["quality"]["evidence"], [])


if __name__ == "__main__":
    unittest.main()
