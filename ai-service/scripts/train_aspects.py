"""Train and evaluate local aspect classifiers using the manually labelled Shopee CSVs."""

import argparse
import csv
import hashlib
import json
import random
import sys
from collections import Counter
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from aspects import ASPECTS, LABELS, AspectBaseline

ANNOTATIONS = ROOT / "data/annotations"
DEST = ROOT / "models/aspects"
SOURCE = ROOT / "data/clean/shopee.jsonl"


def load_annotations():
    source_bytes = SOURCE.read_bytes()
    digest = hashlib.sha256(source_bytes).hexdigest()
    source = {str(row["rating_id"]): row for row in map(json.loads, source_bytes.splitlines())}
    parts = {}
    for split in ("train", "test"):
        path = ANNOTATIONS / f"shopee_{split}_manual.csv"
        manifest = json.loads(path.with_suffix(".manifest.json").read_text(encoding="utf-8"))
        if manifest["split"] != split or manifest["source_sha256"] != digest:
            raise ValueError(f"Annotation manifest does not match {split} and the current dataset")
        with path.open(encoding="utf-8-sig", newline="") as file:
            rows = list(csv.DictReader(file))
        ids = {row["rating_id"] for row in rows}
        if not rows or len(ids) != len(rows) or len(rows) != manifest["sample_size"]:
            raise ValueError(f"Unexpected sample count or duplicate IDs in {path.name}")
        for row in rows:
            key = row["rating_id"]
            original = source.get(key)
            if not original or any(row[field] != str(original[field])
                                   for field in ("shop_id", "item_id", "stars", "text")):
                raise ValueError(f"Annotation {key} differs from the source review")
            for aspect in ASPECTS:
                if row.get(aspect) not in LABELS:
                    raise ValueError(f"Missing or invalid {aspect} for review {key}")
        parts[split] = rows
    if {r["rating_id"] for r in parts["train"]} & {r["rating_id"] for r in parts["test"]}:
        raise ValueError("Train and test annotations overlap")
    return parts, digest


def f1(tp, support, predicted):
    return 2 * tp / (support + predicted) if support + predicted else 0.0


def metrics(rows, predictions, aspects=ASPECTS):
    results = {}
    for aspect in aspects:
        pairs = Counter((row[aspect], pred[aspect]) for row, pred in zip(rows, predictions, strict=True))
        per_label = {}
        for label in LABELS:
            support = sum(pairs[label, other] for other in LABELS)
            predicted = sum(pairs[other, label] for other in LABELS)
            per_label[label] = {"support": support, "predicted": predicted,
                                "f1": f1(pairs[label, label], support, predicted)}
        mentioned = LABELS[:3]
        relevant = [per_label[label]["f1"] for label in mentioned if per_label[label]["support"]]
        results[aspect] = {
            "accuracy": sum(pairs[label, label] for label in LABELS) / len(rows),
            "mention_f1": f1(sum(pairs[a, b] for a in mentioned for b in mentioned),
                             sum(per_label[label]["support"] for label in mentioned),
                             sum(per_label[label]["predicted"] for label in mentioned)),
            "sentiment_macro_f1": sum(relevant) / len(relevant) if relevant else 0.0,
            "labels": per_label,
        }
    return results


def write_report(path, model, rows, predictions, train_rows, source_digest):
    report = {"model": model, "source_sha256": source_digest,
              "train_rows": len(train_rows), "test_rows": len(rows),
              "train_support": {a: dict(Counter(row[a] for row in train_rows)) for a in ASPECTS},
              "aspects": metrics(rows, predictions)}
    path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    for aspect, result in report["aspects"].items():
        print(f"{aspect:10} mention F1={result['mention_f1']:.3f}  "
              f"sentiment macro-F1={result['sentiment_macro_f1']:.3f}")
    print(f"Report: {path}")


def split_validation(rows):
    products = sorted({(row["shop_id"], row["item_id"]) for row in rows})
    validation_ids = set(random.Random(42).sample(products, max(1, len(products) // 5)))
    validation = [row for row in rows if (row["shop_id"], row["item_id"]) in validation_ids]
    train = [row for row in rows if (row["shop_id"], row["item_id"]) not in validation_ids]
    if not train or not validation:
        raise ValueError("At least two products are required to split training and validation")
    return train, validation


def fit_baseline(rows, aspects=ASPECTS):
    train, validation = split_validation(rows)
    ranked = AspectBaseline.fit(train, aspects).rank([row["text"] for row in validation])
    thresholds = {}
    for aspect in aspects:
        truth = [row[aspect] for row in validation]
        candidates = (0, -1, 1, -2, 2, -3, 3, -4, 4, -6, 6)
        scores = []
        for threshold in candidates:
            predictions = [label if margin > threshold else "not_mentioned"
                           for label, margin in (row[aspect] for row in ranked)]
            score = f1(sum(a == b and a != "not_mentioned" for a, b in zip(truth, predictions)),
                       sum(a != "not_mentioned" for a in truth),
                       sum(b != "not_mentioned" for b in predictions))
            scores.append(score)
        thresholds[aspect] = candidates[scores.index(max(scores))]
    model = AspectBaseline.fit(rows, aspects)
    model.thresholds = thresholds
    return model


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", choices=("baseline", "transformer"), default="baseline")
    parser.add_argument("--epochs", type=int, default=4)
    args = parser.parse_args()
    if args.epochs < 1:
        parser.error("--epochs must be positive")
    parts, digest = load_annotations()
    DEST.mkdir(parents=True, exist_ok=True)
    train, test = parts["train"], parts["test"]
    texts = [row["text"] for row in test]
    if args.model == "baseline":
        model = fit_baseline(train)
        predictions = model.predict(texts)
        model.save(DEST / "baseline.json")
    else:
        from train_aspect_transformer import train_transformer
        predictions = train_transformer(parts, DEST, args.epochs).predict(texts)
    write_report(DEST / f"{args.model}-metrics.json", args.model, test, predictions, train, digest)


if __name__ == "__main__":
    main()
