"""Local HTTP inference for the Shopee sentiment checkpoint."""
import hmac
import json
import logging
import os
import re
import threading
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

import torch
from fastapi import FastAPI, HTTPException, Request, Response
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Histogram, generate_latest
from starlette.concurrency import run_in_threadpool
from transformers import AutoModelForSequenceClassification, AutoTokenizer
from aspects import AspectBaseline, summarize_aspects
from review_relevance import REASONS, exclusion_reason
from relevance_model import E5Encoder, RelevanceSuggestions
from review_chat import PASSAGE_LIMIT, REVIEW_LIMIT, ReviewChat, new_corpus
from review_risk import ReviewRiskModel
from report_details import insufficient_feedback, report_details
from signals import review_warnings


MODEL_DIR = Path(os.environ.get("MODEL_DIR", "/models/sentiment"))
ASPECT_DIR = Path(os.environ.get("ASPECT_DIR", str(MODEL_DIR.parent / "aspects")))
RISK_MODEL = Path(os.environ.get("RISK_MODEL", str(MODEL_DIR.parent / "review-risk/model.json")))
TOKEN = os.environ.get("AI_SERVICE_TOKEN", "")
LABELS = ("negative", "neutral", "positive")
REPORT_LABELS = (*LABELS, "insufficient")
MAX_REVIEWS = REVIEW_LIMIT
MAX_BODY_BYTES = 72_000_000
MAX_CHAT_BYTES = 40_000_000
inference_lock = threading.Lock()
logger = logging.getLogger(__name__)
request_logger = logging.getLogger("ai_service.requests")
request_logger.setLevel(logging.INFO)
request_logger.propagate = False
if not request_logger.handlers:
    request_handler = logging.StreamHandler()
    request_handler.setFormatter(logging.Formatter("%(message)s"))
    request_logger.addHandler(request_handler)


def load_model():
    if not TOKEN:
        raise RuntimeError("AI_SERVICE_TOKEN is required")
    if not (MODEL_DIR / "dataset.json").is_file():
        raise RuntimeError("Shopee-trained model not found: missing dataset.json")
    if not (MODEL_DIR / "model.safetensors").is_file():
        raise RuntimeError("Shopee-trained model not found: missing model.safetensors")
    length = int((MODEL_DIR / "max_length.txt").read_text(encoding="utf-8"))
    torch.set_num_threads(min(4, os.cpu_count() or 1))
    tokenizer = AutoTokenizer.from_pretrained(str(MODEL_DIR), local_files_only=True)
    model = AutoModelForSequenceClassification.from_pretrained(str(MODEL_DIR), local_files_only=True)
    if model.config.num_labels != 3:
        raise RuntimeError("Expected a three-class sentiment model")
    model.eval()
    return tokenizer, model, length


