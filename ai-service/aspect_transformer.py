"""Aspect inference with a fine-tuned XLM-R layer and five classification heads."""

import hashlib
import json

import torch
from safetensors import safe_open
from transformers import AutoModelForSequenceClassification, AutoTokenizer

from aspects import ASPECTS, LABELS


class AspectTransformer:
    def __init__(self, base, device):
        self.device = torch.device(device)
        digest = hashlib.sha256()
        with (base / "model.safetensors").open("rb") as weights:
            for chunk in iter(lambda: weights.read(1024 * 1024), b""):
                digest.update(chunk)
        self.base_digest = digest.hexdigest()
        self.length = int((base / "max_length.txt").read_text(encoding="utf-8"))
        self.tokenizer = AutoTokenizer.from_pretrained(str(base), local_files_only=True)
        self.model = AutoModelForSequenceClassification.from_pretrained(str(base), local_files_only=True)
        self.model.classifier.out_proj = torch.nn.Linear(self.model.config.hidden_size,
                                                         len(ASPECTS) * len(LABELS))
        self.model.to(self.device)
        self.model.requires_grad_(False)
        self.model.roberta.encoder.layer[-1].requires_grad_(True)
        self.model.classifier.requires_grad_(True)
        self.parameters = {name: param for name, param in self.model.named_parameters() if param.requires_grad}
        self.supported = torch.ones((len(ASPECTS), len(LABELS)), dtype=torch.bool, device=self.device)

    def logits(self, texts):
        inputs = self.tokenizer(texts, truncation=True, padding=True, max_length=self.length,
                                return_tensors="pt").to(self.device)
        output = self.model(**inputs).logits.reshape(-1, len(ASPECTS), len(LABELS))
        return output.masked_fill(~self.supported, torch.finfo(output.dtype).min)

    def predict(self, texts):
        self.model.eval()
        results = []
        with torch.inference_mode():
            for offset in range(0, len(texts), 8):
                predictions = self.logits(texts[offset:offset + 8]).argmax(dim=-1).cpu().tolist()
                results.extend(dict(zip(ASPECTS, (LABELS[i] for i in row))) for row in predictions)
        return results

    @classmethod
    def load(cls, base, path):
        with safe_open(str(path), framework="pt", device="cpu") as artifact:
            model = cls(base, "cpu")
            metadata = artifact.metadata()
            if metadata["base_digest"] != model.base_digest or set(artifact.keys()) != set(model.parameters):
                raise ValueError("Aspect weights do not match the sentiment checkpoint")
            model.supported.copy_(torch.tensor(json.loads(metadata["supported"]), dtype=torch.bool))
            with torch.no_grad():
                for name, parameter in model.parameters.items():
                    parameter.copy_(artifact.get_tensor(name))
        return model
