"""Explainable review warning signals; none of these proves a review is fake."""
import re
import unicodedata
from collections import Counter


def clean_text(value):
    return " ".join(unicodedata.normalize("NFC", value).split()) if isinstance(value, str) else ""


def words(text):
    return re.findall(r"[^\W_]+", clean_text(text).casefold())


def normalized(text):
    text = unicodedata.normalize("NFC", text).casefold()
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", text)).strip()


def review_warnings(reviews, predictions):
    """Return bounded examples; predictions map rating ID to (label, confidence)."""
    normalized_by_id = {row["rating_id"]: normalized(row["comment"]) for row in reviews}
    frequencies = Counter(value for value in normalized_by_id.values() if len(value) >= 20)
    examples = []
    reason_counts = Counter()
    warning_count = 0
    for row in reviews:
        review_id = row["rating_id"]
        content = normalized_by_id[review_id]
        reasons = []
        if len(content) >= 20 and frequencies[content] >= 2:
            reasons.append("duplicate_text")
        if content in {"ok", "tốt", "đẹp", "good", "tuyệt", "hàng tốt", "rất tốt"}:
            reasons.append("generic_text")
        label, confidence = predictions[review_id]
        stars = row.get("rating_star")
        if confidence >= .8 and ((stars in (1, 2) and label == "positive") or
                                   (stars in (4, 5) and label == "negative")):
            reasons.append("rating_text_mismatch")
        if reasons:
            warning_count += 1
            reason_counts.update(reasons)
            if len(examples) < 5:
                examples.append({"rating_id": review_id, "comment": row["comment"][:240],
                                 "reasons": reasons})
    return {"warning_count": warning_count,
            "reason_counts": {reason: reason_counts[reason] for reason in
                              ("duplicate_text", "generic_text", "rating_text_mismatch")},
            "examples": examples}
