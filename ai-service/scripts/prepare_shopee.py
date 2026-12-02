"""Gộp review Shopee từ received/*.json thành data/clean/shopee.jsonl.

Chạy từ bất kỳ thư mục nào: python ai-service/scripts/prepare_shopee.py
"""

import argparse
import json
import re
import unicodedata
from collections import Counter
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_INPUT = PROJECT_ROOT / "received"
DEFAULT_OUTPUT = PROJECT_ROOT / "ai-service/data/clean/shopee.jsonl"


def clean_text(value):
    if not isinstance(value, str):
        return ""
    return re.sub(r"\s+", " ", unicodedata.normalize("NFC", value)).strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input-dir", type=Path, default=DEFAULT_INPUT,
                        help="Thư mục chứa các file JSON review (mặc định: received/)")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT,
                        help="Đường dẫn JSONL đầu ra")
    args = parser.parse_args()

    files = sorted(args.input_dir.glob("*.json"))
    if not files:
        parser.error(f"Không tìm thấy file JSON trong {args.input_dir}")

    counts = Counter()
    stars_count = Counter()
    labels_count = Counter()
    per_file = Counter()
    seen = set()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = args.output.with_name(args.output.name + ".tmp")
    try:
        with temporary.open("w", encoding="utf-8", newline="\n") as output:
            for path in files:
                with path.open(encoding="utf-8") as source:
                    data = json.load(source)
                if not isinstance(data, dict) or not isinstance(data.get("ratings"), list):
                    raise ValueError(f"{path}: cần object chứa danh sách 'ratings'")
                shop_id, item_id = str(data["shopid"]), str(data["itemid"])
                for review in data["ratings"]:
                    counts["read"] += 1
                    text = clean_text(review.get("comment"))
                    if len(text) < 5:
                        counts["short_or_empty"] += 1
                        continue
                    stars = review.get("rating_star")
                    if type(stars) is not int or stars not in range(1, 6):
                        counts["invalid_stars"] += 1
                        continue
                    rating_id = review.get("cmtid")
                    if rating_id is None:
                        counts["missing_id"] += 1
                        continue
                    key = (shop_id, item_id, str(rating_id))
                    if key in seen:
                        counts["duplicate"] += 1
                        continue
                    seen.add(key)
                    label = 0 if stars <= 2 else 1 if stars == 3 else 2
                    row = {
                        "text": text,
                        "label": label,
                        "stars": stars,
                        "source": "shopee",
                        "shop_id": shop_id,
                        "item_id": item_id,
                        "rating_id": str(rating_id),
                    }
                    output.write(json.dumps(row, ensure_ascii=False) + "\n")
                    counts["saved"] += 1
                    per_file[path.name] += 1
                    stars_count[stars] += 1
                    labels_count[label] += 1
        temporary.replace(args.output)
    finally:
        temporary.unlink(missing_ok=True)

    print(f"Đầu ra: {args.output}")
    print(f"File: {len(files)} | Đọc: {counts['read']} | Lưu: {counts['saved']}")
    print("Loại bỏ: " + ", ".join(
        f"{name}={counts[name]}" for name in ("short_or_empty", "invalid_stars", "missing_id", "duplicate")
    ))
    for name, count in per_file.items():
        print(f"  {name}: {count} review")
    print("Số sao: " + ", ".join(f"{star}={stars_count[star]}" for star in range(1, 6)))
    print("Nhãn (0=tiêu cực, 1=trung tính, 2=tích cực): " +
          ", ".join(f"{label}={labels_count[label]}" for label in range(3)))


if __name__ == "__main__":
    main()
