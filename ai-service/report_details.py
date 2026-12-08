"""Select report evidence from the same review sample used by sentiment analysis."""
import re

from review_statistics import taste_summary
from signals import clean_text, normalized


ASPECT_NAMES = {
    "quality": "Chất lượng", "price": "Giá", "delivery": "Giao hàng",
    "packaging": "Đóng gói", "shop": "Shop",
}
NO_EXPERIENCE = re.compile(
    r"(?:chưa (?:ăn|dùng|sử dụng|thử|mặc|uống|xài|mở|bóc)(?: thử| qua| đến| sản phẩm| hàng)?"
    r"|chưa (?:biết|rõ)(?: (?:chất lượng|hương vị|thế nào|ra sao|sao|có (?:ngon|tốt) không))*"
    r"|chưa (?:có )?(?:đánh giá|nhận xét)|chưa (?:nhận được|nhận) hàng"
    r"|mới (?:vừa )?nhận(?: được)? hàng|sẽ (?:dùng|ăn|thử)(?: thử| sau)?"
    r"|nếu (?:ngon|tốt|ổn) sẽ (?:ủng hộ|mua lại)(?: dài| dài dài| tiếp)?)"
)
FOOD_CUES = re.compile(
    r"\b(?:thực phẩm|đồ ăn|đồ uống|món ăn|lạp xưởng|xúc xích|ăn thử|ăn ngon|uống ngon|"
    r"khẩu vị|vừa miệng|rã đông|hương vị|nêm nếm|quá mặn|quá ngọt)\b"
)


def insufficient_feedback(comment):
    text = normalized(comment)
    text = re.sub(r"\b(?:hương vị|chất lượng sản phẩm|chất lượng) (?=chưa\b)", "", text)
    text = re.sub(r"\b(?:nha|nhé|ạ|nè|á|luôn)\b", "", text)
    return bool(re.fullmatch(
        rf"{NO_EXPERIENCE.pattern}(?:\s+(?:(?:nên|và|nhưng)\s+)?{NO_EXPERIENCE.pattern})*", text.strip(),
    ))


def report_details(rows, predictions, aspects, title):
    samples = {label: [] for label in ("positive", "neutral", "negative", "insufficient")}
    issue_rows = {key: {} for key in ASPECT_NAMES}
    general = {}
    seen = set()
    ordered = sorted(enumerate(rows), key=lambda pair: (
        -predictions[pair[1]["rating_id"]][1], -min(240, len(pair[1]["comment"])), pair[0],
    ))
    for index, row in ordered:
        label = predictions[row["rating_id"]][0]
        content = normalized(row["comment"])
        excerpt = clean_text(row["comment"])[:240]
        if content not in seen and len(samples[label]) < 2:
            samples[label].append(excerpt)
            seen.add(content)
        if label != "negative":
            continue
        general.setdefault(content, excerpt)
        for key in ASPECT_NAMES:
            if aspects and aspects[index].get(key) == "negative":
                issue_rows[key].setdefault(content, excerpt)

    ranked = sorted(((ASPECT_NAMES[key], examples) for key, examples in issue_rows.items() if examples),
                    key=lambda item: -len(item[1]))
    if not ranked and general:
        ranked = [("Trải nghiệm chung", general)]
    issues = [{"aspect": label, "text": f"{len(examples)} nội dung phản ánh khác nhau. Một review viết “{next(iter(examples.values()))}”"}
              for label, examples in ranked[:3]]

    taste = taste_summary(rows)
    counts = taste["counts"]
    product_aspects = []
    if sum(counts.values()) and (FOOD_CUES.search(normalized(title)) or any(
            FOOD_CUES.search(normalized(row["comment"])) for row in rows)):
        product_aspects.append({"label": "Hương vị", "total": sum(counts.values()),
                                "pos": counts["positive"], "neu": counts["mixed"], "neg": counts["negative"]})
    return {"samples": samples, "issues": issues, "productAspects": product_aspects}, taste
