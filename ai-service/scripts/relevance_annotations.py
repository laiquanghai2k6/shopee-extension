"""Prepare product metadata and manual relevance samples from local review archives."""

import argparse
import csv
import hashlib
import json
import random
import re
import sys
from collections import Counter, defaultdict, deque
from dataclasses import dataclass
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "ai-service"))
from signals import clean_text, words

ANNOTATIONS = ROOT / "ai-service/data/annotations"
PRODUCT_FIELDS = ("shop_id", "item_id", "product_title", "product_description",
                  "category", "title_source", "product_url")
LABEL_FIELDS = ("review_id", "item_id", "product_title", "text", "label")
COMPARISON = re.compile(
    r"\b(?:so với|so sánh|khác với|giống như|không bằng|hơn loại|hơn mẫu|loại cũ|mẫu cũ|hãng khác)\b"
)
GENERIC = re.compile(
    r"\b(?:giao hàng|giao nhanh|giao chậm|đóng gói|shipper|shop tư vấn|shop nhiệt tình|"
    r"nhận được hàng|chưa dùng|chưa sử dụng|chưa thử)\b"
)


@dataclass(frozen=True)
class Review:
    product: tuple[str, str]
    review_id: str
    text: str
    stars: int


def product_key(row):
    return str(row.get("shopid", "")), str(row.get("itemid", ""))


def digits(value):
    return bool(re.fullmatch(r"[0-9]+", value))


def archives(directory):
    paths = sorted(directory.glob("*.json"))
    if not paths:
        raise ValueError(f"No review archives found in {directory}")
    for path in paths:
        data = json.loads(path.read_bytes())
        if not isinstance(data, dict) or not all(map(digits, product_key(data))) or not isinstance(data.get("ratings"), list):
            raise ValueError(f"Invalid review archive: {path}")
        yield data


def write_csv(path, fields, rows):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("x", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)


def spreadsheet_text(value):
    # Keep formulas inert when the annotation CSV is opened in a spreadsheet.
    return "'" + value if value.lstrip().startswith(("=", "+", "-", "@")) else value


def archive_products(directory):
    titles = defaultdict(lambda: defaultdict(Counter))
    descriptions = defaultdict(Counter)
    for data in archives(directory):
        key = product_key(data)
        sources = titles[key]
        if title := clean_text(data.get("product_title")):
            sources["archive.product_title"][title] += 1
        if description := clean_text(data.get("product_description")):
            descriptions[key][description] += 1
        for rating in data["ratings"]:
            if not isinstance(rating, dict) or product_key(rating) != key:
                continue
            original = rating.get("original_item_info")
            items = rating.get("product_items")
            candidates = [("original_item_info", original)]
            if isinstance(items, list):
                candidates.extend(("product_items", item) for item in items)
            for source, info in candidates:
                if isinstance(info, dict) and product_key(info) == key and (title := clean_text(info.get("name"))):
                    sources[source][title] += 1

    rows = []
    for (shop_id, item_id), sources in sorted(titles.items()):
        key = shop_id, item_id
        source = next((name for name in ("archive.product_title", "original_item_info", "product_items")
                       if sources[name]), "")
        title = sources[source].most_common(1)[0][0] if source else ""
        description = descriptions[key].most_common(1)[0][0] if descriptions[key] else ""
        rows.append(dict(shop_id=shop_id, item_id=item_id, product_title=spreadsheet_text(title),
                         product_description=spreadsheet_text(description), category="",
                         title_source=source, product_url=f"https://shopee.vn/product/{shop_id}/{item_id}"))
    return rows


def export_products(directory, output):
    rows = archive_products(directory)
    write_csv(output, PRODUCT_FIELDS, rows)
    print(f"{len(rows)} products, {sum(bool(row['product_title']) for row in rows)} titles, "
          f"{sum(bool(row['product_description']) for row in rows)} descriptions: {output}")


