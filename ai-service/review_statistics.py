"""Counts derived from the analysis snapshot, with review IDs as sources."""
import re
import unicodedata
from collections import defaultdict


def normalized(text):
    text = unicodedata.normalize("NFD", text.casefold().replace("đ", "d"))
    return " ".join(re.findall(r"\w+", "".join(c for c in text if not unicodedata.combining(c))))


TASTE_NEGATIVE = re.compile(r"\b(?:khong (?:he |duoc )?ngon|chang ngon|ko ngon|k ngon|qua man|qua ngot|vi (?:te|do)|an (?:te|do))\b")
TASTE_POSITIVE = re.compile(r"\b(?:(?:an|do an|mon an|vi|mui vi|rat|kha|sieu) ngon|ngon lam|ngon qua|vua mieng|hop khau vi|vua vi)\b|^ngon$")
TOPICS = {
    "taste": ("hương vị", r"\b(?:ngon|huong vi|mui vi|khau vi|vi nhu the nao|vi the nao|man khong|ngot khong)\b"),
    "delivery": ("giao hàng", r"\b(?:giao hang|van chuyen|ship|giao nhanh|giao cham|giao lau)\b"),
    "packaging": ("đóng gói", r"\b(?:dong goi|chong soc|boc hang|boc ky|goi hang)\b"),
    "price": ("giá", r"\b(?:(?<!danh )gia|dang tien|dat tien|mac khong|re khong)\b"),
    "quality": ("chất lượng", r"\b(?:chat luong|do ben|ben khong)\b"),
    "shop": ("dịch vụ của shop", r"\b(?:cham soc|dich vu|tu van|phan hoi|thai do)\b"),
}
UNSUPPORTED_BREAKDOWN = re.compile(r"\b(?:bao nhieu (?:ngay|gio|tien|tuan)|mat bao lau|mat may ngay|gia bao nhieu|gia hien tai|ship bao lau|co freeship|mien phi|duoc doi tra|hoan tien|\d+ (?:ngay|gio|tien|tuan|thang|kg))\b")
FOLLOW_UP = re.compile(r"^(?:con )?(?:(?:co )?bao nhieu(?: (?:nguoi|review|danh gia)(?: (?:noi|thay|nhac den) (?:vay|the))?)?|(?:chiem )?bao nhieu phan tram|co nhieu khong)$")
STAR_QUESTION = re.compile(r"\b([1-5]) (?:sao|star)\b")
COUNT_QUESTION = re.compile(r"\b(?:bao nhieu (?:nguoi|review|danh gia)|ti le|ty le|phan tram)\b")
STOMACH_PAIN = re.compile(r"\b(?:dau bung|bung dau)\b")
REPORTED_PAIN = re.compile(r"\b(?:an|uong|dung)\b.{0,65}\b(?:dau bung|bung dau)\b")
UNCERTAIN_PAIN = re.compile(
    r"\b(?:khong|ko|k|chua|chang|so|lo|de|co the|lieu|neu)\b.{0,40}\b(?:dau bung|bung dau)\b"
    r"|\b(?:dau bung|bung dau) khong\b"
)
FOOD_CONDITION = (
    ("bị nhớt", re.compile(r"\bnhớt\b")),
    ("có mùi hôi", re.compile(r"\b(?:mùi )?hôi\b")),
    ("bị hư", re.compile(r"\b(?:hàng hư|bị hư|ôi thiu|chua thiu|bốc mùi thiu)\b")),
)
NEGATED_CONDITION = r"\b(?:không|ko|k|chưa|chẳng) (?:hề |thấy |bị |có |mùi )*"
DETAIL_QUESTION = re.compile(r"\b(?:giao (?:nhanh|cham)|dong goi (?:chac|ky)|chong soc|bao lau|bao nhieu (?:lan|cai)|qua man|qua ngot|tuoi khong|han su dung|bi (?:vo|mop|do|rach))\b")
FACETS = (
    (re.compile(r"\b(?:giao (?:hang )?(?:nhanh|cham|lau)|ship (?:nhanh|cham|lau)|toc do giao)\b"),
     "tốc độ giao hàng", "giao nhanh", "giao chậm",
     re.compile(r"\b(?:giao (?:hang )?(?:rat )?nhanh|ship nhanh)\b"),
     re.compile(r"\b(?:(?:giao (?:hang )?|ship )(?:rat )?(?:cham|lau|tre|khong nhanh|ko nhanh))\b")),
    (re.compile(r"\b(?:dong goi (?:co )?(?:chac|ky)|boc (?:co )?(?:chac|ky))\b"),
     "độ chắc chắn khi đóng gói", "đóng gói chắc chắn", "đóng gói sơ sài",
     re.compile(r"\b(?:dong goi (?:rat )?(?:chac chan|ky)|boc ky|boc chong soc)\b"),
     re.compile(r"\b(?:dong goi (?:so sai|can than gi|long leo|khong (?:chac chan|ky)))\b")),
)


