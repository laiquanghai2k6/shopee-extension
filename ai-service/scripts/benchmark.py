"""Benchmark local AI models and the running service using annotated Shopee data.

Run in the AI service container with the annotations directory supplied.
The service token is read from the environment and is never written to results.
"""
import argparse
import csv
import gc
import json
import os
import statistics
import sys
import time
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path


def read_csv(path):
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def classification(truth, predictions, labels):
    pairs = Counter(zip(truth, predictions, strict=True))
    per_class = {}
    for label in labels:
        tp = pairs[label, label]
        support = sum(pairs[label, other] for other in labels)
        predicted = sum(pairs[other, label] for other in labels)
        precision = tp / predicted if predicted else 0
        recall = tp / support if support else 0
        f1 = 2 * precision * recall / (precision + recall) if precision + recall else 0
        per_class[label] = dict(support=support, precision=precision, recall=recall, f1=f1)
    return dict(count=len(truth), accuracy=sum(pairs[x, x] for x in labels) / len(truth) if truth else None,
                macro_f1=statistics.mean(x["f1"] for x in per_class.values()),
                labels=per_class, confusion_matrix=[[pairs[a, b] for b in labels] for a in labels],
                label_order=list(labels))


def request(url, path, payload=None):
    headers = {"Content-Type": "application/json"}
    if payload is not None:
        headers["Authorization"] = "Bearer " + os.environ["AI_SERVICE_TOKEN"]
    body = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url.rstrip("/") + path, data=body, headers=headers)
    with urllib.request.urlopen(req, timeout=180) as response:
        return json.load(response)


def latency(url, rows, repeats):
    results = {"health": request(url, "/health"), "analyse": {}}
    for size in (1, 8, 32, 128):
        reviews = [{"rating_id": str(i + 1), "comment": rows[i % len(rows)]["text"],
                    "rating_star": int(rows[i % len(rows)]["stars"])} for i in range(size)]
        payload = {"reviews": reviews, "product_title": "Sản phẩm thử nghiệm"}
        request(url, "/analyse", payload)  # warm-up excluded
        timings = []
        for _ in range(repeats):
            start = time.perf_counter()
            request(url, "/analyse", payload)
            timings.append(time.perf_counter() - start)
        ordered = sorted(timings)
        import math
        results["analyse"][str(size)] = {
            "seconds": timings, "median_seconds": statistics.median(timings),
            "p95_seconds_nearest_rank": ordered[math.ceil(.95 * len(ordered)) - 1],
            "reviews_per_second_at_median": size / statistics.median(timings)}
    return results


def chat_latency(url, annotations):
    rows = read_csv(annotations / "chat_test_manual.csv")
    seen, results = set(), []
    for row in rows:
        if row["question"] in seen:
            continue
        seen.add(row["question"])
        evidence = json.loads(row["evidence_json"])
        payload = {"question": row["question"], "corpus": {"reviews": evidence},
                   "counts": {"negative": 0, "neutral": 0, "positive": 0}}
        start = time.perf_counter()
        answer = request(url, "/chat", payload)
        results.append({"case_id": row["case_id"], "seconds": time.perf_counter() - start,
                        "mode": answer.get("mode"), "retrieval": answer.get("retrieval"),
                        "evidence_count": len(answer.get("evidence", []))})
        if len(results) == 3:
            break
    return {"cases": results, "quality_scored": False}


