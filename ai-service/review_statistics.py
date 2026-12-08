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
        message = (f"Trong {total} review có chữ đã phân tích, tìm thấy {mentioned} review nêu rõ cảm nhận về hương vị. "
                   f"{positive} review khen ngon, {negative} chê và {other} có cả lời khen lẫn chê.")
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