FOOD_PRODUCT = re.compile(
    r"\b(?:thực phẩm|đồ ăn|đồ uống|món ăn|lạp xưởng|lạp sườn|xúc xích|khô gà|khô bò|"
    r"thịt|cá hộp|hải sản|bánh|kẹo|sô cô la|socola|chocolate|snack|mì|miến|phở|bún|"
    r"cơm|gạo|nước mắm|nước tương|gia vị|trà|cà phê|cacao|sữa|nước ép|nước ngọt|"
    r"trái cây|hoa quả|hạt điều|hạt dinh dưỡng|ngũ cốc|lap xuong|lap suon|xuc xich)\b"
)
OTHER_PRODUCT = re.compile(
    r"\b(?:dép|giày|sandal|ủng|dep di|dep banh mi|son|nước hoa|dầu gội|sữa tắm|sữa rửa mặt|kem đánh răng|"
    r"xà phòng|bánh (?:xe|răng|xà phòng)|máy|cốc|ly|bộ ấm|ấm|bình|phin|lọ|khuôn|túi đựng|hộp đựng)\b"
)


def is_food_product(title):
    if not title:
        return False
    text = unicodedata.normalize("NFC", title).casefold()
    food = FOOD_PRODUCT.search(text)
    other = OTHER_PRODUCT.search(text)
    # The first product cue distinguishes "dép bánh mì" from "kẹo hình dép".
    return food is not None and (other is None or food.start() < other.start())


TASTE_DESCRIPTION_QUESTION = re.compile(
    r"^(?:theo (?:cac )?review )?(?:huong vi|mui vi|vi(?: cua san pham)?)"
    r"(?: (?:cua san pham|mon nay|nay))? (?:co gi(?: dac biet)?|the nao|nhu the nao|ra sao)"
    r"(?: vay| nhi| theo (?:cac )?review)?$"
    r"|^(?:review|nguoi mua|khach hang) (?:noi|nhan xet|mo ta) (?:gi )?ve (?:huong vi|mui vi)(?: ra sao| the nao)?$"
)
TASTE_DESCRIPTORS = {
    "ngọt": re.compile(r"\b(?:(?:vị|hơi|quá|rất) ngọt|ngọt (?:quá|gắt|dịu|nhẹ))\b"),
    "mặn": re.compile(r"\b(?:(?:vị|hơi|quá|rất) mặn|mặn (?:quá|gắt|nhẹ))\b"),
    "cay": re.compile(r"\b(?:(?:vị|hơi|quá|rất) cay|cay (?:quá|xè|nhẹ))\b"),
    "chua": re.compile(r"\b(?:(?:vị|hơi|quá|rất) chua|chua (?:quá|dịu|nhẹ))\b"),
    "béo, ngậy": re.compile(r"\b(?:béo ngậy|vị béo|hơi béo|vị ngậy)\b"),
    "nhạt": re.compile(r"\b(?:(?:vị|hơi|quá|rất) nhạt|nhạt (?:quá|thếch))\b"),
    "mùi khói": re.compile(r"\b(?:mùi|hương|vị) khói\b"),
    "mùi tỏi": re.compile(r"\b(?:mùi|hương|vị) tỏi\b"),
    "mùi tiêu": re.compile(r"\b(?:mùi|hương|vị) tiêu\b"),
}
TASTE_NEGATION = re.compile(r"\b(?:không|ko|chưa|chẳng) (?:hề |thấy |có |bị |còn )*$")


def taste_description_answer(rows, aggregate):
    matches = defaultdict(dict)
    for row in rows:
        for clause in re.split(r"[.!?;,\n]", row["comment"]):
            text = " ".join(unicodedata.normalize("NFC", clause).casefold().split())
            for label, pattern in TASTE_DESCRIPTORS.items():
                if any(not TASTE_NEGATION.search(text[:hit.start()]) for hit in pattern.finditer(text)):
                    matches[label].setdefault(row["rating_id"], row)

    if not matches:
        message = "Chưa tìm thấy mô tả đủ cụ thể để nói sản phẩm có vị gì từ các review trong mẫu."
        if aggregate:
            return {**aggregate, "answer": f"{message}\n\n{aggregate['answer']}"}
        return {"answer": message, "evidence": [], "mode": "insufficient", "retrieval": "none"}

    lines = ["Các mô tả hương vị tìm được trong mẫu review."]
    evidence = {}
    for label, sources in sorted(matches.items(), key=lambda entry: -len(entry[1]))[:4]:
        sample_id, sample = next(iter(sources.items()))
        lines.append(f"• {label.capitalize()} — {len(sources)} review nhắc đến. [review #{sample_id}]")
        evidence[sample_id] = sample
    lines.append("Một review có thể nhắc nhiều đặc điểm.")
    return {"answer": "\n".join(lines), "evidence": list(evidence.values()), "mode": "statistics", "retrieval": "none"}


def taste_summary(rows):
    return count_mentions(rows, TASTE_POSITIVE, TASTE_NEGATIVE)


