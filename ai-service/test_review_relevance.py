import unittest

from review_relevance import exclusion_reason


class ReviewRelevanceTest(unittest.TestCase):
    def test_reported_examples(self):
        cases = [
            ("Capcutpro199k dùng 6 tháng bảo hành cho anh chị, liên hệ em", "off_topic"),
            ("CapCut Pro gia chi 199k, ib minh", "off_topic"),
            ("Shop giao hàng nhanh, vỏ đẹp, màu son xinh xỉu. Mua đợt sale giá tốt "
             "lại còn được tặng 3 gói dầu gội và 1 cọ tán. Son chính hãng.",
             "different_product"),
            ("Bộ phim lần đầu tiên đưa thiên sử thi kinh điển của Homer lên màn ảnh IMAX®, "
             "và sẽ khởi chiếu tại các rạp trên toàn thế giới vào ngày 17 tháng 7 năm 2026.",
             "off_topic"),
            ("Tép đã nhắc nhở shipper tranh thủ giao sớm hàng cho bạn. "
             "Shipper sẽ giao đơn hàng sớm nhất có thể đó, bạn lưu ý điện thoại và đợi xí nữa nha",
             "order_message"),
        ]
        for comment, expected in cases:
            with self.subTest(reason=expected):
                self.assertEqual(exclusion_reason(comment, "Lạp xưởng ăn liền 700g"), expected)

    def test_keeps_real_experiences(self):
        cases = [
            "Mình mua 199k, shop bảo hành 6 tháng. Lúc bị lỗi mình liên hệ shop.",
            "Hơi ngọt",
            "Giao nhanh, hộp còn nguyên",
            "Đóng gói kỹ",
            "Son lên màu đẹp",  # Ambiguous with only one cosmetics phrase.
            "Lạp xưởng ngon, mua chung màu son với cọ tán cho em.",
            "Đã nhận hàng. Shipper sẽ giao phần còn lại, bạn lưu ý điện thoại.",
        ]
        for comment in cases:
            with self.subTest(comment=comment):
                self.assertIsNone(exclusion_reason(comment, "Lạp xưởng ăn liền"))

    def test_mismatch_uses_product_context(self):
        comment = "Màu son đẹp, lên môi mịn"
        self.assertEqual(exclusion_reason(comment, "Lap xuong an lien"), "different_product")
        self.assertIsNone(exclusion_reason(comment, "Son kem lì"))
        self.assertIsNone(exclusion_reason(comment))


if __name__ == "__main__":
    unittest.main()
