"""Train and evaluate the offline three-class review relevance classifier."""

import argparse
import csv
import hashlib
import json
from collections import Counter
from pathlib import Path
from tempfile import NamedTemporaryFile

import numpy as np

from relevance_annotations import (
    ANNOTATIONS, ROOT, clean_text, load_products, load_reviews, spreadsheet_text,
)

from relevance_model import (
    CLASSES, FEATURES, MAX_LENGTH, MODEL_ID, SEMANTIC_FEATURES, THRESHOLDS,
    E5Encoder, embedding_inputs, encoder_fingerprint, features, predict, softmax,
)


def load_examples(labels_path, products_path, manifest_path, received):
    products = load_products(products_path)
    manifest = json.loads(manifest_path.read_bytes())
    sample = {(entry["item_id"], entry["review_id"]): entry for entry in manifest["sample"]}
    reviews = {(r.product, r.review_id): r for r in load_reviews(received, products)}
    examples, seen = [], set()
    with labels_path.open(encoding="utf-8-sig", newline="") as handle:
        for row in csv.DictReader(handle):
            key = row["item_id"], row["review_id"]
            if key in seen or key not in sample:
                raise ValueError(f"Duplicate or unknown annotation: {key}")
            seen.add(key)
            label = row["label"].strip().lower()
            if not label:
                continue
            if label not in CLASSES:
                raise ValueError(f"Invalid relevance label for {key}: {label}")
            entry = sample[key]
            product_key = entry["shop_id"], entry["item_id"]
            product = products[product_key]
            review = reviews[product_key, entry["review_id"]]
            if (clean_text(row["text"]) != clean_text(spreadsheet_text(review.text)) or
                    clean_text(row["product_title"]) != clean_text(product["product_title"])):
                raise ValueError(f"Annotation text or title differs from source: {key}")
            examples.append({
                **entry, "label": label, "text": clean_text(review.text),
                "title": clean_text(product["product_title"]),
                "description": clean_text(product.get("product_description")),
                "group": clean_text(product.get("category")).casefold() or f"item:{key[0]}",
            })
    if set(entry["label"] for entry in examples) != set(CLASSES):
        raise ValueError("Labeled rows must include all three classes")
    return examples


def embed_texts(texts, directory, cache_dir, batch_size, *, expected_fingerprint=None):
    if not directory.is_dir():
        raise ValueError(f"Local E5 files missing: {directory}. See the download command in ANNOTATION.md.")
    fingerprint = encoder_fingerprint(directory)
    if expected_fingerprint is not None and fingerprint != expected_fingerprint:
        raise ValueError("The local E5 encoder does not match the saved classifier")
    path = cache_dir / f"{fingerprint}.npz"
    vectors = {}
    if path.is_file():
        with np.load(path, allow_pickle=False) as saved:
            vectors = dict(zip(saved["keys"], saved["vectors"], strict=True))
    keys = {text: hashlib.sha256(text.encode()).hexdigest() for text in sorted(set(texts))}
    missing = [text for text, key in keys.items() if key not in vectors]
    if missing:
        encoder = E5Encoder(directory)
        for offset in range(0, len(missing), batch_size):
            batch = missing[offset:offset + batch_size]
            vectors.update((keys[text], vector) for text, vector in zip(batch, encoder.encode(batch), strict=True))
            done = offset + len(batch)
            if offset == 0 or done % (batch_size * 10) == 0 or done == len(missing):
                print(f"Embedded {done}/{len(missing)} uncached texts", flush=True)
        cache_dir.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=cache_dir, suffix=".npz", delete=False) as temporary:
            np.savez_compressed(temporary, keys=list(vectors), vectors=np.stack(list(vectors.values())))
        Path(temporary.name).replace(path)
    print(f"E5 cache hits: {len(keys) - len(missing)}/{len(keys)}", flush=True)
    return {text: vectors[key] for text, key in keys.items()}, fingerprint


