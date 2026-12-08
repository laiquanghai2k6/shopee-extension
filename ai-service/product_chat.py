"""Answer listing questions from the Shopee data captured with the review sample."""
import re

from review_statistics import normalized


PIECES = ("cây", "cái", "chiếc", "miếng", "thanh", "viên", "sản phẩm", "món", "bộ", "quả")
PACKAGES = ("gói", "hộp", "túi", "bịch", "chai", "lon")
UNITS = {normalized(unit): unit for unit in (*PIECES, *PACKAGES)}
PIECE = rf"(?:{'|'.join(PIECES)})"
QUANTITY_QUESTION = re.compile(
    rf"\b(?:may|bao nhieu) ({'|'.join(UNITS)})\b"
    r"|\b(?:quy cach|so luong (?:trong|moi|dong goi))\b"
)
CONTENT_QUANTITY = re.compile(
    rf"(?<![\w.,])\d+(?:\s*[-–~]\s*\d+)?\s*(?:{'|'.join(UNITS.values())})\b", re.I
)
WEIGHT = re.compile(r"\b\d+(?:[.,]\d+)?\s*(?:mg|g|kg|gam|gram)\b", re.I)
REVIEW_QUESTION = re.compile(
    r"\b(?:review|danh gia cua|nguoi mua|khach (?:hang )?(?:noi|bao|nhan|phan anh|nhan xet)"
    r"|thuc te|mau phan tich)\b"
)
SPECS = (
    (r"\b(?:thanh phan|nguyen lieu)\b", r"\b(?:thanh phan|nguyen lieu)\b"),
    (r"\b(?:han su dung|het han|hsd)\b", r"\b(?:han su dung|hsd)\b"),
    (r"\b(?:bao quan|cat giu)\b", r"\b(?:bao quan|cat giu)\b"),
    (r"\b(?:xuat xu|san xuat o dau|nuoc nao)\b", r"\b(?:xuat xu|san xuat tai|made in)\b"),
    (r"\b(?:cach (?:dung|su dung|che bien)|huong dan)\b", r"\b(?:cach (?:dung|su dung|che bien)|huong dan)\b"),
    (r"\b(?:bao hanh|warranty)\b", r"\b(?:bao hanh|warranty)\b"),
    (r"\b(?:kich thuoc|dung luong|dung tich|chat lieu|khoi luong|trong luong|mau sac|thuong hieu)\b", None),
)


def listing_answer(text, mode="product"):
    return {"answer": text, "evidence": [], "mode": mode, "retrieval": "none"}


def money(price):
    return f"{price:,.0f}".replace(",", ".") + " ₫"


def explicit_piece_counts(text):
    return {normalized(match.group().replace(" ", "")) for match in CONTENT_QUANTITY.finditer(text)}


def description_lines(info):
    for line in (info.get("title", ""), *re.split(r"[\r\n]+|(?<=[.!?;])\s+", info.get("description", ""))):
        line = " ".join(line.split())
        if line:
            yield line


PRODUCT_EVIDENCE_LIMIT = 3


def product_passages(info):
    """Represent listing fields as small, independently citable passages."""
    if not info:
        return []
    passages = []
    fields = (("title", "Tên sản phẩm"), ("rating", "Điểm đánh giá trên Shopee, tính trên 5 sao"),
              ("sold", "Đã bán"), ("stock", "Tồn kho khi phân tích"))
    for key, label in fields:
        if key in info:
            passages.append(f"{label}: {info[key]}")
    if "price_vnd" in info:
        price = money(info["price_vnd"])
        if "max_price_vnd" in info:
            price += f" đến {money(info['max_price_vnd'])}"
        passages.append(f"Giá khi phân tích: {price}")
    passages.extend(f"Phân loại trên Shopee: {option}" for option in info.get("options", []))

    # Split long descriptions at word boundaries and keep a small overlap at seams.
    for line in description_lines({"description": info.get("description", "")}):
        words = line.split()
        chunk = []
        length = 0
        for word in words:
            if chunk and length + len(word) > 300:
                passages.append(" ".join(chunk))
                chunk = chunk[-5:]
                length = sum(len(part) + 1 for part in chunk)
            chunk.append(word[:300])
            length += len(chunk[-1]) + 1
        if chunk:
            passages.append(" ".join(chunk))
    return [{"rating_id": f"P{index}", "comment": passage}
            for index, passage in enumerate(dict.fromkeys(passages), start=1)]


