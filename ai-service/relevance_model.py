"""E5 feature extraction and relevance scores shared by training and inference."""
import hashlib
import json

import numpy as np

from signals import clean_text, words


CLASSES = ("relevant", "generic", "off_topic")
FEATURES = ("log_review_words", "title_word_overlap", "description_word_overlap",
            "missing_title", "missing_description")
SEMANTIC_FEATURES = ("title_cosine", "description_cosine")
THRESHOLDS = (0.5, 0.7, 0.9)
MODEL_ID = "intfloat/multilingual-e5-small"
MAX_LENGTH = 256
REVIEW_THRESHOLD = 0.7


class E5Encoder:
    def __init__(self, directory):
        import torch
        from transformers import AutoModel, AutoTokenizer

        torch.set_num_threads(min(4, torch.get_num_threads()))
        self.torch = torch
        self.tokenizer = AutoTokenizer.from_pretrained(directory, local_files_only=True)
        self.model = AutoModel.from_pretrained(directory, local_files_only=True, use_safetensors=True).eval()

    def encode(self, texts):
        with self.torch.inference_mode():
            inputs = self.tokenizer(texts, padding=True, truncation=True, max_length=MAX_LENGTH,
                                    return_tensors="pt")
            hidden = self.model(**inputs).last_hidden_state
            mask = inputs["attention_mask"].unsqueeze(-1)
            pooled = (hidden * mask).sum(dim=1) / mask.sum(dim=1).clamp(min=1)
            return self.torch.nn.functional.normalize(pooled, dim=1).cpu().numpy()


def encoder_fingerprint(directory):
    digest = hashlib.sha256(f"{MODEL_ID}|masked-mean-l2|{MAX_LENGTH}".encode())
    for path in sorted(directory.iterdir()):
        if path.is_file() and path.suffix in {".json", ".model", ".safetensors", ".bin", ".txt"}:
            digest.update(path.name.encode())
            with path.open("rb") as handle:
                for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                    digest.update(chunk)
    return digest.hexdigest()


def overlap(review_words, product_text):
    return len(review_words.intersection(words(product_text))) / max(1, len(review_words))


def features(examples, vectors=None, *, review_embedding=False):
    values = []
    for row in examples:
        tokens = words(row["text"])
        unique = set(tokens)
        title, description = row["title"], row["description"]
        entry = [np.log1p(len(tokens)), overlap(unique, title), overlap(unique, description),
                 int(not title), int(not description)]
        if vectors is not None:
            query = vectors[f"query: {row['text']}"]
            entry.extend(float(query @ vectors[f"passage: {text}"]) if text else 0.0
                         for text in (title, description))
            if review_embedding:
                entry.extend(query)
        values.append(entry)
    return np.asarray(values, dtype=np.float64)


def embedding_inputs(examples):
    texts = [f"query: {entry['text']}" for entry in examples]
    texts.extend(f"passage: {entry[field]}" for entry in examples
                 for field in ("title", "description") if entry[field])
    return texts


def softmax(scores):
    exp = np.exp(scores - scores.max(axis=1, keepdims=True))
    return exp / exp.sum(axis=1, keepdims=True)


def predict(model, features):
    standardized = (features - model["mean"]) / model["scale"]
    return softmax(standardized @ np.asarray(model["coefficients"]).T + model["intercept"])


class RelevanceSuggestions:
    def __init__(self, classifier, encoder):
        self.classifier = classifier
        self.encoder = encoder

    @classmethod
    def load(cls, classifier_path, encoder_dir):
        classifier = json.loads(classifier_path.read_bytes())
        names = tuple(classifier["features"])
        base = FEATURES + SEMANTIC_FEATURES
        dimensions = len(names) - len(base)
        if (classifier["encoder"] != MODEL_ID or tuple(classifier["labels"]) != CLASSES
                or classifier["encoder_max_length"] != MAX_LENGTH or dimensions < 1
                or names != base + tuple(f"review_embedding_{i}" for i in range(dimensions))
                or encoder_fingerprint(encoder_dir) != classifier["encoder_fingerprint"]):
            raise ValueError("Relevance classifier does not match the configured E5 encoder and feature set")
        return cls(classifier, E5Encoder(encoder_dir))

    def summarize(self, reviews, product_title):
        title = clean_text(product_title)
        examples = [dict(text=clean_text(row["comment"]), title=title, description="") for row in reviews]
        texts = sorted(set(embedding_inputs(examples)), key=lambda text: (len(text), text))
        vectors = {}
        for offset in range(0, len(texts), 16):
            batch = texts[offset:offset + 16]
            vectors.update(zip(batch, self.encoder.encode(batch), strict=True))
        scores = predict(self.classifier, features(examples, vectors, review_embedding=True))
        off_topic = CLASSES.index("off_topic")
        flagged = [(row, float(probs[off_topic])) for row, probs in zip(reviews, scores, strict=True)
                   if probs.argmax() == off_topic and probs[off_topic] >= REVIEW_THRESHOLD]
        flagged.sort(key=lambda pair: -pair[1])
        return {
            "review_count": len(reviews),
            "flagged_count": len(flagged),
            "examples": [{"rating_id": row["rating_id"], "comment": row["comment"][:240], "score": score}
                         for row, score in flagged[:5]],
        }