def fit(features, labels, *, embedding_dimensions=0):
    """L2-regularized multinomial logistic regression with mild class weighting."""
    means, scales = features.mean(axis=0), features.std(axis=0)
    scales[scales < 1e-10] = 1.0
    if embedding_dimensions:
        # Give the standardized embedding block a total variance comparable to the scalar features.
        scales[-embedding_dimensions:] *= np.sqrt(embedding_dimensions / (len(FEATURES) + len(SEMANTIC_FEATURES)))
    x = np.column_stack(((features - means) / scales, np.ones(len(features))))
    counts = np.bincount(labels, minlength=len(CLASSES))
    if np.any(counts == 0):
        raise ValueError("Each training fold must contain all three classes")
    weights = 1 / np.sqrt(counts[labels])
    weights /= weights.sum()
    target = np.eye(len(CLASSES))[labels]
    params = np.zeros((x.shape[1], len(CLASSES)))
    l2 = 0.01
    step = 1 / (0.5 * np.linalg.norm(x * np.sqrt(weights[:, None]), ord=2) ** 2 + l2)
    for _ in range(3000):
        gradient = x.T @ (weights[:, None] * (softmax(x @ params) - target))
        gradient[:-1] += l2 * params[:-1]
        params -= step * gradient
        if np.max(np.abs(gradient)) < 1e-7:
            return dict(mean=means.tolist(), scale=scales.tolist(),
                        coefficients=params[:-1].T.tolist(), intercept=params[-1].tolist())
    raise ValueError("Logistic regression did not converge")


def safe_ratio(numerator, denominator):
    return numerator / denominator if denominator else None


def binary_metrics(truth, predicted):
    tp = int(np.count_nonzero(truth & predicted))
    fp = int(np.count_nonzero(~truth & predicted))
    fn = int(np.count_nonzero(truth & ~predicted))
    tn = int(np.count_nonzero(~truth & ~predicted))
    return {"tp": tp, "fp": fp, "fn": fn, "tn": tn, "precision": safe_ratio(tp, tp + fp),
            "recall": safe_ratio(tp, tp + fn), "valid_review_false_positive_rate": safe_ratio(fp, fp + tn)}


def evaluate(truth, scores):
    predicted = scores.argmax(axis=1)
    confusion = np.zeros((len(CLASSES), len(CLASSES)), dtype=int)
    np.add.at(confusion, (truth, predicted), 1)
    per_class = {}
    for i, label in enumerate(CLASSES):
        counts = binary_metrics(truth == i, predicted == i)
        tp, fp, fn = (counts[key] for key in ("tp", "fp", "fn"))
        per_class[label] = {"support": tp + fn, "precision": counts["precision"],
                            "recall": counts["recall"], "f1": safe_ratio(2 * tp, 2 * tp + fp + fn)}
    off_topic = CLASSES.index("off_topic")
    return {
        "rows": len(truth), "accuracy": float(np.mean(truth == predicted)),
        "macro_f1": float(np.mean([metrics["f1"] or 0.0 for metrics in per_class.values()])),
        "by_class": per_class, "confusion_matrix": confusion.tolist(),
        "off_topic_thresholds": {
            str(threshold): binary_metrics(truth == off_topic,
                                           (scores[:, off_topic] >= threshold) & (predicted == off_topic))
            for threshold in THRESHOLDS
        },
    }