def analyse(reviews, tokenizer, model, max_length, aspect_model=None, risk_model=None,
            product_title=None, relevance_model=None):
    if not isinstance(reviews, list) or len(reviews) > MAX_REVIEWS:
        raise ValueError(f"reviews must be an array of at most {MAX_REVIEWS} items")
    if product_title is not None and (
            not isinstance(product_title, str) or not product_title.strip() or len(product_title) > 500):
        raise ValueError("product_title must be a nonempty string of at most 500 characters")
    with_text = []
    valid = []
    exclusions = dict.fromkeys(REASONS, 0)
    excluded_examples = []
    star_counts = {str(star): 0 for star in range(1, 6)}
    sentiment_by_star = {str(star): dict.fromkeys(REPORT_LABELS, 0) for star in range(1, 6)}
    for row in reviews:
        if not isinstance(row, dict) or not isinstance(row.get("rating_id"), str) or not isinstance(row.get("comment"), str):
            raise ValueError("each review needs rating_id and comment strings")
        for field in ("rating_star", "ctime", "like_count"):
            if field in row and (type(row[field]) is not int or row[field] < 0):
                raise ValueError(f"{field} must be a nonnegative integer")
        if "has_media" in row and type(row["has_media"]) is not bool:
            raise ValueError("has_media must be a boolean")
        star = str(row.get("rating_star"))
        if star in star_counts:
            star_counts[star] += 1
        if not row["comment"].strip():
            continue
        with_text.append(row)
        reason = exclusion_reason(row["comment"], product_title)
        if reason is None:
            valid.append(row)
            continue
        exclusions[reason] += 1
        if len(excluded_examples) < 5:
            excluded_examples.append({"rating_id": row["rating_id"],
                                      "comment": row["comment"][:240], "reason": reason})
    counts = dict.fromkeys(REPORT_LABELS, 0)
    examples = []
    predictions = {}
    for row in valid:
        if insufficient_feedback(row["comment"]):
            predictions[row["rating_id"]] = ("insufficient", 1.0)
            counts["insufficient"] += 1
            sentiment_by_star[star]["insufficient"] += 1
    substantive = [row for row in valid if row["rating_id"] not in predictions]
    with inference_lock, torch.inference_mode():
        for offset in range(0, len(substantive), 8):
            batch = substantive[offset:offset + 8]
            inputs = tokenizer([row["comment"] for row in batch], padding=True, truncation=True,
                               max_length=max_length, return_tensors="pt")
            probabilities = model(**inputs).logits.softmax(dim=-1)
            for row, scores in zip(batch, probabilities):
                index = int(scores.argmax())
                label = LABELS[index]
                counts[label] += 1
                predictions[row["rating_id"]] = (label, float(scores[index]))
                sentiment_by_star[str(row["rating_star"])][label] += 1
                examples.append({"rating_id": row["rating_id"], "label": label,
                                 "comment": row["comment"][:240], "confidence": float(scores[index])})
    total = len(valid)
    if not substantive:
        sentiment = "unknown"
    elif counts["positive"] >= total * 0.6:
        sentiment = "positive"
    elif counts["negative"] >= total * 0.6:
        sentiment = "negative"
    elif counts["neutral"] >= total * 0.6:
        sentiment = "neutral"
    else:
        sentiment = "mixed"
    evidence = []
    for label in ("negative", "positive", "neutral"):
        candidates = (item for item in examples if item["label"] == label)
        evidence.extend(sorted(candidates, key=lambda item: item["confidence"], reverse=True)[:2])
    for item in evidence:
        del item["confidence"]
    result = {"sentiment": sentiment, "total": total, "skipped": len(reviews) - total,
              "counts": counts, "star_counts": star_counts, "sentiment_by_star": sentiment_by_star, "evidence": evidence,
              "review_filter": {"empty_count": len(reviews) - len(with_text),
                                "reason_counts": exclusions, "examples": excluded_examples}}
    aspect_predictions = []
    if aspect_model is not None and valid:
        with inference_lock:
            aspect_predictions = aspect_model.predict([row["comment"] for row in valid])
        result["aspects"] = summarize_aspects(valid, aspect_predictions)
        result["aspects_by_star"] = {
            str(star): summarize_aspects(
                [row for row in valid if row["rating_star"] == star],
                [prediction for row, prediction in zip(valid, aspect_predictions, strict=True) if row["rating_star"] == star],
            ) for star in range(1, 6)
        }
    risk_scores = {}
    if risk_model is not None:
        result["review_risk"] = risk_model.summarize(valid, risk_scores)
    result["review_warnings"] = review_warnings(valid, predictions, risk_scores)
    if relevance_model is not None and product_title and valid:
        try:
            with inference_lock:
                result["review_relevance"] = relevance_model.summarize(valid, product_title)
        except Exception:
            logger.exception("Review relevance suggestions failed")
    result["chat_corpus"] = new_corpus(product_title, valid)
    result["report_details"], taste = report_details(valid, predictions, aspect_predictions, product_title)
    if taste is not None:
        result["taste"] = taste
    return result