def option_key(value):
    return re.sub(r"(?<=\d) (?=(?:mg|kg|g|gam|gram)\b)", "", normalized(value))


def quantity_answer(text, requested_unit, lines, options):
    unit = UNITS[requested_unit] if requested_unit not in (None, "cai", "chiec", "san pham") else PIECE
    quantity = re.compile(rf"(?<![\w.,])\d+(?:\s*[-–~]\s*\d+)?\s*{unit}\b", re.I)
    keyed_text = f" {option_key(text)} "
    matched = [option for option in options if f" {option_key(option)} " in keyed_text]
    if not matched:
        matched = [option for option in options
                   if any(f" {option_key(weight)} " in keyed_text for weight in WEIGHT.findall(option))]
    variants = matched or options
    quantity_variants = [option for option in variants if quantity.search(option)]
    if quantity_variants:
        shown = "; ".join(variants[:8]) + ("; …" if len(variants) > 8 else "")
        return listing_answer(f"Phân loại ghi trên trang sản phẩm — {shown}.")

    facts = list(dict.fromkeys(line[:320] for line in lines if quantity.search(line)))[:3]
    if facts:
        return listing_answer("Thông tin quy cách từ trang sản phẩm\n" + "\n".join(facts))

    weights = list(dict.fromkeys(match.group() for line in [*variants, *lines] for match in WEIGHT.finditer(line)))
    packaging = list(dict.fromkeys(match.group() for line in [*variants, *lines]
                                   for match in CONTENT_QUANTITY.finditer(line)))
    if weights or packaging:
        details = ", ".join((weights + packaging)[:6])
        return listing_answer(f"Trang sản phẩm ghi {details}. Chưa thấy số lượng bạn hỏi trong mỗi đơn vị bán.")
    return listing_answer("Thông tin từ trang sản phẩm chưa ghi rõ số lượng bạn hỏi trong mỗi đơn vị bán.", "insufficient")


def answer_from_product(question, info):
    if not info:
        return None
    text = normalized(question)
    if REVIEW_QUESTION.search(text):
        return None
    options = info.get("options", [])
    quantity = QUANTITY_QUESTION.search(text)
    if quantity and not re.search(r"\b(?:da ban|ton kho|con lai|con may|con bao nhieu)\b", text):
        return quantity_answer(text, quantity[1], list(description_lines(info)), options)
    if "da ban" in text and info.get("sold"):
        return listing_answer(f"Trang Shopee hiển thị đã bán {info['sold']}.")
    if re.search(r"\b(?:ton kho|con hang|con may|con bao nhieu)\b", text) and "stock" in info:
        return listing_answer(f"Tồn kho hiển thị lúc phân tích: {info['stock']} sản phẩm.")
    if re.search(r"\b(?:may sao|bao nhieu sao|diem danh gia|sao trung binh)\b", text) and "rating" in info:
        return listing_answer(f"Điểm đánh giá trên trang Shopee là {info['rating']:g}/5 sao.")
    if re.search(r"\b(?:gia bao nhieu|bao nhieu tien|gia (?:ban|niem yet|hien tai)|(?:may|bao nhieu) (?:dong|nghin|trieu))\b", text) and "price_vnd" in info:
        price = money(info["price_vnd"])
        if "max_price_vnd" in info:
            price += f" đến {money(info['max_price_vnd'])}"
        return listing_answer(f"Giá hiển thị lúc phân tích: {price}.")
    if re.search(r"\b(?:ten san pham|san pham (?:nay )?ten gi|san pham gi day)\b", text) and info.get("title"):
        return listing_answer(f"Trang Shopee ghi tên sản phẩm là {info['title']}.")
    if re.search(r"\b(?:phan loai|lua chon|may loai|bao nhieu loai)\b", text) and options:
        shown = "; ".join(options[:8]) + ("; …" if len(options) > 8 else "")
        return listing_answer(f"Các phân loại trên trang sản phẩm gồm {shown}.")
    for question_pattern, source_pattern in SPECS:
        match = re.search(question_pattern, text)
        if not match:
            continue
        pattern = source_pattern or rf"\b{re.escape(match.group())}\b"
        facts = list(dict.fromkeys(line[:320] for line in description_lines(info)
                                   if re.search(pattern, normalized(line))))[:2]
        if facts:
            return listing_answer("Trang sản phẩm ghi: " + " / ".join(facts))
    return None
