"""Fine-tune sentiment from local Shopee reviews (0 negative, 1 neutral, 2 positive)."""
import gc
import hashlib
import json
from collections import Counter
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from datasets import Dataset
from sklearn.metrics import accuracy_score, f1_score
from sklearn.model_selection import train_test_split
from transformers import (AutoModelForSequenceClassification, AutoTokenizer,
                          DataCollatorWithPadding, Trainer, TrainingArguments, set_seed)

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "data/clean/shopee.jsonl"
DEST = ROOT / "models/sentiment-17427"
BASE = "xlm-roberta-base"
NAMES = {0: "tiêu cực", 1: "trung tính", 2: "tích cực"}


def source_hash(source=SOURCE):
    return hashlib.sha256(Path(source).read_bytes()).hexdigest()


def load_splits(source=SOURCE):
    source = Path(source)
    if not source.is_file():
        raise FileNotFoundError(f"Missing Shopee data: {source}. Run scripts/prepare_shopee.py first.")
    rows, seen = [], set()
    with source.open(encoding="utf-8") as file:
        for line_number, line in enumerate(file, 1):
            if not line.strip():
                continue
            try:
                row = json.loads(line)
                if not isinstance(row, dict) or row.get("source") != "shopee":
                    raise ValueError("expected source='shopee'")
                if not isinstance(row.get("text"), str) or len(row["text"].strip()) < 5:
                    raise ValueError("text must contain at least five characters")
                if type(row.get("stars")) is not int or row["stars"] not in range(1, 6):
                    raise ValueError("stars must be an integer from 1 to 5")
                expected = 0 if row["stars"] <= 2 else 1 if row["stars"] == 3 else 2
                if type(row.get("label")) is not int or row["label"] != expected:
                    raise ValueError("label does not match stars")
                key = (str(row["shop_id"]), str(row["item_id"]), str(row["rating_id"]))
                if key in seen:
                    raise ValueError(f"duplicate review ID: {key}")
                seen.add(key)
                rows.append(row)
            except (KeyError, ValueError, TypeError, json.JSONDecodeError) as exc:
                raise ValueError(f"{source}:{line_number}: {exc}") from exc
    counts = Counter(row["label"] for row in rows)
    if any(counts[label] < 10 for label in range(3)):
        raise ValueError(f"Need at least 10 reviews in each class for 80/10/10 split: {dict(counts)}")
    train, rest = train_test_split(rows, test_size=.2, stratify=[r["label"] for r in rows], random_state=42)
    val, test = train_test_split(rest, test_size=.5, stratify=[r["label"] for r in rest], random_state=42)
    parts = {"train": train, "validation": val, "test": test}
    print(f"Shopee dataset: {source}; {len(rows)} reviews; {len(set((r['shop_id'], r['item_id']) for r in rows))} products")
    print("Stratified split 80/10/10, random_state=42 (rating labels are weak labels).")
    for name, part in parts.items():
        print(f"{name}: {len(part)}; labels: {dict(sorted(Counter(r['label'] for r in part).items()))}")
    return parts


def tokenize(parts, tokenizer, max_length):
    return {name: Dataset.from_list([{"text": r["text"], "labels": r["label"]} for r in part])
            .map(lambda batch: tokenizer(batch["text"], truncation=True, max_length=max_length),
                 batched=True, remove_columns=["text"])
            for name, part in parts.items()}


def metrics(result):
    truth = result.label_ids
    predicted = result.predictions.argmax(axis=-1)
    return {"accuracy": accuracy_score(truth, predicted),
            "macro_f1": f1_score(truth, predicted, labels=[0, 1, 2], average="macro", zero_division=0)}


class WeightedTrainer(Trainer):
    def __init__(self, *args, class_weights, **kwargs):
        super().__init__(*args, **kwargs)
        self.class_weights = class_weights

    def compute_loss(self, model, inputs, return_outputs=False, num_items_in_batch=None):
        labels = inputs.pop("labels")
        outputs = model(**inputs)
        loss = F.cross_entropy(outputs.logits, labels, weight=self.class_weights.to(outputs.logits.device))
        return (loss, outputs) if return_outputs else loss


def main():
    set_seed(42)
    parts = load_splits()
    training_source_hash = source_hash()
    labels = np.bincount([r["label"] for r in parts["train"]], minlength=3)
    weights = torch.tensor(len(parts["train"]) / (3 * labels), dtype=torch.float32)
    print(f"Class weights: {weights.tolist()}")
    tokenizer = AutoTokenizer.from_pretrained(BASE)
    DEST.mkdir(parents=True, exist_ok=True)

    for batch, length in [(8, 128), (4, 128), (4, 96)]:
        model = trainer = None
        try:
            print(f"Training: batch={batch}, max_length={length}", flush=True)
            tokenized = tokenize(parts, tokenizer, length)
            model = AutoModelForSequenceClassification.from_pretrained(
                BASE, num_labels=3, id2label=NAMES,
                label2id={name: index for index, name in NAMES.items()})
            args = TrainingArguments(
                output_dir=str(DEST / "checkpoints"), num_train_epochs=3,
                per_device_train_batch_size=batch, per_device_eval_batch_size=4,
                gradient_accumulation_steps=4, fp16=torch.cuda.is_available(), learning_rate=2e-5,
                eval_strategy="epoch", save_strategy="epoch", load_best_model_at_end=True,
                metric_for_best_model="macro_f1", greater_is_better=True,
                save_total_limit=1, optim="adafactor", gradient_checkpointing=True,
                report_to="none", seed=42, dataloader_pin_memory=torch.cuda.is_available())
            trainer = WeightedTrainer(model=model, args=args, processing_class=tokenizer,
                                      data_collator=DataCollatorWithPadding(tokenizer),
                                      train_dataset=tokenized["train"], eval_dataset=tokenized["validation"],
                                      compute_metrics=metrics, class_weights=weights)
            trainer.train()
            print(f"Best validation: {trainer.evaluate()}")
            if source_hash() != training_source_hash:
                raise RuntimeError("shopee.jsonl changed during training. Run training again with a stable input file.")
            trainer.save_model(str(DEST))
            (DEST / "max_length.txt").write_text(str(length), encoding="utf-8")
            (DEST / "dataset.json").write_text(json.dumps({
                "source": str(SOURCE), "sha256": training_source_hash, "rows": sum(map(len, parts.values())),
                "split_seed": 42, "labels": "1-2 stars=0, 3 stars=1, 4-5 stars=2",
            }, ensure_ascii=False, indent=2), encoding="utf-8")
            print(f"Saved Shopee-trained sentiment model to {DEST}")
            return
        except (RuntimeError, torch.cuda.OutOfMemoryError) as exc:
            if "out of memory" not in str(exc).lower() and not isinstance(exc, torch.cuda.OutOfMemoryError):
                raise
            print(f"Out of memory at batch={batch}, max_length={length}: {exc}", flush=True)
            if batch == 4 and length == 96:
                raise
        finally:
            del trainer, model
            gc.collect()
            if torch.cuda.is_available():
                torch.cuda.empty_cache()


if __name__ == "__main__":
    main()