def stomach_pain_answer(rows):
    reports = []
    conditions = defaultdict(list)
    seen = set()
    for row in rows:
        if row["rating_id"] in seen:
            continue
        seen.add(row["rating_id"])
        clauses = [normalized(clause) for clause in re.findall(r"[^.!?;\n]+\??", row["comment"])
                   if not clause.endswith("?")]
        if any(REPORTED_PAIN.search(clause) and not UNCERTAIN_PAIN.search(clause) for clause in clauses):
            reports.append(row)
        text = " ".join(unicodedata.normalize("NFC", row["comment"]).casefold().split())
        signs = tuple(label for label, pattern in FOOD_CONDITION
                      if pattern.search(re.sub(NEGATED_CONDITION + pattern.pattern, " ", text)))
        if signs:
            conditions[signs].append(row)

    message = (f"Trong mẫu review, {len(reports)} review kể bị đau bụng sau khi dùng sản phẩm. "
               "Thông tin này chưa đủ để xác định nguyên nhân." if reports else
               "Trong mẫu chưa thấy review kể rõ bị đau bụng sau khi dùng sản phẩm.")
    evidence = reports[:1]
    if conditions:
        groups = []
        for signs, matches in sorted(conditions.items(), key=lambda group: -len(group[1])):
            description = ", ".join(signs[:-1]) + f" và {signs[-1]}" if len(signs) > 1 else signs[0]
            groups.append(f"{len(matches)} review mô tả sản phẩm {description}.")
            evidence.append(matches[0])
        message += " " + " ".join(groups)
    if not reports:
        message += " Mẫu review này chưa đủ để biết ăn vào có bị đau bụng hay không."
    sources = {row["rating_id"]: row for row in evidence}
    return {"answer": message, "evidence": list(sources.values())[:4],
            "mode": "statistics" if evidence else "insufficient", "retrieval": "none"}


def count_mentions(rows, positive_pattern, negative_pattern):
    counts = dict(positive=0, negative=0, mixed=0)
    evidence = []
    seen = set()
    for row in rows:
        if row["rating_id"] in seen:
            continue
        seen.add(row["rating_id"])
        text = normalized(row["comment"])
        negative = bool(negative_pattern.search(text))
        positive = bool(positive_pattern.search(negative_pattern.sub(" ", text)))
        if not (positive or negative):
            continue
        label = "mixed" if positive and negative else "positive" if positive else "negative"
        counts[label] += 1
        if sum(item["label"] == label for item in evidence) < 1:
            evidence.append({"rating_id": row["rating_id"], "label": label, "comment": row["comment"][:240]})
    return {"counts": counts, "evidence": evidence}


def topic_for(question, previous_question):
    text = normalized(question)
    if UNSUPPORTED_BREAKDOWN.search(text):
        return None
    if previous_question and FOLLOW_UP.fullmatch(text):
        text = normalized(previous_question)
        if UNSUPPORTED_BREAKDOWN.search(text):
            return None
    if DETAIL_QUESTION.search(text):
        return None
    matches = [key for key, (_, pattern) in TOPICS.items() if re.search(pattern, text)]
    return matches[0] if len(matches) == 1 else None


def facet_for(question, previous_question):
    text = normalized(question)
    if previous_question and FOLLOW_UP.fullmatch(text):
        text = normalized(previous_question)
    if UNSUPPORTED_BREAKDOWN.search(text):
        return None
    matches = [facet[1:] for facet in FACETS if facet[0].search(text)]
    return matches[0] if len(matches) == 1 else None


def topic_answer(topic, total, summary, corpus, facet=None):
    if facet:
        label, positive_label, negative_label, positive_pattern, negative_pattern = facet
        topic_data = count_mentions(corpus, positive_pattern, negative_pattern)
    elif topic == "taste":
        topic_data = summary.get("taste") or taste_summary(corpus)
    else:
        topic_data = (summary.get("aspects") or {}).get(topic)
    if not topic_data or not total:
        return None
    counts = topic_data["counts"]
    positive, negative = counts["positive"], counts["negative"]
    other = counts.get("mixed", counts.get("neutral", 0))
    mentioned = positive + negative + other
    if not mentioned:
        return None
    if facet:
        message = (f"Trong {total} review có chữ đã phân tích, {mentioned} review nhận xét rõ về {label}. "
                   f"{positive} review nói {positive_label}, {negative} nói {negative_label}, "
                   f"{other} có cả hai nhận xét.")
    elif topic == "taste":
        message = (f"Trong {total} review đã phân tích, bộ lọc tìm thấy {mentioned} review có lời khen hoặc chê về hương vị. "
                   f"{positive} review khen ngon, {negative} review chê")
        message += f" và {other} review có cả lời khen lẫn chê." if other else "."
    else:
        message = (f"Trong {total} review có chữ đã phân tích, mô hình nhận diện {mentioned} review nhắc đến {TOPICS[topic][0]}. "
                   f"{positive} tích cực, {negative} tiêu cực và {other} trung tính.")
    share = f"{mentioned / total:.1%}".replace(".", ",")
    message += f" Số review được nhận diện chiếm {share} mẫu có chữ."
    by_id = {row["rating_id"]: row for row in corpus}
    evidence = []
    for item in topic_data["evidence"][:3]:
        source = by_id.get(item["rating_id"])
        if source:
            evidence.append({**source, "comment": item["comment"][:240]})
    return {"answer": message, "evidence": evidence, "mode": "statistics", "retrieval": "none"}
