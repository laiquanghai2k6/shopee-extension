"""Build auditable, weakly supervised instruction data from collector archives."""
import argparse
import json
import random
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from review_chat import EVIDENCE_LIMIT, distinct_reviews, messages_for, new_corpus, normalized
from review_relevance import exclusion_reason


TOPICS = (
    (("Mọi người nhận xét gì về cách đóng gói?", "Hàng có được bọc kỹ khi gửi không?"),
     (("khen hàng được bọc cẩn thận", ("boc can than", "boc ky", "dong goi chac chan")),
      ("phản ánh hộp bị móp", ("hop mop", "hop bi mop")))),
    (("Người mua nói gì về giao hàng?", "Shop giao nhanh hay chậm theo review?"),
     (("khen hàng đến nhanh", ("giao nhanh", "ship nhanh")),
      ("phản ánh hàng đến chậm", ("giao cham", "ship lau")))),
    (("Khách nhận xét gì về giá?", "Giá bán được đánh giá thế nào?"),
     (("nhận xét giá phải chăng", ("gia hop ly", "gia re", "gia tot")),
      ("nhận xét giá khá cao", ("gia cao", "dat tien")))),
    (("Đánh giá nói gì về kích cỡ?", "Người mua có nhắc tới size không?"),
     (("nhận xét kích cỡ vừa vặn", ("vua chan", "dung size")),
      ("cho rằng kích cỡ rộng hơn mong đợi", ("qua rong",)),
      ("cho rằng kích cỡ chật hơn mong đợi", ("qua chat",)))),
    (("Người mua mô tả chất liệu thế nào?", "Có nhận xét nào về chất liệu?"),
     (("mô tả chất vải hơi mỏng", ("vai mong",)),
      ("mô tả chất vải dày dặn", ("vai day",)),
      ("mô tả vải mềm khi chạm", ("vai mem",)))),
    (("Khách nhận được đủ số lượng không?", "Có nhận xét nào về giao thiếu hàng?"),
     (("cho biết đơn hàng bị thiếu món", ("giao thieu", "thieu hang", "thieu mon")),
      ("cho biết đơn hàng đủ số món", ("nhan du hang", "du so luong")))),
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
    return any(f" {term} " in words
               and all(f" {negation} {term} " not in words for negation in ("khong", "ko", "k", "chua"))
               for term in terms)


def make_records(product_id, rows, rng):
    rows = [{**row, "comment": row["comment"][:360]} for row in rows]
    for questions, descriptions in TOPICS:
        groups = {description: [row for row in rows if matches_topic(row, terms)]
                  for description, terms in descriptions}
        matched_ids = {row["rating_id"] for group in groups.values() for row in group}
        distractors = [row for row in rows if row["rating_id"] not in matched_ids]
        active_groups = {description: group for description, group in groups.items() if group}
        for index in range(min(3, len(matched_ids))):
            per_group = EVIDENCE_LIMIT // len(active_groups)
            context = {row["rating_id"]: row for group in groups.values() if group
                       for row in rng.sample(group, min(per_group, len(group)))}
            claims = [{"text": description, "review_ids": [row["rating_id"] for row in group
                                                          if row["rating_id"] in context]}
                      for description, group in active_groups.items()]
            context = list(context.values()) + rng.sample(distractors, min(EVIDENCE_LIMIT - len(context), len(distractors)))
            rng.shuffle(context)
            yield record(product_id, questions[index % len(questions)], context, claims)
        if matched_ids and len(distractors) >= 3:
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