def run(args):
    examples = load_examples(args.labels, args.products, args.manifest, args.received)
    vectors, fingerprint = None, None
    if not args.lexical_only:
        vectors, fingerprint = embed_texts(embedding_inputs(examples), args.encoder, args.cache, args.batch_size)
    names = FEATURES if vectors is None else FEATURES + SEMANTIC_FEATURES
    x = features(examples, vectors, review_embedding=args.review_embedding)
    embedding_dimensions = x.shape[1] - len(names)
    names += tuple(f"review_embedding_{i}" for i in range(embedding_dimensions))
    y = np.asarray([CLASSES.index(entry["label"]) for entry in examples])
    groups = np.asarray([entry["group"] for entry in examples])
    if len(set(groups)) < 2:
        raise ValueError("Grouped evaluation needs at least two product categories or groups")
    cohorts = np.asarray([entry["cohort"] for entry in examples])
    out_of_fold = np.empty((len(y), len(CLASSES)))
    folds = {}
    for group in sorted(set(groups)):
        test = groups == group
        fold_model = fit(x[~test], y[~test], embedding_dimensions=embedding_dimensions)
        out_of_fold[test] = predict(fold_model, x[test])
        folds[group] = dict(Counter(entry["label"] for entry, included in zip(examples, test, strict=True)
                                   if included))
    from review_relevance import exclusion_reason

    rule_prediction = np.asarray([exclusion_reason(entry["text"], entry["title"]) is not None
                                  for entry in examples])
    off_truth = y == CLASSES.index("off_topic")
    balanced = cohorts == "balanced"
    model = {
        "version": 1, "classifier": "multinomial_logistic_regression", "labels": CLASSES,
        "features": names, "encoder": MODEL_ID if fingerprint else None,
        "encoder_fingerprint": fingerprint, "encoder_max_length": MAX_LENGTH if fingerprint else None,
        **fit(x, y, embedding_dimensions=embedding_dimensions),
    }
    report = {
        "evaluation": "leave_one_product_category_out",
        "encoder": model["encoder"], "class_order": CLASSES,
        "features": names,
        "descriptions_available": sum(bool(entry["description"]) for entry in examples),
        "labels_sha256": hashlib.sha256(args.labels.read_bytes()).hexdigest(),
        "folds": folds, "all": evaluate(y, out_of_fold),
        "by_cohort": {cohort: evaluate(y[cohorts == cohort], out_of_fold[cohorts == cohort])
                      for cohort in sorted(set(cohorts))},
        "current_rules": {"all": binary_metrics(off_truth, rule_prediction),
                          "balanced": binary_metrics(off_truth[balanced], rule_prediction[balanced])},
    }
    args.output.mkdir(parents=True, exist_ok=True)
    for name, data in (("model.json", model), ("metrics.json", report)):
        (args.output / name).write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    with (args.output / "predictions.csv").open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["shop_id", "item_id", "review_id", "cohort", "actual", "predicted", *CLASSES])
        for row, scores in zip(examples, out_of_fold, strict=True):
            writer.writerow([row[key] for key in ("shop_id", "item_id", "review_id", "cohort", "label")]
                            + [CLASSES[int(scores.argmax())], *scores])
    print(f"{len(examples)} labeled reviews, {len(folds)} held-out groups")
    print(f"Out-of-fold macro F1: {report['all']['macro_f1']:.3f}")
    print(f"Report: {args.output / 'metrics.json'}")


def main():
    model_root = ROOT / "ai-service/models"
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--labels", type=Path, default=ANNOTATIONS / "relevance_labels.csv")
    parser.add_argument("--products", type=Path, default=ANNOTATIONS / "relevance_products.csv")
    parser.add_argument("--manifest", type=Path)
    parser.add_argument("--received", type=Path, default=ROOT / "received")
    parser.add_argument("--encoder", type=Path, default=model_root / "multilingual-e5-small")
    parser.add_argument("--cache", type=Path, default=model_root / "relevance-cache")
    parser.add_argument("--output", type=Path)
    parser.add_argument("--batch-size", type=int, default=16)
    feature_mode = parser.add_mutually_exclusive_group()
    feature_mode.add_argument("--lexical-only", action="store_true")
    feature_mode.add_argument("--review-embedding", action="store_true",
                              help="Include the E5 vector of the review in addition to similarity features")
    args = parser.parse_args()
    args.manifest = args.manifest or args.labels.with_suffix(".manifest.json")
    default_output = "relevance-lexical" if args.lexical_only else "relevance-e5"
    if args.review_embedding:
        default_output = "relevance-e5-review-embedding"
    args.output = args.output or model_root / default_output
    if args.batch_size < 1:
        parser.error("--batch-size must be positive")
    try:
        run(args)
    except (ValueError, OSError, ImportError, KeyError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
