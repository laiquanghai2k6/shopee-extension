"""Export held-out Shopee reviews for manual labels, or evaluate completed labels.

Run from the repository root:
  python ai-service/scripts/annotation_workflow.py export
  python ai-service/scripts/annotation_workflow.py evaluate --model-dir ai-service/models/sentiment-17427
"""
import argparse
import csv
import json
import random
from collections import Counter, defaultdict
from pathlib import Path

from train_sentiment import ROOT, load_splits, source_hash


ASPECTS = ("price", "quality", "delivery", "packaging", "shop")
LABELS = {"negative": 0, "neutral": 1, "positive": 2}
ASPECT_LABELS = set(LABELS) | {"not_mentioned"}
ANNOTATIONS_DIR = ROOT / "data/annotations"


def export(output, count, split):
    source_rows = load_splits()[split]
    if count > len(source_rows):
        raise ValueError(f"Only {len(source_rows)} {split} reviews are available")
    # Spread the sample over product and star groups without touching the train split.
    groups = defaultdict(list)
    for row in source_rows:
        groups[(row["item_id"], row["stars"])].append(row)
    rng = random.Random(42)
    for group in groups.values():
        rng.shuffle(group)
    keys = sorted(groups)
    rng.shuffle(keys)
    chosen = []
    while len(chosen) < count and keys:
        remaining = []
        for key in keys:
            if len(chosen) == count:
                break
            chosen.append(groups[key].pop())
            if groups[key]:
                remaining.append(key)
        keys = remaining
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        raise FileExistsError(f"Refusing to overwrite existing annotations: {output}")
    columns = ["shop_id", "item_id", "rating_id", "stars", "text", "manual_sentiment",
               *ASPECTS]
    with output.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=columns)
        writer.writeheader()
        for row in chosen:
            writer.writerow({**{key: row[key] for key in columns[:5]},
                             **{key: "" for key in columns[5:]}})
    manifest = output.with_suffix(".manifest.json")
    manifest.write_text(json.dumps({"source_sha256": source_hash(), "split_seed": 42,
                                    "split": split, "sample_size": count,
                                    "split_size": len(source_rows)}, indent=2), encoding="utf-8")
    print(f"Exported {len(chosen)} {split} reviews to {output}")
    print(f"Product count: {len(set(row['item_id'] for row in chosen))}; stars: {dict(sorted(Counter(row['stars'] for row in chosen).items()))}")
    print("Fill manual_sentiment and each aspect with negative/neutral/positive; use not_mentioned for absent aspects.")


def evaluate(output, model_dir):
    import torch
    from sklearn.metrics import classification_report, confusion_matrix
    from transformers import AutoModelForSequenceClassification, AutoTokenizer

    manifest = json.loads(output.with_suffix(".manifest.json").read_text(encoding="utf-8"))
    if manifest.get("split") != "test":
        raise ValueError("Manual sentiment evaluation requires the test split")
    if manifest["source_sha256"] != source_hash():
        raise ValueError("Clean data changed since annotation export; cannot verify held-out IDs")
    held_out = {str(row["rating_id"]) for row in load_splits()["test"]}
    with output.open(encoding="utf-8-sig", newline="") as handle:
        rows = list(csv.DictReader(handle))
    ids = [row["rating_id"] for row in rows]
    if len(set(ids)) != len(ids) or any(id_ not in held_out for id_ in ids):
        raise ValueError("Annotations contain duplicate IDs or reviews outside the held-out split")
    for row in rows:
        if row["manual_sentiment"] not in LABELS:
            raise ValueError(f"Missing or invalid manual_sentiment for {row['rating_id']}")
        for aspect in ASPECTS:
            if row[aspect] not in ASPECT_LABELS:
                raise ValueError(f"Missing or invalid {aspect} for {row['rating_id']}")
    if not rows:
        raise ValueError("No annotations found")
    dataset = json.loads((model_dir / "dataset.json").read_text(encoding="utf-8"))
    if dataset["sha256"] != source_hash():
        raise ValueError("Model was trained on a different version of clean data")
    tokenizer = AutoTokenizer.from_pretrained(str(model_dir), local_files_only=True)
    model = AutoModelForSequenceClassification.from_pretrained(str(model_dir), local_files_only=True)
    model.eval()
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model.to(device)
    length = int((model_dir / "max_length.txt").read_text(encoding="utf-8"))
    predictions = []
    with torch.inference_mode():
        for offset in range(0, len(rows), 8):
            batch = tokenizer([row["text"] for row in rows[offset:offset + 8]],
                              padding=True, truncation=True, max_length=length, return_tensors="pt")
            scores = model(**{key: value.to(device) for key, value in batch.items()}).logits
            predictions.extend(scores.argmax(dim=-1).cpu().tolist())
    truth = [LABELS[row["manual_sentiment"]] for row in rows]
    print("Manual sentiment labels (rows=true, columns=predicted):")
    print(confusion_matrix(truth, predictions, labels=[0, 1, 2]))
    print(classification_report(truth, predictions, labels=[0, 1, 2],
                                target_names=list(LABELS), zero_division=0))
    for aspect in ASPECTS:
        print(f"{aspect}: {dict(Counter(row[aspect] for row in rows))}")
    print("Aspect counts describe annotated data; they are not aspect model scores.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("export", "evaluate"))
    parser.add_argument("--output", type=Path)
    parser.add_argument("--split", choices=("train", "test"), default="test")
    parser.add_argument("--count", type=int, default=300)
    parser.add_argument("--model-dir", type=Path, default=ROOT / "models/sentiment-17427")
    args = parser.parse_args()
    if args.output is None:
        args.output = ANNOTATIONS_DIR / f"shopee_{args.split}_manual.csv"
    if args.action == "export":
        if args.count < 1:
            parser.error("--count must be positive")
        export(args.output, args.count, args.split)
    else:
        evaluate(args.output, args.model_dir)


if __name__ == "__main__":
    main()