def chat_evaluate(url, annotations, output):
    rows = read_csv(annotations / "chat_test_manual.csv")
    prepared = []
    for row in rows:
        status = row["manual_status"].strip()
        evidence = json.loads(row["evidence_json"])
        claims = json.loads(row["gold_claims_json"])
        ids = {str(item["rating_id"]) for item in evidence}
        if status not in {"answerable", "insufficient", "ambiguous"} or not isinstance(claims, list):
            raise ValueError(f"Invalid annotation: {row['case_id']}")
        gold = set()
        for claim in claims:
            if not claim.get("text") or not claim.get("review_ids"):
                raise ValueError(f"Invalid claim: {row['case_id']}")
            gold.update(str(value) for value in claim["review_ids"])
        if not gold <= ids or (status == "answerable" and not gold):
            raise ValueError(f"Invalid gold review IDs: {row['case_id']}")
        prepared.append((row, status, evidence, claims, gold))

    truth, predicted, retrieval = [], [], Counter()
    modes, failures = Counter(), []
    details = output.with_suffix(".jsonl")
    with details.open("w", encoding="utf-8") as handle:
        for row, status, evidence, claims, gold in prepared:
            payload = {"question": row["question"], "corpus": {"reviews": evidence},
                       "counts": {"negative": 0, "neutral": 0, "positive": 0}}
            start = time.perf_counter()
            try:
                answer = request(url, "/chat", payload)
            except (OSError, ValueError) as error:
                failures.append(row["case_id"])
                handle.write(json.dumps({"case_id": row["case_id"], "error": str(error)}) + "\n")
                handle.flush()
                continue
            mode = answer.get("mode")
            modes[mode or "unknown"] += 1
            cited = {str(item["rating_id"]) for item in answer.get("evidence", []) if "rating_id" in item}
            prediction = "insufficient" if mode == "insufficient" else "answerable"
            if status != "ambiguous":
                truth.append(status)
                predicted.append(prediction)
            if status == "answerable":
                retrieval.update({"true_positive": len(cited & gold), "false_positive": len(cited - gold),
                                  "false_negative": len(gold - cited)})
            record = {"case_id": row["case_id"], "question": row["question"], "gold_status": status,
                      "predicted_status": prediction, "gold_claims": claims, "cited_ids": sorted(cited),
                      "mode": mode, "retrieval": answer.get("retrieval"), "answer": answer.get("answer"),
                      "seconds": time.perf_counter() - start}
            handle.write(json.dumps(record, ensure_ascii=False) + "\n")
            handle.flush()
    tp, fp, fn = (retrieval[k] for k in ("true_positive", "false_positive", "false_negative"))
    result = {"cases": len(rows), "failed_case_ids": failures, "modes": dict(modes),
              "status_proxy": classification(truth, predicted, ("insufficient", "answerable")),
              "citation_id_micro": {"tp": tp, "fp": fp, "fn": fn,
                                    "precision": tp / (tp + fp) if tp + fp else 0,
                                    "recall": tp / (tp + fn) if tp + fn else 0,
                                    "f1": 2 * tp / (2 * tp + fp + fn) if 2 * tp + fp + fn else 0},
              "semantic_claim_support_scored": False, "details": details.name}
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")


