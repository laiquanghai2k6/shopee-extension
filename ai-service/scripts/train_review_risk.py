"""Train on weak labels and evaluate independently annotated Shopee reviews."""

import argparse
import csv
import hashlib
import json
import math
import random
import sys
from collections import Counter, defaultdict
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from review_risk import FEATURE_NAMES, ReviewRiskModel, observe, sigmoid, weak_label
from signals import normalized

RAW = ROOT.parent / "received"
DEST = ROOT / "models/review-risk"
ANNOTATIONS = ROOT / "data/annotations/shopee_review_risk_test.csv"
LABELS = {"suspicious": 1, "no_clear_signal": 0, "uncertain": None}


def load_examples():
    products = defaultdict(dict)
    for path in sorted(RAW.glob("*.json")):
        data = json.loads(path.read_bytes())
        product = (str(data["shopid"]), str(data["itemid"]))
        for rating in data["ratings"]:
            stars = rating.get("rating_star")
            if rating.get("cmtid") is None or type(stars) is not int or not 1 <= stars <= 5:
                continue
            comment = rating.get("comment")
            if not isinstance(comment, str) or not comment.strip():
                continue
            ident = str(rating["cmtid"])
            products[product][ident] = {"rating_id": ident, "comment": comment[:5000],
                                        "rating_star": stars, "ctime": max(0, int(rating.get("ctime") or 0)),
                                        "has_media": bool(rating.get("images") or rating.get("videos")),
                                        "like_count": int(rating.get("like_count") or 0)}
    keys = sorted(products)
    if len(keys) < 5:
        raise ValueError("At least five products are needed for separate train, validation and test groups")
    random.Random(42).shuffle(keys)
    size = max(1, len(keys) // 5)
    # Leave the seeded test products untouched. Use volume to avoid a tiny validation set.
    candidates = sorted(keys[size:], key=lambda key: len(products[key]), reverse=True)
    validation = candidates[1:1 + size]
    parts = {"test": keys[:size], "validation": validation,
             "train": [key for key in keys[size:] if key not in validation]}
    result = {name: [] for name in parts}
    digest = hashlib.sha256()
    for part, product_keys in parts.items():
        for product in product_keys:
            rows = sorted(products[product].values(), key=lambda row: (row["ctime"], row["rating_id"]),
                          reverse=True)
            digest.update(json.dumps([part, product, rows], ensure_ascii=False, sort_keys=True).encode())
            for start in range(0, len(rows), 200):
                batch = rows[start:start + 200]
                for row, record in zip(batch, observe(batch), strict=True):
                    result[part].append({**row, **record, "shop_id": product[0], "item_id": product[1],
                                         "weak": weak_label(record)})
    # Text templates repeated across products must not be memorized from training.
    held_out = {normalized(row["comment"]) for name in ("validation", "test")
                for row in result[name] if len(normalized(row["comment"])) >= 20}
    result["train"] = [row for row in result["train"] if normalized(row["comment"]) not in held_out]
    print("Reviews by split:", {part: len(rows) for part, rows in result.items()}, flush=True)
    return result, digest.hexdigest(), parts


def metrics(truth, predicted):
    counts = Counter(zip(truth, predicted, strict=True))
    tp, fp, fn, tn = counts[1, 1], counts[0, 1], counts[1, 0], counts[0, 0]
    return {"precision": tp / (tp + fp) if tp + fp else 0.0,
            "recall": tp / (tp + fn) if tp + fn else 0.0,
            "f1": 2 * tp / (2 * tp + fp + fn) if tp + fp + fn else 0.0,
            "tp": tp, "fp": fp, "fn": fn, "tn": tn}


def logistic(rows, imbalance):
    weights = [0.0] * len(FEATURE_NAMES)
    bias = 0.0
    rng = random.Random(42)
    for epoch in range(18):
        rng.shuffle(rows)
        rate = .045 / (1 + epoch / 8)
        for row in rows:
            x, y = row["features"], row["weak"]
            score = sigmoid(bias + sum(w * value for w, value in zip(weights, x, strict=True)))
            error = (score - y) * (imbalance if y else 1)
            bias -= rate * error
            weights = [w - rate * (error * value + .0005 * w) for w, value in zip(weights, x, strict=True)]
    return {"weights": weights, "bias": bias}


def lightgbm(rows, imbalance):
    from lightgbm import LGBMClassifier
    import numpy as np

    estimator = LGBMClassifier(n_estimators=80, num_leaves=15, min_child_samples=25, learning_rate=.06,
                               scale_pos_weight=imbalance, random_state=42, verbosity=-1, n_jobs=2)
    matrix = np.asarray([row["features"] for row in rows])
    estimator.fit(matrix, [row["weak"] for row in rows])
    trees = [tree["tree_structure"] for tree in estimator.booster_.dump_model()["tree_info"]]
    probe = ReviewRiskModel({"kind": "lightgbm", "features": FEATURE_NAMES, "threshold": .5, "trees": trees})
    for row, expected in zip(rows[:50], estimator.predict_proba(matrix[:50])[:, 1], strict=True):
        if abs(probe.score(row["features"]) - expected) > 1e-8:
            raise RuntimeError("Portable LightGBM scores diverge from the trained classifier")
    return {"trees": trees}


def train(parts, kind, digest, groups):
    fit, validation, test = ([row for row in parts[name] if row["weak"] is not None]
                             for name in ("train", "validation", "test"))
    counts = Counter(row["weak"] for row in fit)
    if min(counts[0], counts[1]) < 5 or any(len({r["weak"] for r in split}) != 2 for split in (validation, test)):
        raise ValueError("Not enough weak labels in each product split")
    imbalance = min(20, math.sqrt(counts[0] / counts[1]))
    artifact = {"features": FEATURE_NAMES, "kind": kind, "source_sha256": digest, "threshold": .5,
                **(logistic(fit, imbalance) if kind == "logistic" else lightgbm(fit, imbalance))}
    model = ReviewRiskModel(artifact)

    def report(rows, threshold):
        scores = [model.score(row["features"]) for row in rows]
        return metrics([row["weak"] for row in rows],
                       [int(score >= threshold and bool(row["reasons"])) for row, score in zip(rows, scores, strict=True)])

    thresholds = [i / 100 for i in range(5, 100, 5)]
    best = max(thresholds, key=lambda threshold: (report(validation, threshold)["f1"], threshold))
    artifact["threshold"] = best
    weak_report = {"label_source": "heuristics", "fit_class_counts": dict(counts), "model": kind,
                   "threshold": best, "product_split": groups, "validation": report(validation, best),
                   "test": report(test, best), "unlabelled_rows": {n: sum(r["weak"] is None for r in rows)
                                                                    for n, rows in parts.items()}}
    DEST.mkdir(parents=True, exist_ok=True)
    write_json(DEST / "model.json", artifact)
    write_json(DEST / "weak-metrics.json", weak_report)
    print("Weak-label test:", weak_report["test"])


def write_json(path, content):
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(content, indent=2), encoding="utf-8")
    temporary.replace(path)


