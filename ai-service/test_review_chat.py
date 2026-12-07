import threading
import unittest

from review_chat import INSUFFICIENT, ReviewChat, claims_answer, new_corpus


COUNTS = {"positive": 1, "neutral": 0, "negative": 1}


class ReviewChatTest(unittest.TestCase):
    def setUp(self):
        self.chat = ReviewChat(None, threading.Lock())
        self.corpus = new_corpus("Hộp thủy tinh", [
            {"rating_id": "101", "rating_star": 5, "comment": "Đóng gói chắc chắn, có bọc chống sốc."},
            {"rating_id": "102", "rating_star": 2, "comment": "Giao hàng chậm hơn dự kiến."},
            {"rating_id": "103", "rating_star": 5, "comment": "Đóng gói chắc chắn, có bọc chống sốc."},
        ])

    def test_lexical_fallback_keeps_only_distinct_matching_reviews(self):
        answer = self.chat.answer("Dong goi co chac khong?", self.corpus, COUNTS)
        self.assertEqual(answer["mode"], "extractive")
        self.assertEqual([row["rating_id"] for row in answer["evidence"]], ["101"])
        self.assertIn("[review #101]", answer["answer"])

    def test_empty_or_unrelated_evidence_abstains(self):
        for corpus in (self.corpus, new_corpus(None, [])):
            answer = self.chat.answer("Dung lượng pin bao nhiêu mAh?", corpus, COUNTS)
            self.assertEqual(answer["mode"], "insufficient")
            self.assertEqual(answer["answer"], INSUFFICIENT)
            self.assertEqual(answer["evidence"], [])
        result = self.chat.answer("Có chống nước không?", self.corpus, COUNTS)
        self.assertEqual(result["mode"], "insufficient")

    def test_overview_uses_aggregate_counts(self):
        answer = self.chat.answer("Tóm tắt review", self.corpus, COUNTS)
        self.assertEqual(answer["mode"], "statistics")
        self.assertIn("2 review", answer["answer"])

    def test_answer_only_exposes_cited_reviews(self):
        evidence = self.corpus["reviews"]
        answer, cited = claims_answer(
            {"claims": [{"text": "Một người khen đóng gói", "review_ids": ["101"]}]}, evidence,
        )
        self.assertTrue(answer.endswith("[review #101]"))
        self.assertEqual([row["rating_id"] for row in cited], ["101"])
        with self.assertRaises(ValueError):
            claims_answer({"claims": [{"text": "Chưa tìm được", "review_ids": ["999"]}]}, evidence)
        with self.assertRaises(ValueError):
            claims_answer({"claims": [{"text": "Văn bản [review #999]", "review_ids": ["101"]}]}, evidence)

    def test_question_cannot_retrieve_from_another_snapshot(self):
        other = new_corpus("Bộ pin", [
            {"rating_id": "999", "rating_star": 5, "comment": "Dung lượng pin 2000 mAh."},
        ])
        question = "Dung lượng pin bao nhiêu mAh?"
        self.assertEqual(self.chat.answer(question, other, COUNTS)["evidence"][0]["rating_id"], "999")
        self.assertEqual(self.chat.answer(question, self.corpus, COUNTS)["evidence"], [])


if __name__ == "__main__":
    unittest.main()