@asynccontextmanager
async def lifespan(application):
    application.state.sentiment = load_model()
    application.state.aspect = None
    application.state.risk = None
    application.state.relevance = None
    if os.environ.get("ASPECT_MODEL", "baseline") == "transformer":
        from aspect_transformer import AspectTransformer
        application.state.aspect = AspectTransformer.load(MODEL_DIR, ASPECT_DIR / "transformer.safetensors")
    elif (ASPECT_DIR / "baseline.json").is_file():
        application.state.aspect = AspectBaseline.load(ASPECT_DIR / "baseline.json")
    if RISK_MODEL.is_file():
        application.state.risk = ReviewRiskModel.load(RISK_MODEL)
    models = MODEL_DIR.parent
    encoder_dir = models / "multilingual-e5-small"
    if os.environ.get("RELEVANCE_SUGGESTIONS") == "1":
        try:
            application.state.relevance = RelevanceSuggestions.load(
                models / "relevance-e5-review-embedding/model.json", encoder_dir,
            )
        except Exception:
            logger.exception("Could not load E5 relevance suggestions")
    encoder = application.state.relevance.encoder if application.state.relevance else None
    if encoder is None and encoder_dir.is_dir():
        try:
            encoder = E5Encoder(encoder_dir)
        except Exception:
            logger.exception("Could not load E5 for review chat")
    application.state.chat = ReviewChat(
        encoder, inference_lock, os.environ.get("CHAT_OLLAMA_URL", ""),
        os.environ.get("CHAT_OLLAMA_MODEL", ""), float(os.environ.get("CHAT_MIN_COSINE", "0.85")),
    )
    try:
        yield
    finally:
        if application.state.chat.executor:
            application.state.chat.executor.shutdown(cancel_futures=True)


app = FastAPI(lifespan=lifespan)
http_requests = Counter(
    "ai_http_requests_total", "HTTP requests handled by the AI service", ["method", "route", "status"],
)
http_request_duration = Histogram(
    "ai_http_request_duration_seconds", "HTTP request duration in seconds", ["method", "route", "status"],
    buckets=(0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 120, 300),
)
server_errors = Counter(
    "ai_http_server_errors_total", "Server errors by category", ["route", "reason"],
)
reviews_processed = Counter(
    "ai_reviews_processed_total", "Reviews successfully processed by the analyse endpoint",
)


@app.middleware("http")
async def record_http_metrics(request: Request, call_next):
    if request.url.path == "/metrics":
        return await call_next(request)
    start = time.perf_counter()
    status = 500
    reason = "unexpected"
    supplied_request_id = request.headers.get("x-request-id", "")
    request_id = supplied_request_id if re.fullmatch(r"[A-Za-z0-9-]{1,64}", supplied_request_id) else uuid.uuid4().hex
    try:
        response = await call_next(request)
        status = response.status_code
        reason = "dependency_unavailable" if status == 503 else "http_5xx"
        response.headers["X-Request-Id"] = request_id
        return response
    finally:
        route = request.scope.get("route")
        route_name = getattr(route, "path", "unmatched")
        duration = time.perf_counter() - start
        http_requests.labels(request.method, route_name, str(status)).inc()
        http_request_duration.labels(request.method, route_name, str(status)).observe(duration)
        if status >= 500:
            server_errors.labels(route_name, reason).inc()
        log_line = json.dumps({
            "event": "ai_http_request",
            "request_id": request_id,
            "method": request.method,
            "route": route_name,
            "status": status,
            "duration_ms": round(duration * 1000, 3),
        })
        request_logger.info(log_line)


@app.get("/metrics", include_in_schema=False)
def metrics():
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)