def load_products(path):
    products = {}
    with path.open(encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        if not {"shop_id", "item_id", "product_title"} <= set(reader.fieldnames or ()):
            raise ValueError(f"Missing product columns: {path}")
        for row in reader:
            key = row["shop_id"], row["item_id"]
            if not all(isinstance(value, str) and digits(value) for value in key) or key in products:
                raise ValueError(f"Invalid or duplicate product key: {key}")
            products[key] = row
    return products


def load_reviews(directory, products, *, excluded_products=()):
    reviews = {}
    archived_products = set()
    for data in archives(directory):
        key = product_key(data)
        if key in excluded_products:
            continue
        archived_products.add(key)
        for row in data["ratings"]:
            if not isinstance(row, dict) or product_key(row) != key:
                continue
            review_id = str(row.get("cmtid", ""))
            text = row.get("comment")
            stars = row.get("rating_star")
            if digits(review_id) and isinstance(text, str) and text.strip() and type(stars) is int and 1 <= stars <= 5:
                reviews[key, review_id] = Review(key, review_id, text, stars)
    missing = [key for key in sorted(archived_products) if not clean_text(products.get(key, {}).get("product_title"))]
    if missing:
        raise ValueError(f"Fill product titles in metadata CSV first: {missing}")
    return list(reviews.values())


def balanced_order(rows, products, rng):
    """Round-robin categories, products and available stars in each candidate pool."""
    buckets = defaultdict(lambda: defaultdict(lambda: defaultdict(deque)))
    rows = list(rows)
    rng.shuffle(rows)
    for row in rows:
        category = clean_text(products[row.product].get("category")).casefold()
        buckets[category][row.product][row.stars].append(row)

    def cycle(items):
        items = list(items)
        rng.shuffle(items)
        return deque(items)

    categories = cycle(buckets)
    keys_by_category = {category: cycle(groups) for category, groups in buckets.items()}
    stars_by_product = {product: cycle(groups) for category in buckets.values()
                        for product, groups in category.items()}
    while categories:
        category = categories.popleft()
        keys = keys_by_category[category]
        product = keys.popleft()
        stars = stars_by_product[product]
        star = stars.popleft()
        bucket = buckets[category][product][star]
        yield bucket.popleft()
        if bucket:
            stars.append(star)
        if stars:
            keys.append(product)
        if keys:
            categories.append(category)


def sample_reviews(directory, metadata, output, count, seed):
    manifest_path = output.with_suffix(".manifest.json")
    for path in (output, manifest_path):
        if path.exists():
            raise FileExistsError(f"Existing annotation export: {path}. Use another --output.")
    products = load_products(metadata)
    rng = random.Random(seed)
    reviews = load_reviews(directory, products)
    rng.shuffle(reviews)
    unique = {(row.product, clean_text(row.text).casefold()): row for row in reviews}
    reviews = list(unique.values())
    if count > len(reviews):
        raise ValueError(f"Requested {count} samples but only {len(reviews)} distinct product/text pairs are available")

    tokens_by_product = {key: set(words(row["product_title"])) for key, row in products.items()}
    selected = {}

    def take(cohort, limit, candidates):
        for row in balanced_order(candidates, products, rng):
            if limit <= 0:
                break
            key = row.product, row.review_id
            if key not in selected:
                selected[key] = row, cohort
                limit -= 1

    baseline_count = (3 * count + 4) // 5
    take("balanced", baseline_count, reviews)
    pools = defaultdict(list)
    for row in reviews:
        text = clean_text(row.text).casefold()
        tokens = words(text)
        if COMPARISON.search(text):
            pools["comparison"].append(row)
        if GENERIC.search(text) or text in {"ok", "oke", "okay", "good", "tốt", "hài lòng"}:
            pools["generic_candidate"].append(row)
        if len(tokens) <= 5:
            pools["short"].append(row)
        if len(tokens) >= 16 and not tokens_by_product[row.product].intersection(tokens):
            pools["low_title_overlap"].append(row)
    share, remainder = divmod(count - baseline_count, 4)
    for index, cohort in enumerate(("comparison", "generic_candidate", "short", "low_title_overlap")):
        take(cohort, share + int(index < remainder), pools[cohort])
    take("balanced", count - len(selected), reviews)
    rows = list(selected.values())
    rng.shuffle(rows)
    write_csv(output, LABEL_FIELDS, (
        {"review_id": row.review_id, "item_id": row.product[1],
         "product_title": products[row.product]["product_title"],
         "text": spreadsheet_text(row.text), "label": ""}
        for row, _ in rows
    ))
    cohorts = Counter(cohort for _, cohort in rows)
    product_counts = Counter(row.product for row, _ in rows)
    with manifest_path.open("x", encoding="utf-8") as handle:
        json.dump({
            "seed": seed, "sample_size": len(rows), "eligible_product_text_pairs": len(reviews),
            "products_csv_sha256": hashlib.sha256(metadata.read_bytes()).hexdigest(),
            "cohort_counts": cohorts,
            "product_counts": [{"shop_id": key[0], "item_id": key[1], "count": n}
                               for key, n in sorted(product_counts.items())],
            "sample": [{"shop_id": row.product[0], "item_id": row.product[1],
                        "review_id": row.review_id, "stars": row.stars, "cohort": cohort}
                       for row, cohort in rows],
        }, handle, indent=2)
    print(f"{len(rows)} reviews from {len(product_counts)} products: {dict(cohorts)}")
    print(f"Annotation CSV: {output}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--received", type=Path, default=ROOT / "received")
    subparsers = parser.add_subparsers(dest="action", required=True)
    products = subparsers.add_parser("products", help="Extract title metadata from review archives")
    products.add_argument("--output", type=Path, default=ANNOTATIONS / "relevance_products.csv")
    sample = subparsers.add_parser("sample", help="Export an unlabeled review CSV")
    sample.add_argument("--products", type=Path, default=ANNOTATIONS / "relevance_products.csv")
    sample.add_argument("--output", type=Path, default=ANNOTATIONS / "relevance_labels.csv")
    sample.add_argument("--count", type=int, default=600)
    sample.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()
    try:
        if args.action == "products":
            export_products(args.received, args.output)
        elif args.count < 1:
            parser.error("--count must be positive")
        else:
            sample_reviews(args.received, args.products, args.output, args.count, args.seed)
    except (ValueError, OSError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
