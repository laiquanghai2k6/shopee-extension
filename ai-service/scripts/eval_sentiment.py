"""Evaluate the Shopee-trained sentiment checkpoint on the held-out Shopee test split."""
import json
import argparse
from pathlib import Path

import torch
from sklearn.metrics import accuracy_score, confusion_matrix, f1_score
from transformers import AutoModelForSequenceClassification, AutoTokenizer, DataCollatorWithPadding
from torch.utils.data import DataLoader

from train_sentiment import DEST, NAMES, SOURCE, load_splits, source_hash, tokenize


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", type=Path, default=DEST)
    model_dir = parser.parse_args().model_dir
    manifest = model_dir / "dataset.json"
    if not manifest.exists():
        raise RuntimeError("No Shopee training manifest. Run scripts/train_sentiment.py before evaluation.")
    if json.loads(manifest.read_text(encoding="utf-8"))["sha256"] != source_hash(SOURCE):
        raise RuntimeError("shopee.jsonl has changed since training. Retrain before evaluating.")
    test = load_splits()["test"]
    tokenizer = AutoTokenizer.from_pretrained(str(model_dir))
    model = AutoModelForSequenceClassification.from_pretrained(str(model_dir))
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    model.to(device).eval()
    length = int((model_dir / "max_length.txt").read_text(encoding="utf-8"))
    dataset = tokenize({"test": test}, tokenizer, length)["test"]
    loader = DataLoader(dataset, batch_size=4, collate_fn=DataCollatorWithPadding(tokenizer))
    predictions = []
    with torch.inference_mode():
        for batch in loader:
            batch.pop("labels")
            logits = model(**{key: value.to(device) for key, value in batch.items()}).logits
            predictions.extend(logits.argmax(dim=-1).cpu().tolist())
    truth = [row["label"] for row in test]
    print(f"Shopee test macro-F1: {f1_score(truth, predictions, labels=[0, 1, 2], average='macro', zero_division=0):.4f}")
    print(f"Shopee test accuracy: {accuracy_score(truth, predictions):.4f}")
    for label, score in enumerate(f1_score(truth, predictions, labels=[0, 1, 2], average=None, zero_division=0)):
        print(f"F1 {label} ({NAMES[label]}): {score:.4f}")
    print("Confusion matrix (rows=true, columns=predicted; order=0,1,2):")
    print(confusion_matrix(truth, predictions, labels=[0, 1, 2]))
    errors = ["# 10 misclassified Shopee reviews\n\n"]
    for row, predicted in [(r, p) for r, p in zip(test, predictions) if r["label"] != p][:10]:
        errors.append(f"- **True:** {row['label']} ({NAMES[row['label']]}); **Predicted:** {predicted} ({NAMES[predicted]}); "
                      f"**Stars:** {row['stars']}\n  > {row['text'].replace(chr(10), ' ')}\n\n")
    (model_dir / "errors.md").write_text("".join(errors), encoding="utf-8")
    print(f"Wrote {len(errors) - 1} errors to {model_dir / 'errors.md'}")


if __name__ == "__main__":
    main()
