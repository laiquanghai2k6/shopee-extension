"""Inspect the local Shopee training data without downloading a dataset."""
from collections import Counter
import json
from pathlib import Path

source = Path(__file__).resolve().parent / "data/clean/shopee.jsonl"
rows = [json.loads(line) for line in source.open(encoding="utf-8") if line.strip()]
print(f"Shopee reviews: {len(rows)}")
print(f"Labels: {dict(sorted(Counter(row['label'] for row in rows).items()))}")
print(f"Products: {len(set((row['shop_id'], row['item_id']) for row in rows))}")
print(f"First row: {rows[0] if rows else None}")
