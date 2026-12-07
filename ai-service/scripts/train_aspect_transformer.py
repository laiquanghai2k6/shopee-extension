"""Fine-tune XLM-R's final encoder layer and five aspect heads on local labels."""

import json
import random

import torch
from safetensors.torch import save_file

from aspect_transformer import AspectTransformer
from aspects import ASPECTS, LABELS
from train_aspects import ROOT, metrics, split_validation
from train_sentiment import load_splits, source_hash


def train_transformer(parts, destination, epochs):
    original_splits = load_splits()
    for split in ("train", "test"):
        ids = {str(row["rating_id"]) for row in original_splits[split]}
        if any(row["rating_id"] not in ids for row in parts[split]):
            raise ValueError(f"Annotations include a review outside the original {split} split")

    train, validation = split_validation(parts["train"])
    validation_text = [row["text"] for row in validation]
    torch.manual_seed(42)
    rng = random.Random(42)
    cuda = torch.cuda.is_available()
    base = ROOT / "models/sentiment-17427"
    if json.loads((base / "dataset.json").read_text(encoding="utf-8"))["sha256"] != source_hash():
        raise ValueError("The sentiment checkpoint was trained on a different Shopee dataset")
    model = AspectTransformer(base, "cuda" if cuda else "cpu")
    targets = torch.tensor([[LABELS.index(row[a]) for a in ASPECTS] for row in train], device=model.device)
    support = torch.stack([targets[:, i].bincount(minlength=len(LABELS)) for i in range(len(ASPECTS))])
    model.supported.copy_(support > 0)
    weights = (support.max(dim=1, keepdim=True).values / support.clamp_min(1)).sqrt().clamp(max=6)
    optimizer = torch.optim.AdamW([
        {"params": model.model.roberta.encoder.layer[-1].parameters(), "lr": 2e-5},
        {"params": model.model.classifier.parameters(), "lr": 2e-4},
    ])
    scaler = torch.amp.GradScaler("cuda", enabled=cuda)
    batch_size = 4
    order = list(range(len(train)))
    best_score = -1
    artifact = destination / "transformer.safetensors"
    best_weights = None
    for epoch in range(epochs):
        rng.shuffle(order)
        # Keep the frozen prefix deterministic. Train dropout in the classifier only.
        model.model.eval()
        model.model.classifier.train()
        for offset in range(0, len(order), batch_size):
            batch = order[offset:offset + batch_size]
            texts = [train[i]["text"] for i in batch]
            optimizer.zero_grad(set_to_none=True)
            with torch.autocast(device_type=model.device.type, dtype=torch.float16, enabled=cuda):
                logits = model.logits(texts)
                loss = torch.stack([
                    torch.nn.functional.cross_entropy(logits[:, i], targets[batch, i], weight=weights[i])
                    for i in range(len(ASPECTS))
                ]).mean()
            scaler.scale(loss).backward()
            scaler.step(optimizer)
            scaler.update()
        scores = metrics(validation, model.predict(validation_text))
        score = sum(row["sentiment_macro_f1"] for row in scores.values()) / len(ASPECTS)
        print(f"Epoch {epoch + 1}/{epochs}: validation aspect sentiment macro-F1={score:.4f}", flush=True)
        if score > best_score:
            best_score = score
            best_weights = {name: param.detach().cpu().clone() for name, param in model.parameters.items()}

    temporary = artifact.with_suffix(".tmp")
    save_file(best_weights, str(temporary), metadata={
        "base_digest": model.base_digest, "supported": json.dumps(model.supported.cpu().tolist()),
    })
    temporary.replace(artifact)
    with torch.no_grad():
        for name, parameter in model.parameters.items():
            parameter.copy_(best_weights[name])
    return model
