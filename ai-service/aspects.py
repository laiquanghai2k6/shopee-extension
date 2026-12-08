"""Local aspect classification and aggregation for Shopee reviews."""

import json
import math
import re
import unicodedata
from collections import Counter


ASPECTS = ("price", "quality", "delivery", "packaging", "shop")
LABELS = ("negative", "neutral", "positive", "not_mentioned")


def features(text):
    words = re.findall(r"[^\W\d_]+", unicodedata.normalize("NFC", text).casefold())
    result = Counter(words)
    result.update(f"{a} {b}" for a, b in zip(words, words[1:]))
    for word in words:
        padded = f"^{word}$"
        for size in (3, 4):
            result.update(f"#{padded[i:i + size]}" for i in range(len(padded) - size + 1))
    return result


def vectorize(counts, idf):
    weighted = {term: (1 + math.log(count)) * idf[term]
                for term, count in counts.items() if term in idf}
    norm = sum(weighted.values())
    return {term: weight / norm for term, weight in weighted.items()}


class AspectBaseline:
    def __init__(self, idf, classifiers, thresholds=None):
        self.idf = idf
        self.classifiers = classifiers
        self.thresholds = thresholds or dict.fromkeys(ASPECTS, 0.0)

    @classmethod
    def fit(cls, rows, aspects=ASPECTS):
        documents = [features(row["text"]) for row in rows]
        frequency = Counter(term for doc in documents for term in doc)
        idf = {term: math.log((1 + len(rows)) / (1 + count)) + 1
               for term, count in sorted(frequency.items()) if count >= 2}
        vectors = [vectorize(doc, idf) for doc in documents]
        classifiers = {}
        for aspect in aspects:
            label_counts = Counter(row[aspect] for row in rows)
            totals = {label: Counter() for label in label_counts}
            for row, vector in zip(rows, vectors):
                totals[row[aspect]].update(vector)
            classifiers[aspect] = {}
            for label, weights in totals.items():
                alpha = 0.05
                classifiers[aspect][label] = {
                    "prior": math.log(label_counts[label] / len(rows)),
                    "default": math.log(alpha / (sum(weights.values()) + alpha * len(idf))),
                    "weights": {term: math.log1p(weight / alpha) for term, weight in weights.items()},
                }
        return cls(idf, classifiers)

    @classmethod
    def load(cls, path):
        data = json.loads(path.read_text(encoding="utf-8"))
        if data["format"] != 1:
            raise ValueError("Unsupported aspect baseline format")
        return cls(data["idf"], data["classifiers"], data["thresholds"])

    def save(self, path):
        temporary = path.with_suffix(".tmp")
        temporary.write_text(json.dumps({"format": 1, "idf": self.idf,
                                         "classifiers": self.classifiers,
                                         "thresholds": self.thresholds}), encoding="utf-8")
        temporary.replace(path)

    def rank(self, texts):
        results = []
        for text in texts:
            vector = vectorize(features(text), self.idf)
            result = {}
            for aspect, classes in self.classifiers.items():
                scores = {
                    label: 0.5 * params["prior"] + 12 * sum(
                        weight * (params["default"] + params["weights"].get(term, 0))
                        for term, weight in vector.items())
                    for label, params in classes.items()
                }
                mentioned = {label: score for label, score in scores.items() if label != "not_mentioned"}
                if mentioned and vector:
                    best = max(mentioned, key=mentioned.get)
                    result[aspect] = (best, mentioned[best] - scores.get("not_mentioned", -math.inf))
                else:
                    result[aspect] = ("not_mentioned", -math.inf)
            results.append(result)
        return results

    def predict(self, texts):
        return [{aspect: label if margin > self.thresholds[aspect] else "not_mentioned"
                 for aspect, (label, margin) in row.items()} for row in self.rank(texts)]


def summarize_aspects(rows, predictions):
    result = {}
    for aspect in ASPECTS:
        counts = dict.fromkeys(LABELS, 0)
        examples = {}
        for row, prediction in zip(rows, predictions, strict=True):
            label = prediction[aspect]
            counts[label] += 1
            if label != "not_mentioned" and label not in examples:
                examples[label] = {"rating_id": row["rating_id"], "label": label,
                                   "comment": row["comment"][:240]}
        result[aspect] = {"counts": counts, "evidence": list(examples.values())}
    return result
