"""Local HTTP inference for the Shopee sentiment checkpoint."""
import hmac
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import torch
from transformers import AutoModelForSequenceClassification, AutoTokenizer


MODEL_DIR = Path(os.environ.get("MODEL_DIR", "/models/sentiment"))
TOKEN = os.environ.get("AI_SERVICE_TOKEN", "")
LABELS = ("negative", "neutral", "positive")
inference_lock = threading.Lock()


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


def analyse(reviews, tokenizer, model, max_length):
    if not isinstance(reviews, list) or len(reviews) > 200:
        raise ValueError("reviews must be an array of at most 200 items")
    valid = []
    for row in reviews:
        if not isinstance(row, dict) or not isinstance(row.get("rating_id"), str) or not isinstance(row.get("comment"), str):
            raise ValueError("each review needs rating_id and comment strings")
        if row["comment"].strip():
            valid.append(row)
    counts = {label: 0 for label in LABELS}
    examples = []
    with inference_lock, torch.inference_mode():
        for offset in range(0, len(valid), 8):
            batch = valid[offset:offset + 8]
            inputs = tokenizer([row["comment"] for row in batch], padding=True, truncation=True,
                               max_length=max_length, return_tensors="pt")
            probabilities = model(**inputs).logits.softmax(dim=-1)
            for row, scores in zip(batch, probabilities):
                index = int(scores.argmax())
                label = LABELS[index]
                counts[label] += 1
                examples.append({"rating_id": row["rating_id"], "label": label,
                                 "comment": row["comment"][:240], "confidence": float(scores[index])})
    total = len(valid)
    if total == 0:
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
    return {"sentiment": sentiment, "total": total, "skipped": len(reviews) - total,
            "counts": counts, "evidence": evidence}


class Handler(BaseHTTPRequestHandler):
    tokenizer = None
    model = None
    max_length = 128

    def respond(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        self.respond(200, {"status": "ok"}) if self.path == "/health" else self.respond(404, {"error": "Not found"})

    def do_POST(self):
        if self.path != "/analyse":
            return self.respond(404, {"error": "Not found"})
        auth = self.headers.get("Authorization", "")
        if not hmac.compare_digest(auth, f"Bearer {TOKEN}"):
            return self.respond(401, {"error": "Unauthorized"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if size < 1 or size > 2_000_000:
                raise ValueError("Body must be 1 to 2,000,000 bytes")
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ValueError("Expected an object")
            result = analyse(data.get("reviews"), self.tokenizer, self.model, self.max_length)
        except (ValueError, TypeError, json.JSONDecodeError) as error:
            return self.respond(400, {"error": str(error)})
        except Exception:
            self.log_error("Inference failed")
            return self.respond(500, {"error": "Inference failed"})
        self.respond(200, result)


if __name__ == "__main__":
    Handler.tokenizer, Handler.model, Handler.max_length = load_model()
    ThreadingHTTPServer(("0.0.0.0", 9000), Handler).serve_forever()
