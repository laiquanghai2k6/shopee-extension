"""Build auditable, weakly supervised instruction data from collector archives."""
import argparse
import json
import random
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from review_chat import distinct_reviews, messages_for, new_corpus, normalized
from review_relevance import exclusion_reason


TOPICS = (
    (("Mọi người nhận xét gì về cách đóng gói?", "Hàng có được bọc kỹ khi gửi không?"),
     ("dong goi", "boc hang", "boc can than", "boc ky", "hop mop", "chong soc")),
    (("Người mua nói gì về giao hàng?", "Shop giao nhanh hay chậm theo review?"),
     ("giao hang", "giao nhanh", "giao cham", "ship nhanh", "ship lau", "van chuyen")),
    (("Khách nhận xét gì về giá?", "Giá bán được đánh giá thế nào?"),
     ("gia ca", "gia hop ly", "gia re", "gia cao", "gia tot", "dang tien", "dat tien")),
    (("Đánh giá nói gì về kích cỡ?", "Người mua có nhắc tới size không?"),
     ("kich thuoc", " size ", "vua chan", "qua rong", "qua chat", "dung size")),
    (("Người mua mô tả chất liệu thế nào?", "Có nhận xét nào về chất liệu?"),
     ("chat lieu", "vai mong", "vai day", "vai mem", "vai cung", "nhua cung")),
    (("Khách nhận được đủ số lượng không?", "Có nhận xét nào về giao thiếu hàng?"),
     ("so luong", "giao thieu", "thieu hang", "nhan du", "thieu mon", "du so luong")),
)


def load_products(source):
    products = defaultdict(dict)
    for path in sorted(source.glob("*.json")):
        payload = json.loads(path.read_text(encoding="utf-8-sig"))
        product_id = str(payload["itemid"])
        for raw in payload["ratings"]:
            if str(raw.get("itemid", product_id)) != product_id:
                continue
            identifier, star, comment = str(raw.get("cmtid")), raw.get("rating_star"), raw.get("comment")
            if (identifier.isascii() and identifier.isdecimal() and type(star) is int
                    and 1 <= star <= 5 and isinstance(comment, str)
                    and len(comment.strip()) >= 12 and exclusion_reason(comment, None) is None):
                products[product_id][identifier] = {
                    "rating_id": identifier, "rating_star": star, "comment": comment,
                }
    return {product: distinct_reviews(new_corpus(None, list(rows.values()))["reviews"])
            for product, rows in products.items() if len(rows) >= 3}


def matches_topic(row, terms):
    words = f" {normalized(row['comment'])} "
    return any(f" {term.strip()} " in words for term in terms)


def make_records(product_id, rows, rng):
    rows = [{**row, "comment": row["comment"][:360]} for row in rows]
    for questions, terms in TOPICS:
        matches = [row for row in rows if matches_topic(row, terms)]
        distractors = [row for row in rows if not matches_topic(row, terms)]
        for index, match in enumerate(rng.sample(matches, min(3, len(matches)))):
            context = [match, *rng.sample(distractors, min(2, len(distractors)))]
            rng.shuffle(context)
            yield record(product_id, questions[index % len(questions)], context, [{
                "text": f"Một người mua nhận xét “{match['comment']}”.",
                "review_ids": [match["rating_id"]],
            }])
        if len(distractors) >= 3:
            # The matching review is withheld, while all context stays in this product.
            yield record(product_id, rng.choice(questions), rng.sample(distractors, 3), [])


def record(product_id, question, reviews, claims):
    messages = messages_for(question, reviews)
    messages.append({"role": "assistant", "content": json.dumps({"claims": claims}, ensure_ascii=False)})
    return {"product_id": product_id, "messages": messages}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path("received"))
    parser.add_argument("--output", type=Path, default=Path("ai-service/data/clean/chat"))
    args = parser.parse_args()
    products = load_products(args.source)
    ids = sorted(products)
    if len(ids) < 3:
        parser.error("At least three products with usable reviews are required")
    rng = random.Random(42)
    rng.shuffle(ids)
    eval_count = max(1, round(len(ids) * 0.2))
    evaluation_ids, training_ids = ids[:eval_count], ids[eval_count:]
    held_out_texts = {normalized(row["comment"][:360]) for product in evaluation_ids for row in products[product]}
    args.output.mkdir(parents=True, exist_ok=True)
    for split, group in (("train", training_ids), ("validation", evaluation_ids)):
        examples = []
        for product in group:
            rows = products[product]
            if split == "train":
                rows = [row for row in rows if normalized(row["comment"][:360]) not in held_out_texts]
            examples.extend(make_records(product, rows, rng))
        rng.shuffle(examples)
        with (args.output / f"{split}.jsonl").open("w", encoding="utf-8") as stream:
            for example in examples:
                stream.write(json.dumps(example, ensure_ascii=False) + "\n")
        grounded = sum(bool(json.loads(row["messages"][-1]["content"])["claims"]) for row in examples)
        print(f"{split}: {len(examples)} examples ({grounded} with citations), "
              f"{len({row['product_id'] for row in examples})} products")


if __name__ == "__main__":
    main()
