"""Conservative exclusions for reviews that cannot describe an experience."""

import re

from signals import normalized


REASONS = ("different_product", "off_topic", "order_message")
FOOD_TITLE = re.compile(r"\b(?:lạp xưởng|lạp sườn|xúc xích|lap xuong|lap suon|xuc xich)\b")
FOOD_CONTEXT = re.compile(r"\b(?:lạp xưởng|xúc xích|lạp sườn|hương vị|vị ngọt|vị mặn|ăn ngon|"
                          r"hơi ngọt|hơi mặn|ngon|ăn thử|ăn liền|nướng|chiên|hấp)\b")
BEAUTY_TARGET = re.compile(r"\b(?:màu son|son môi|son chính hãng|son lên màu|son lì|chất son)\b")
BEAUTY_EXPERIENCE = re.compile(r"\b(?:cọ tán|màu son|son lên màu|lên môi|đánh son|chất son)\b")
FILM_ANNOUNCEMENT = re.compile(r"^bộ phim\b.*\bkhởi chiếu\b.*\b(?:rạp|toàn quốc|toàn thế giới)\b")
ORDER_MESSAGE = re.compile(r"\b(?:đã nhắc nhở shipper|shipper sẽ giao)\b")
ORDER_INSTRUCTION = re.compile(r"\b(?:bạn lưu ý điện thoại|để ý điện thoại|đợi xí nữa nha)\b")
REVIEW_MARKER = re.compile(r"\b(?:nhận được hàng|nhận hàng rồi|đã nhận hàng|mình nhận được|"
                           r"giao nhanh|giao chậm|đóng gói|không hài lòng|"
                           r"mua lần sau|không mua lại|hài lòng|giao sai|giao trễ|"
                           r"hàng bị|không ngon|rất ngon)\b")


SALES_OFFER = re.compile(
    r"\d[\d ]{0,8}\s*(?:k|đ|d|vnd)\b|\b(?:giá chỉ|gia chi|nhận bán|nhan ban)\b"
)
SELLER_INVITATION = re.compile(
    r"\b(?:liên hệ|lien he|nhắn tin|nhan tin|inbox|ib|lh|gọi|goi)"
    r" (?:cho )?(?:em|mình|minh|tôi|toi)\b"
)


def exclusion_reason(comment, product_title=None):
    text = normalized(comment)
    if SALES_OFFER.search(text) and SELLER_INVITATION.search(text):
        return "off_topic"
    if (FILM_ANNOUNCEMENT.search(text) and not REVIEW_MARKER.search(text)
            and not FOOD_CONTEXT.search(text)):
        return "off_topic"
    if (ORDER_MESSAGE.search(text) and ORDER_INSTRUCTION.search(text)
            and not REVIEW_MARKER.search(text) and not FOOD_CONTEXT.search(text)):
        return "order_message"
    if (product_title and FOOD_TITLE.search(normalized(product_title))
            and BEAUTY_TARGET.search(text) and BEAUTY_EXPERIENCE.search(text)
            and not FOOD_CONTEXT.search(text)):
        # Require two distinct cosmetics phrases, preserving reviews with a passing mention.
        beauty_mentions = set(BEAUTY_TARGET.findall(text)) | set(BEAUTY_EXPERIENCE.findall(text))
        if len(beauty_mentions) >= 2:
            return "different_product"
    return None