async def request_data(request, limit):
    auth = request.headers.get("authorization", "").encode()
    if not TOKEN or not hmac.compare_digest(auth, f"Bearer {TOKEN}".encode()):
        raise HTTPException(401, "Unauthorized")
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > limit:
            raise HTTPException(413, "Request body too large")
        body.extend(chunk)
    try:
        data = json.loads(body)
        if not isinstance(data, dict):
            raise ValueError("Expected an object")
        return data
    except ValueError as error:
        raise HTTPException(400, "Expected a JSON object") from error


@app.get("/health")
def health(request: Request):
    state = request.app.state
    return {
        "status": "ok",
        "models": {
            "sentiment": True,
            "aspect": type(state.aspect).__name__ if state.aspect is not None else None,
            "review_risk": state.risk is not None,
            "relevance": state.relevance is not None,
            "embedding": state.chat.encoder is not None,
            "ollama_model": state.chat.model or None,
        },
    }


@app.post("/analyse")
@app.post("/analyze", include_in_schema=False)
async def analyse_endpoint(request: Request):
    data = await request_data(request, MAX_BODY_BYTES)
    state = request.app.state
    try:
        result = await run_in_threadpool(
            analyse, data.get("reviews"), *state.sentiment, state.aspect, state.risk,
            data.get("product_title"), state.relevance,
        )
    except ValueError as error:
        raise HTTPException(400, str(error)) from error
    await run_in_threadpool(state.chat.prepare, result["chat_corpus"])
    reviews_processed.inc(result["total"])
    return result


@app.post("/embed")
async def embed_endpoint(request: Request):
    data = await request_data(request, 32_000)
    text = data.get("text")
    encoder = getattr(request.app.state.chat, "encoder", None)
    if not isinstance(text, str) or not text.strip() or len(text) > 4_000:
        raise HTTPException(400, "text must be a nonempty string of at most 4000 characters")
    if encoder is None:
        raise HTTPException(503, "Embedding model is unavailable")
    vectors = await run_in_threadpool(encoder.encode, [text])
    return {"embedding": vectors[0].tolist()}


@app.post("/chat")
async def chat_endpoint(request: Request):
    data = await request_data(request, MAX_CHAT_BYTES)
    corpus, counts = data.get("corpus"), data.get("counts")
    summary = data.get("summary") or {}
    product_info = data.get("product_info")
    if (not isinstance(corpus, dict) or not isinstance(corpus.get("reviews"), list)
            or (corpus.get("product_title") is not None
                and (not isinstance(corpus["product_title"], str) or len(corpus["product_title"]) > 500))
            or len(corpus["reviews"]) > MAX_REVIEWS
            or not isinstance(summary, dict)
            or (product_info is not None and not isinstance(product_info, dict))
            or not isinstance(counts, dict) or not set(LABELS) <= counts.keys() <= set(REPORT_LABELS)
            or any(type(value) is not int or value < 0 for value in counts.values())):
        raise HTTPException(400, "Invalid analysis snapshot")
    for row in corpus["reviews"]:
        if (not isinstance(row, dict) or not isinstance(row.get("rating_id"), str)
                or not row["rating_id"].isascii() or not row["rating_id"].isdecimal()
                or len(row["rating_id"]) > 40
                or not isinstance(row.get("comment"), str) or len(row["comment"]) > PASSAGE_LIMIT
                or (row.get("rating_star") is not None
                    and (type(row["rating_star"]) is not int or not 1 <= row["rating_star"] <= 5))):
            raise HTTPException(400, "Invalid review in analysis snapshot")
    try:
        return await run_in_threadpool(request.app.state.chat.answer, data.get("question"), {
            "reviews": [{key: row.get(key) for key in ("rating_id", "rating_star", "comment")}
                        for row in corpus["reviews"]],
            "product_title": corpus.get("product_title"),
        }, counts, summary, data.get("previous_question"), product_info)
    except (ValueError, TypeError, KeyError) as error:
        raise HTTPException(400, str(error)) from error


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=9000)
