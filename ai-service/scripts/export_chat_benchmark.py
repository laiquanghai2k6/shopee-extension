"""Export chat validation examples as a human annotation worksheet."""

import argparse
import csv
import hashlib
import json
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "data/clean/chat/validation.jsonl"
DEST = ROOT / "data/annotations/chat_test_manual.csv"
FIELDS = ("case_id", "product_id", "question", "evidence_json", "weak_claims_json",
          "manual_status", "gold_claims_json", "annotator_notes")


def export(source, destination):
    if destination.exists():
        raise FileExistsError(f"Refusing to overwrite existing annotations: {destination}")
    rows = []
    with source.open(encoding="utf-8") as handle:
        for line_number, line in enumerate(handle, 1):
            record = json.loads(line)
            messages = record["messages"]
            user_message = next(message["content"] for message in messages
                                if message["role"] == "user")
            weak_answer = next(message["content"] for message in reversed(messages)
                               if message["role"] == "assistant")
            request = json.loads(user_message)
            evidence = request.get("reviews", [])
            claims = json.loads(weak_answer).get("claims", [])
            if not request.get("question") or not evidence:
                raise ValueError(f"Missing question or evidence on source line {line_number}")
            rows.append({
                "case_id": f"chat-{line_number:04d}",
                "product_id": str(record["product_id"]),
                "question": request["question"],
                "evidence_json": json.dumps(evidence, ensure_ascii=False),
                "weak_claims_json": json.dumps(claims, ensure_ascii=False),
                "manual_status": "",
                "gold_claims_json": "",
                "annotator_notes": "",
            })
    destination.parent.mkdir(parents=True, exist_ok=True)
    with destination.open("x", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(rows)
    source_hash = hashlib.sha256(source.read_bytes()).hexdigest()
    annotation_hash = hashlib.sha256(destination.read_bytes()).hexdigest()
    manifest = destination.with_suffix(".manifest.json")
    with manifest.open("x", encoding="utf-8") as handle:
        json.dump({"source": str(source), "source_sha256": source_hash,
                   "annotation_sha256": annotation_hash, "sample_size": len(rows),
                   "case_ids": [row["case_id"] for row in rows]}, handle, indent=2)
    print(f"Exported {len(rows)} chat cases to {destination}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=SOURCE)
    parser.add_argument("--output", type=Path, default=DEST)
    args = parser.parse_args()
    export(args.source, args.output)


if __name__ == "__main__":
    main()