def export(rows, digest, count, refresh):
    if count < 1 or count > len(rows):
        raise ValueError(f"Sample count must be between 1 and {len(rows)}")
    rng = random.Random(232)
    representative = rng.sample(rows, max(1, count * 3 // 5))
    used = {row["rating_id"] for row in representative}
    candidates = [row for row in rows if row["rating_id"] not in used and row["reasons"]]
    targeted = rng.sample(candidates, min(count - len(representative), len(candidates)))
    used.update(row["rating_id"] for row in targeted)
    remaining = [row for row in rows if row["rating_id"] not in used]
    representative.extend(rng.sample(remaining, count - len(representative) - len(targeted)))
    sample = representative + targeted
    rng.shuffle(sample)
    path = ANNOTATIONS
    if path.exists():
        if not refresh:
            raise FileExistsError(f"Refusing to overwrite {path}")
        with path.open(encoding="utf-8-sig", newline="") as file:
            if any(row["label"].strip() for row in csv.DictReader(file)):
                raise ValueError("Refusing to replace an annotation export with labels")
    columns = ("shop_id", "item_id", "rating_id", "rating_star", "ctime", "burst", "comment", "peer", "label")
    temporary = path.with_suffix(".tmp")
    with temporary.open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=columns, extrasaction="ignore")
        writer.writeheader()
        for row in sample:
            safe = {**row}
            for field in ("comment", "peer"):
                if safe[field].lstrip().startswith(("=", "+", "-", "@")):
                    safe[field] = "'" + safe[field]
            writer.writerow(safe)
    temporary.replace(path)
    write_json(path.with_suffix(".manifest.json"), {"source_sha256": digest,
                                                    "ids": [row["rating_id"] for row in sample],
                                                    "targeted_ids": [row["rating_id"] for row in targeted]})
    print(f"Exported {len(sample)} reviews for independent annotation: {path}")


def evaluate(rows, digest):
    path = ANNOTATIONS
    manifest = json.loads(path.with_suffix(".manifest.json").read_text(encoding="utf-8"))
    model = ReviewRiskModel.load(DEST / "model.json")
    if digest != manifest["source_sha256"] or digest != model.artifact["source_sha256"]:
        raise ValueError("The annotation set, trained model and raw data must use the same snapshot")
    with path.open(encoding="utf-8-sig", newline="") as file:
        labels = list(csv.DictReader(file))
    if sorted(row["rating_id"] for row in labels) != sorted(manifest["ids"]):
        raise ValueError("Annotation review IDs differ from the exported sample")
    held_out = {row["rating_id"]: row for row in rows}
    targeted = set(manifest["targeted_ids"])
    cohorts = {"random_sample": [], "signal_sample": []}
    for annotation in labels:
        code = annotation["label"].strip().lower()
        row = held_out.get(annotation["rating_id"])
        if code not in LABELS or row is None:
            raise ValueError(f"Missing or invalid held-out label for {annotation['rating_id']}")
        if LABELS[code] is None:
            continue
        cohort = "signal_sample" if row["rating_id"] in targeted else "random_sample"
        cohorts[cohort].append((LABELS[code],
                                int(model.score(row["features"]) >= model.threshold and bool(row["reasons"])),
                                int(bool(row["reasons"]))))
    all_rows = cohorts["random_sample"] + cohorts["signal_sample"]
    if {row[0] for row in all_rows} != {0, 1}:
        raise ValueError("The annotated test must contain at least one review in each decisive class")
    report = {"model_type": model.kind, "source_sha256": digest, "independent_annotations": len(all_rows),
              "uncertain_skipped": len(labels) - len(all_rows), "cohorts": {}}
    for name, sample in cohorts.items():
        if sample:
            truth, ranked, rules = zip(*sample)
            report["cohorts"][name] = {"reviews": len(sample), "model": metrics(truth, ranked),
                                       "observable_rules": metrics(truth, rules)}
    write_json(DEST / "manual-metrics.json", report)
    print(json.dumps(report, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("train", "export", "evaluate"))
    parser.add_argument("--model", choices=("logistic", "lightgbm"), default="logistic")
    parser.add_argument("--count", type=int, default=250)
    parser.add_argument("--refresh-unlabelled", action="store_true")
    args = parser.parse_args()
    parts, digest, groups = load_examples()
    if args.action == "train":
        train(parts, args.model, digest, groups)
    elif args.action == "export":
        export(parts["test"], digest, args.count, args.refresh_unlabelled)
    else:
        evaluate(parts["test"], digest)


if __name__ == "__main__":
    main()
