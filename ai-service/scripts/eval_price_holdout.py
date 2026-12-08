"""Compare price-only baselines on products held out of both fits."""

import csv
import json
import random
import re
from collections import Counter

from train_aspects import ANNOTATIONS, DEST, LABELS, SOURCE, fit_baseline, load_annotations, metrics


def product(row):
    return str(row["shop_id"]), str(row["item_id"])


def text_key(row):
    return " ".join(re.findall(r"\w+", row["text"].casefold()))


def read_supplement(existing):
    with (ANNOTATIONS / "shopee_price_supplement.csv").open(encoding="utf-8-sig", newline="") as file:
        labels = list(csv.DictReader(file))
    ids = {row["rating_id"] for row in labels}
    if not labels or len(ids) != len(labels) or ids & existing:
        raise ValueError("Price supplement must contain unique IDs outside the original annotations")
    source = {str(row["rating_id"]): row for row in map(json.loads, SOURCE.read_bytes().splitlines())}
    if not ids <= source.keys() or any(row["price"] not in LABELS for row in labels):
        raise ValueError("Price supplement contains an unknown review ID or invalid price label")
    return [{**source[row["rating_id"]], "price": row["price"]} for row in labels]


def main():
    original, digest = load_annotations()
    annotated = original["train"] + original["test"]
    products = sorted({product(row) for row in annotated})
    held_out = set(random.Random(42).sample(products, max(1, len(products) // 4)))
    extra = read_supplement({row["rating_id"] for row in annotated})
    test_original = [row for row in annotated if product(row) in held_out]
    test_extra = [row for row in extra if product(row) in held_out]
    test = test_original + test_extra
    test_text = {text_key(row) for row in test}
    train = [row for row in original["train"] if product(row) not in held_out and text_key(row) not in test_text]
    extra_train = [row for row in extra if product(row) not in held_out and text_key(row) not in test_text]
    if not all((train, extra_train, test_original, test_extra)):
        raise ValueError("The price comparison requires original and supplemental samples on both sides")

    report = {"source_sha256": digest, "test_products": sorted(held_out),
              "train_products": sorted({product(row) for row in train + extra_train}),
              "test_support": dict(Counter(row["price"] for row in test)),
              "test_original_rows": len(test_original), "test_targeted_rows": len(test_extra), "models": {}}
    for name, rows in (("original", train), ("with_price_supplement", train + extra_train)):
        model = fit_baseline(rows, aspects=("price",))
        tests = {}
        for cohort, subset in (("all", test), ("original", test_original), ("targeted", test_extra)):
            predictions = model.predict([row["text"] for row in subset])
            tests[cohort] = metrics(subset, predictions, aspects=("price",))["price"]
        report["models"][name] = {"train_rows": len(rows), "test": tests}
        print(f"{name}: train={len(rows)} test={len(test)} "
              f"mention F1={tests['all']['mention_f1']:.3f} "
              f"sentiment macro-F1={tests['all']['sentiment_macro_f1']:.3f}")
    print(f"Test products={len(held_out)}; original rows={len(test_original)}; targeted rows={len(test_extra)}")
    print(f"Test support={report['test_support']}")
    DEST.mkdir(parents=True, exist_ok=True)
    path = DEST / "price-holdout-metrics.json"
    path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Report: {path}")


if __name__ == "__main__":
    main()
