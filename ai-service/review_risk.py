"""Score observable review patterns with a locally trained classifier."""

import hashlib
import json
import math
from bisect import bisect_left, bisect_right
from collections import Counter

from signals import normalized


SIGNALS = ("duplicate_text", "near_duplicate", "generic_text", "posting_burst")
GENERIC = {"ok", "đẹp", "tốt", "good", "tuyệt", "hàng tốt", "rất tốt", "chất lượng tốt",
           "sản phẩm tốt", "sản phẩm đẹp", "rất hài lòng", "giao hàng nhanh"}
EMBEDDING_SIZE = 24
FEATURE_NAMES = ("duplicate_count", "near_similarity", "shortness", "burst_size", "length", "words",
                 "lexical_diversity", "digit_ratio", "punctuation_ratio", "stars", "has_media",
                 "like_count") + tuple(f"text_hash_{i}" for i in range(EMBEDDING_SIZE))


def text_embedding(words):
    vector = [0.0] * EMBEDDING_SIZE
    for a, b in zip(["", *words], [*words, ""]):
        if not a and not b:
            continue
        code = hashlib.blake2s(f"{a} {b}".encode(), digest_size=4).digest()
        vector[int.from_bytes(code, "big") % len(vector)] += 1 if code[0] & 1 else -1
    norm = math.sqrt(sum(x * x for x in vector)) or 1
    return [value / norm for value in vector]


def observe(rows):
    texts = [normalized(row["comment"]) for row in rows]
    counts = Counter(texts)
    stamps = sorted(row["ctime"] for row in rows if (row.get("ctime") or 0) > 0)
    shingles = []
    for text in texts:
        sample = text[:250]
        shingles.append({sample[i:i + 4] for i in range(len(sample) - 3)} if len(sample) >= 20 else set())
    records = []
    for i, (row, text) in enumerate(zip(rows, texts, strict=True)):
        words = text.split()
        duplicate_count = counts[text] if len(text) >= 20 else 1
        similarity, peer = 0.0, None
        grams = shingles[i]
        if grams:
            for j, other in enumerate(shingles):
                if i == j or not other or min(len(grams), len(other)) < 0.55 * max(len(grams), len(other)):
                    continue
                shared = len(grams & other)
                score = shared / (len(grams) + len(other) - shared)
                if score > similarity:
                    similarity, peer = score, j
                if text == texts[j]:
                    similarity, peer = 1.0, j
                    break
        stamp = row.get("ctime") or 0
        burst = bisect_right(stamps, stamp + 120) - bisect_left(stamps, stamp - 120) if stamp > 0 else 0
        reasons = []
        if duplicate_count > 1:
            reasons.append("duplicate_text")
        elif similarity >= .82:
            reasons.append("near_duplicate")
        if text in GENERIC:
            reasons.append("generic_text")
        if burst >= 4:
            reasons.append("posting_burst")
        raw = row["comment"]
        features = [min(duplicate_count - 1, 5) / 5, similarity,
                    max(0, 1 - len(words) / 8), min(max(0, burst - 1), 12) / 12,
                    min(len(text), 300) / 300, min(len(words), 50) / 50,
                    len(set(words)) / max(1, len(words)), sum(c.isdigit() for c in raw) / max(1, len(raw)),
                    sum(not c.isalnum() and not c.isspace() for c in raw) / max(1, len(raw)),
                    (row.get("rating_star") or 0) / 5, float(bool(row.get("has_media"))),
                    min(max(row.get("like_count") or 0, 0), 20) / 20, *text_embedding(words[:60])]
        records.append({"features": features, "reasons": reasons, "burst": burst,
                        "peer": rows[peer]["comment"][:500] if peer is not None and similarity >= .82 else ""})
    return records


def weak_label(record):
    reasons = record["reasons"]
    if ("duplicate_text" in reasons or "near_duplicate" in reasons or
            {"generic_text", "posting_burst"} <= set(reasons)):
        return 1
    if not reasons and record["features"][1] < .65:
        return 0
    return None


def sigmoid(value):
    return 1 / (1 + math.exp(-max(-60, min(60, value))))


class ReviewRiskModel:
    def __init__(self, artifact):
        if tuple(artifact["features"]) != FEATURE_NAMES:
            raise ValueError("Review-risk feature schema mismatch")
        self.kind = artifact["kind"]
        self.artifact = artifact
        if self.kind not in {"logistic", "lightgbm"}:
            raise ValueError("Unknown review-risk model kind")
        self.threshold = artifact["threshold"]

    @classmethod
    def load(cls, path):
        return cls(json.loads(path.read_text(encoding="utf-8")))

    def score(self, features):
        if self.kind == "logistic":
            raw = self.artifact["bias"] + sum(w * x for w, x in zip(self.artifact["weights"], features, strict=True))
        else:
            raw = 0.0
            for node in self.artifact["trees"]:
                while "leaf_value" not in node:
                    feature = features[node["split_feature"]]
                    node = node["left_child"] if feature <= node["threshold"] else node["right_child"]
                raw += node["leaf_value"]
        return sigmoid(raw)

    def summarize(self, rows, scores=None):
        ranked = []
        for row, record in zip(rows, observe(rows), strict=True):
            score = self.score(record["features"])
            if scores is not None:
                scores[row["rating_id"]] = round(score, 3)
            if score >= self.threshold and record["reasons"]:
                ranked.append({"rating_id": row["rating_id"], "comment": row["comment"][:240],
                               "reasons": record["reasons"], "score": round(score, 3)})
        ranked.sort(key=lambda row: (-row["score"], row["rating_id"]))
        return {"model": self.kind, "review_count": len(rows), "flagged_count": len(ranked),
                "examples": ranked[:5]}
