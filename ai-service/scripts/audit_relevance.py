"""Score unseen products offline and evaluate the resulting manual annotations."""

import argparse
import csv
import hashlib
import json
import random
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

from relevance_annotations import (
    ANNOTATIONS, LABEL_FIELDS, ROOT, archive_products, clean_text,
    load_products, load_reviews, spreadsheet_text, write_csv,
)
from train_relevance import (
    CLASSES, FEATURES, MAX_LENGTH, MODEL_ID, SEMANTIC_FEATURES, embed_texts,
    embedding_inputs, evaluate, features, predict,
)

MODEL_ROOT = ROOT / "ai-service/models"
DEFAULT_OUTPUT = ANNOTATIONS / "relevance_audit.csv"


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def export_row(review, product):
    return dict(review_id=review.review_id, item_id=review.product[1],
                product_title=product["product_title"], text=spreadsheet_text(review.text), label="")


def row_fingerprint(row):
    text = [clean_text(row[field]) for field in ("product_title", "text")]
    return hashlib.sha256(json.dumps(text, ensure_ascii=False).encode()).hexdigest()


def export(args):
    manifest_path = args.output.with_suffix(".manifest.json")
    if args.output.exists() or manifest_path.exists():
        raise ValueError("Audit already exists. Use --output with a new filename.")

    model_path = args.model_dir / "model.json"
    model_bytes = model_path.read_bytes()
    model = json.loads(model_bytes)
    scalar_features = FEATURES + SEMANTIC_FEATURES
    names = tuple(model["features"])
    dimensions = len(names) - len(scalar_features)
    if (model["encoder"] != MODEL_ID or not model["encoder_fingerprint"] or
            model["encoder_max_length"] != MAX_LENGTH or tuple(model["labels"]) != CLASSES or
            dimensions < 1 or names != scalar_features + tuple(f"review_embedding_{i}" for i in range(dimensions))):
        raise ValueError("Use a relevance model trained with --review-embedding and its original encoder.")
    training_predictions = read_csv(args.model_dir / "predictions.csv")
    if not training_predictions:
        raise ValueError("The trained model directory must contain its original predictions.csv.")
    seen_products = {(row["shop_id"], row["item_id"]) for row in training_predictions}
    products = {(row["shop_id"], row["item_id"]): row for row in archive_products(args.received)}
    new_products = products.keys() - seen_products
    if not new_products:
        raise ValueError(f"No unseen products in {args.received}. Collect reviews from products outside the "
                         f"{len(seen_products)} training products first.")
    if args.products:
        for key, row in load_products(args.products).items():
            if key in products:
                products[key].update(row)
    reviews = load_reviews(args.received, products, excluded_products=seen_products)
    # Deduplicate by product and text before sampling. The random cohort is drawn before scoring.
    pool = list({(row.product, clean_text(row.text).casefold()): row for row in reviews}.values())
    size = args.random_count + args.priority_count
    if len(pool) < size:
        raise ValueError(f"Only {len(pool)} unique new review texts available, need {size}.")
    random.Random(args.seed).shuffle(pool)
    candidates = pool[:args.max_candidates]
    examples = []
    for row in candidates:
        product = products[row.product]
        examples.append(dict(text=clean_text(row.text),
                             title=clean_text(product["product_title"]),
                             description=clean_text(product.get("product_description"))))
    vectors, _ = embed_texts(embedding_inputs(examples), args.encoder, args.cache, args.batch_size,
                            expected_fingerprint=model["encoder_fingerprint"])
    matrix = features(examples, vectors, review_embedding=True)
    if matrix.shape[1] != len(names):
        raise ValueError("Encoder vector size differs from the classifier's features.")
    scores = predict(model, matrix)
    off_topic = CLASSES.index("off_topic")
    priority = sorted(range(args.random_count, len(candidates)),
                      key=lambda index: scores[index, off_topic], reverse=True)[:args.priority_count]
    indices = list(range(args.random_count)) + priority
    random.Random(args.seed + 1).shuffle(indices)
    rows, sample = [], []
    for index in indices:
        review = candidates[index]
        row = export_row(review, products[review.product])
        rows.append(row)
        sample.append(dict(shop_id=review.product[0], item_id=row["item_id"], review_id=row["review_id"],
                           cohort="random" if index < args.random_count else "priority",
                           fingerprint=row_fingerprint(row), scores=scores[index].tolist()))
    write_csv(args.output, LABEL_FIELDS, rows)
    with manifest_path.open("x", encoding="utf-8") as handle:
        json.dump(dict(version=1, labels=CLASSES, model_sha256=hashlib.sha256(model_bytes).hexdigest(),
                       seed=args.seed, eligible_reviews=len(pool), scored_candidates=len(candidates),
                       eligible_products=len({row.product for row in pool}), sample=sample), handle, indent=2)
    print(f"Exported {len(rows)} rows ({args.random_count} random, {args.priority_count} priority) "
          f"from {len({(row['shop_id'], row['item_id']) for row in sample})} unseen products: {args.output}")