def quality(annotations, models):
    import torch
    from transformers import AutoModelForSequenceClassification, AutoTokenizer
    from aspects import ASPECTS, LABELS as ASPECT_LABELS
    from aspect_transformer import AspectTransformer
    from relevance_model import (RelevanceSuggestions, CLASSES, embedding_inputs, features, predict)
    from review_risk import ReviewRiskModel, observe
    from signals import clean_text

    torch.set_num_threads(min(4, os.cpu_count() or 1))
    manual = read_csv(annotations / "shopee_test_manual.csv")
    base = models / "sentiment"
    tokenizer = AutoTokenizer.from_pretrained(base, local_files_only=True)
    model = AutoModelForSequenceClassification.from_pretrained(base, local_files_only=True).eval()
    length = int((base / "max_length.txt").read_text())
    labels = ("negative", "neutral", "positive")
    predictions = []
    with torch.inference_mode():
        for offset in range(0, len(manual), 8):
            batch = manual[offset:offset + 8]
            inputs = tokenizer([r["text"] for r in batch], padding=True, truncation=True,
                               max_length=length, return_tensors="pt")
            predictions.extend(labels[i] for i in model(**inputs).logits.argmax(dim=-1).tolist())
    result = {"sentiment_raw": classification([r["manual_sentiment"] for r in manual], predictions, labels)}
    del model, tokenizer
    gc.collect()

    aspect = AspectTransformer.load(base, models / "aspects" / "transformer.safetensors")
    predictions = aspect.predict([r["text"] for r in manual])
    result["aspects"] = {}
    for name in ASPECTS:
        truth = [r[name] for r in manual]
        predicted = [p[name] for p in predictions]
        score = classification(truth, predicted, ASPECT_LABELS)
        mentioned = [(a != "not_mentioned", b != "not_mentioned") for a, b in zip(truth, predicted)]
        tp = sum(a and b for a, b in mentioned)
        denominator = sum(a for a, _ in mentioned) + sum(b for _, b in mentioned)
        score["mention_f1"] = 2 * tp / denominator if denominator else 0
        present = [score["labels"][label]["f1"] for label in ASPECT_LABELS[:3]
                   if score["labels"][label]["support"]]
        score["sentiment_macro_f1"] = statistics.mean(present) if present else None
        result["aspects"][name] = score
    del aspect
    gc.collect()

    rows = read_csv(annotations / "relevance_labels_combined.csv")
    relevance = RelevanceSuggestions.load(models / "relevance-e5-review-embedding" / "model.json",
                                           models / "multilingual-e5-small")
    examples = [dict(text=clean_text(r["text"]), title=clean_text(r["product_title"]), description="") for r in rows]
    texts = sorted(set(embedding_inputs(examples)), key=lambda s: (len(s), s))
    vectors = {}
    for offset in range(0, len(texts), 16):
        batch = texts[offset:offset + 16]
        vectors.update(zip(batch, relevance.encoder.encode(batch), strict=True))
    scores = predict(relevance.classifier, features(examples, vectors, review_embedding=True))
    predicted = [CLASSES[int(i)] for i in scores.argmax(axis=1)]
    result["relevance"] = classification([r["label"] for r in rows], predicted, CLASSES)
    del relevance, vectors
    gc.collect()

    rows = read_csv(annotations / "shopee_review_risk_test.csv")
    groups = defaultdict(list)
    for row in rows:
        groups[row["item_id"]].append(row)
    risk = ReviewRiskModel.load(models / "review-risk" / "model.json")
    truth, predicted = [], []
    for group in groups.values():
        records = [dict(comment=r["comment"], rating_star=int(r["rating_star"] or 0),
                        ctime=int(r["ctime"] or 0)) for r in group]
        for row, observation in zip(group, observe(records), strict=True):
            if row["label"] not in ("suspicious", "no_clear_signal"):
                continue
            truth.append(row["label"])
            flag = risk.score(observation["features"]) >= risk.threshold and bool(observation["reasons"])
            predicted.append("suspicious" if flag else "no_clear_signal")
    result["review_risk_sample_context"] = classification(truth, predicted, ("no_clear_signal", "suspicious"))
    result["review_risk_sample_context"]["uncertain_excluded"] = len(rows) - len(truth)
    chat = read_csv(annotations / "chat_test_manual.csv")
    result["chat_annotation"] = {"cases": len(chat), "statuses": dict(Counter(r["manual_status"] or "unlabelled" for r in chat)),
                                 "quality_scored": False}
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--annotations", type=Path, required=True)
    parser.add_argument("--models", type=Path, default=Path("/models"))
    parser.add_argument("--app", type=Path, default=Path("/app"))
    parser.add_argument("--url", default="http://127.0.0.1:9000")
    parser.add_argument("--repeats", type=int, default=5)
    parser.add_argument("--chat-only", action="store_true", help="Measure three distinct chat questions only")
    parser.add_argument("--chat-evaluate", action="store_true", help="Evaluate all manually labelled chat cases")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.repeats < 1:
        parser.error("--repeats must be positive")
    sys.path.insert(0, str(args.app))
    if args.chat_evaluate:
        chat_evaluate(args.url, args.annotations, args.output)
        print(f"Wrote {args.output}", flush=True)
        return
    if args.chat_only:
        result = {"chat_latency": chat_latency(args.url, args.annotations)}
        args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"Wrote {args.output}", flush=True)
        return
    rows = read_csv(args.annotations / "shopee_test_manual.csv")
    result = {"method": "CPU local models; live HTTP latency, one warm-up per batch size",
              "latency": latency(args.url, rows, args.repeats), "quality": quality(args.annotations, args.models)}
    args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {args.output}", flush=True)


if __name__ == "__main__":
    main()