def evaluate_audit(args):
    manifest = json.loads(args.labels.with_suffix(".manifest.json").read_bytes())
    if manifest["version"] != 1 or tuple(manifest["labels"]) != CLASSES:
        raise ValueError("Unsupported audit manifest.")
    entries = {(row["item_id"], row["review_id"]): row for row in manifest["sample"]}
    seen, truth, scores = set(), defaultdict(list), defaultdict(list)
    for row in read_csv(args.labels):
        key = row["item_id"], row["review_id"]
        if key in seen or key not in entries or row_fingerprint(row) != entries[key]["fingerprint"]:
            raise ValueError(f"Annotation ID, title or text does not match audit export: {key}")
        seen.add(key)
        label = row["label"].strip().lower()
        if label:
            if label not in CLASSES:
                raise ValueError(f"Invalid label for {key}: {label}")
            entry = entries[key]
            truth[entry["cohort"]].append(CLASSES.index(label))
            scores[entry["cohort"]].append(entry["scores"])
    if seen != entries.keys():
        raise ValueError("Audit CSV is missing rows. Keep uncertain rows with a blank label.")
    if not truth:
        raise ValueError("Audit CSV has no labels yet.")
    exported = Counter(entry["cohort"] for entry in entries.values())
    report = dict(model_sha256=manifest["model_sha256"], by_cohort={})
    for cohort, count in sorted(exported.items()):
        y = truth[cohort]
        report["by_cohort"][cohort] = dict(
            labeled=len(y), exported=count,
            metrics=evaluate(np.asarray(y), np.asarray(scores[cohort])) if y else None,
        )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("x", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2)
    print(f"Audit report: {args.output}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    sample = commands.add_parser("sample", help="Export a blank CSV for unseen product reviews")
    sample.add_argument("--received", type=Path, default=ROOT / "received")
    sample.add_argument("--products", type=Path, help="Optional metadata CSV overriding archive titles/descriptions")
    sample.add_argument("--model-dir", type=Path, default=MODEL_ROOT / "relevance-e5-review-embedding")
    sample.add_argument("--encoder", type=Path, default=MODEL_ROOT / "multilingual-e5-small")
    sample.add_argument("--cache", type=Path, default=MODEL_ROOT / "relevance-cache")
    sample.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    sample.add_argument("--random-count", type=int, default=90)
    sample.add_argument("--priority-count", type=int, default=60)
    sample.add_argument("--max-candidates", type=int, default=2000)
    sample.add_argument("--batch-size", type=int, default=16)
    sample.add_argument("--seed", type=int, default=42)
    report = commands.add_parser("evaluate", help="Evaluate labeled samples without updating the model")
    report.add_argument("--labels", type=Path, default=DEFAULT_OUTPUT)
    report.add_argument("--output", type=Path)
    args = parser.parse_args()
    try:
        if args.command == "sample":
            if min(args.random_count, args.priority_count, args.batch_size) < 1:
                raise ValueError("Sample counts and batch size must be positive.")
            if args.max_candidates < args.random_count + args.priority_count:
                raise ValueError("--max-candidates must cover both sample sizes.")
            export(args)
        else:
            args.output = args.output or args.labels.with_suffix(".metrics.json")
            evaluate_audit(args)
    except (ImportError, KeyError, OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
