import io
import json
import threading
import unittest
from unittest.mock import patch

from review_chat import INSUFFICIENT, ReviewChat, cited_product_claims, claims_answer, new_corpus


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
        answer = self.chat.answer("Hộp có bọc chống sốc không?", self.corpus, COUNTS)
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

    def test_keeps_retrieved_reviews_when_model_abstains(self):
        with patch.object(self.chat, "_generate", return_value=("", [], [])) as generate:
            answer = self.chat.answer("Hộp có bọc chống sốc không?", self.corpus, COUNTS)
        generate.assert_called_once()
        self.assertEqual(answer["mode"], "extractive")
        self.assertEqual([row["rating_id"] for row in answer["evidence"]], ["101"])
        self.assertIn("AI chưa rút ra được câu trả lời", answer["answer"])
        self.assertIn("[review #101]", answer["answer"])

    def test_taste_counts_all_matching_reviews_with_one_source_per_label(self):
        rows = [
            {"rating_id": str(i), "rating_star": 5, "comment": "Đồ ăn ngon."}
            for i in range(1, 1001)
        ]
        rows.append({"rating_id": "1001", "rating_star": 1, "comment": "Đồ ăn không ngon."})
        corpus = new_corpus("Món ăn", rows)
        counts = {"positive": 1000, "neutral": 0, "negative": 1}
        with patch.object(self.chat, "_generate") as generate:
            answer = self.chat.answer("Hàng này có ngon không?", corpus, counts)
        self.assertEqual(answer["mode"], "statistics")
        self.assertIn("1000 review khen ngon", answer["answer"])
        self.assertIn("1 review chê", answer["answer"])
        self.assertEqual(len(answer["evidence"]), 2)
        generate.assert_not_called()

    def test_taste_description_uses_review_details_instead_of_opinion_counts(self):
        corpus = new_corpus("Lạp xưởng", [
            {"rating_id": "1", "rating_star": 5, "comment": "Có vị ngọt nhẹ, hơi cay và mùi khói."},
            {"rating_id": "2", "rating_star": 5, "comment": "Hơi cay nhưng không quá mặn."},
            {"rating_id": "3", "rating_star": 5, "comment": "Chưa đánh giá mùi vị vì chưa ăn."},
        ])
        answer = self.chat.answer("Hương vị có gì vậy?", corpus, {"positive": 3})
        self.assertEqual(answer["mode"], "statistics")
        self.assertIn("Cay — 2 review", answer["answer"])
        self.assertIn("Ngọt — 1 review", answer["answer"])
        self.assertIn("Mùi khói — 1 review", answer["answer"])
        self.assertNotIn("Mặn", answer["answer"])
        self.assertNotIn("Chua", answer["answer"])
        self.assertEqual([row["rating_id"] for row in answer["evidence"]], ["1"])

    def test_taste_description_acknowledges_when_reviews_only_say_good_or_bad(self):
        corpus = new_corpus("Lạp xưởng", [
            {"rating_id": "1", "rating_star": 5, "comment": "Ăn ngon."},
            {"rating_id": "2", "rating_star": 3, "comment": "Không ngon."},
        ])
        answer = self.chat.answer("Hương vị có gì vậy?", corpus, {"positive": 1, "negative": 1})
        self.assertTrue(answer["answer"].startswith("Chưa tìm thấy mô tả đủ cụ thể"))
        self.assertIn("1 review khen ngon, 1 review chê", answer["answer"])

    def test_taste_question_ignores_mismatched_reviews_and_old_stats_for_sandals(self):
        corpus = new_corpus("Dép bánh mì đi trong nhà", [
            {"rating_id": "1", "rating_star": 5, "comment": "Ăn ngon, có vị ngọt nhẹ."},
        ])
        summary = {"taste": {"counts": {"positive": 1, "negative": 0, "mixed": 0}, "evidence": []}}
        for question in ("Hương vị có gì vậy?", "Có bao nhiêu review khen ngon?"):
            with self.subTest(question=question):
                answer = self.chat.answer(question, corpus, {"positive": 1}, summary)
                self.assertEqual(answer["mode"], "insufficient")
                self.assertIn("Hương vị chỉ áp dụng cho thực phẩm hoặc đồ uống", answer["answer"])
                self.assertEqual(answer["evidence"], [])

    def test_follow_up_uses_previous_topic_and_stars_use_sample_denominator(self):
        summary = {"star_counts": {"1": 3, "5": 7}}
        counts = {"positive": 2, "neutral": 0, "negative": 1}
        answer = self.chat.answer("Còn bao nhiêu người?", self.corpus, counts, summary,
                                  "Đóng gói có chắc không?")
        self.assertEqual(answer["mode"], "statistics")
        self.assertIn("2 review nói đóng gói chắc chắn", answer["answer"])
        stars = self.chat.answer("Có bao nhiêu review 5 sao?", self.corpus, COUNTS, summary)
        self.assertIn("7/10", stars["answer"])
        detail = self.chat.answer("Có bao nhiêu review 5 sao có ảnh?", self.corpus, COUNTS, summary)
        self.assertEqual(detail["mode"], "insufficient")

    def test_existing_snapshot_discards_ads_before_retrieval(self):
        self.corpus["reviews"].append({
            "rating_id": "66805304391", "rating_star": 5,
            "comment": "Capcutpro199k dùng 6 tháng bảo hành cho anh chị, liên hệ em",
        })
        with (patch.object(self.chat, "_dense_scores", return_value={0: .99}) as search,
              patch.object(self.chat, "_generate") as generate):
            answer = self.chat.answer("Sản phẩm bảo hành bao nhiêu tháng?", self.corpus, COUNTS)
        self.assertNotIn("66805304391", [row["rating_id"] for row in search.call_args.args[1]])
        self.assertEqual(answer["mode"], "insufficient")
        self.assertEqual(answer["evidence"], [])
        generate.assert_not_called()

    def test_warranty_reviews_are_reported_as_experiences_only(self):
        self.corpus["reviews"].append({
            "rating_id": "104", "rating_star": 5,
            "comment": "Đóng gói chắc chắn. " * 40 + "Mình đã được shop hỗ trợ bảo hành sau 6 tháng.",
        })
        with patch.object(self.chat, "_generate") as generate:
            answer = self.chat.answer("Sản phẩm bảo hành bao nhiêu tháng?", self.corpus, COUNTS)
        self.assertEqual(answer["mode"], "extractive")
        self.assertIn("Chưa thể xác nhận chính sách bảo hành chính thức", answer["answer"])
        self.assertEqual([row["rating_id"] for row in answer["evidence"]], ["104"])
        self.assertIn("bảo hành sau 6 tháng", answer["evidence"][0]["comment"])
        generate.assert_not_called()

    def test_overview_uses_aggregate_counts(self):
        answer = self.chat.answer("Tóm tắt review", self.corpus, COUNTS)
        self.assertEqual(answer["mode"], "statistics")
        self.assertIn("2 review", answer["answer"])

    def test_answer_only_exposes_cited_reviews(self):
        evidence = self.corpus["reviews"]
        answer, cited = claims_answer(
            {"claims": [{"text": "khen hộp được bọc cẩn thận", "review_ids": ["101", "101"]}]}, evidence,
        )
        self.assertIn("1 review khen hộp được bọc cẩn thận", answer)
        self.assertTrue(answer.endswith("[review #101]"))
        self.assertEqual([row["rating_id"] for row in cited], ["101"])
        with self.assertRaises(ValueError):
            claims_answer({"claims": [{"text": "Chưa tìm được", "review_ids": ["999"]}]}, evidence)
        with self.assertRaises(ValueError):
            claims_answer({"claims": [{"text": "Văn bản [review #999]", "review_ids": ["101"]}]}, evidence)
        with self.assertRaises(ValueError):
            claims_answer({"claims": [{"text": "Có 200 người khen đóng gói", "review_ids": ["101"]}]}, evidence)

    def test_claims_group_matching_reviews_without_copying_their_text(self):
        evidence = self.corpus["reviews"] + [
            {"rating_id": "104", "comment": "Bọc nhiều lớp, hàng nhận được nguyên vẹn."},
        ]
        answer, cited = claims_answer({"claims": [
            {"text": "nhận xét hàng được bọc kỹ", "review_ids": ["101", "104"]},
        ]}, evidence)
        self.assertIn("2 review nhận xét hàng được bọc kỹ", answer)
        self.assertEqual([row["rating_id"] for row in cited], ["101", "104"])
        with self.assertRaisesRegex(ValueError, "copies a review"):
            claims_answer({"claims": [
                {"text": evidence[0]["comment"], "review_ids": ["101"]},
            ]}, evidence)

    def test_stomach_pain_is_counted_separately_from_product_condition(self):
        review = {
            "rating_id": "16234666850", "rating_star": 1,
            "comment": ("Hương vị:nhớt, hôi kinh bán hàng hư cho khách kêu đổi mà k thấy đâu, mua ít thì k sao "
                        "càng mua số lượng nhiều càng thấy dỏm, tệ, làm ăn vậy chắc có phước dữ lắm shoppe giải quyết "
                        "cũng k đâu vô đâu trải nghiệm thực tế sau những recomment tệ nhưng mà không tin á mn :))"),
        }
        corpus = new_corpus("Lạp xưởng", [review, review,
            {"rating_id": "201", "rating_star": 5, "comment": "Mình ăn thử, không bị đau bụng. Không nhớt và không có mùi hôi."},
            {"rating_id": "202", "rating_star": 4, "comment": "Mình hỏi shop về hạn sử dụng."},
            {"rating_id": "204", "rating_star": 4, "comment": "Ăn xong có bị đau bụng?"},
        ])
        question = "Sản phẩm này ăn có bị đau bụng không?"
        answer = self.chat.answer(question, corpus, COUNTS)
        self.assertIn("chưa thấy review kể rõ bị đau bụng", answer["answer"])
        self.assertIn("1 review mô tả sản phẩm bị nhớt, có mùi hôi và bị hư.", answer["answer"])
        self.assertNotIn(review["comment"], answer["answer"])
        self.assertEqual([row["rating_id"] for row in answer["evidence"]], [review["rating_id"]])

        corpus["reviews"].append({"rating_id": "203", "rating_star": 1, "comment": "Mình ăn xong bị đau bụng."})
        answer = self.chat.answer("Có bao nhiêu người?", corpus, COUNTS, previous_question=question)
        self.assertIn("1 review kể bị đau bụng", answer["answer"])
        self.assertIn("chưa đủ để xác định nguyên nhân", answer["answer"])

    def test_question_cannot_retrieve_from_another_snapshot(self):
        other = new_corpus("Bộ pin", [
            {"rating_id": "999", "rating_star": 5, "comment": "Dung lượng pin 2000 mAh."},
        ])
        question = "Dung lượng pin bao nhiêu mAh?"
        self.assertEqual(self.chat.answer(question, other, COUNTS)["evidence"][0]["rating_id"], "999")
        self.assertEqual(self.chat.answer(question, self.corpus, COUNTS)["evidence"], [])

    def test_package_quantity_uses_listing_even_with_no_review_evidence(self):
        corpus = new_corpus("Lạp xưởng", [])
        info = {"title": "Lạp xưởng", "description": "Quy cách: mỗi gói có 10 cây."}
        answer = self.chat.answer("Mua lạp xưởng này được mấy cái?", corpus, COUNTS, product_info=info)
        self.assertEqual(answer["mode"], "product")
        self.assertIn("10 cây", answer["answer"])
        self.assertEqual(answer["evidence"], [])

    def test_weight_alone_does_not_imply_piece_count(self):
        info = {"title": "Lạp xưởng 500 g", "description": "Khối lượng tịnh 500 g.", "stock": 99}
        answer = self.chat.answer("Mua lạp xưởng này được mấy cái?", self.corpus, COUNTS, product_info=info)
        self.assertIn("500 g", answer["answer"])
        self.assertIn("Chưa thấy số lượng", answer["answer"])
        self.assertNotIn("99", answer["answer"])

    def test_variant_quantity_only_narrows_when_the_question_names_a_variant(self):
        info = {"options": ["250 g - 5 cây", "500 g - 10 cây"]}
        answer = self.chat.answer("Mua được mấy cây?", self.corpus, COUNTS, product_info=info)
        self.assertIn("5 cây", answer["answer"])
        self.assertIn("10 cây", answer["answer"])
        answer = self.chat.answer("Mua loại 500g được mấy cây?", self.corpus, COUNTS, product_info=info)
        self.assertIn("10 cây", answer["answer"])
        self.assertNotIn("5 cây", answer["answer"])

    def test_listing_does_not_override_review_statistics(self):
        summary = {"star_counts": {"5": 2}}
        info = {"rating": 4.8, "price_vnd": 50000, "max_price_vnd": 90000}
        answer = self.chat.answer("Có bao nhiêu review 5 sao?", self.corpus, COUNTS, summary, product_info=info)
        self.assertEqual(answer["mode"], "statistics")
        self.assertIn("2/2", answer["answer"])
        answer = self.chat.answer("Giá bao nhiêu?", self.corpus, COUNTS, product_info=info)
        self.assertEqual(answer["mode"], "product")
        self.assertIn("50.000 ₫ đến 90.000 ₫", answer["answer"])

    def test_joint_chat_sends_both_sources_and_displays_their_own_citations(self):
        chat = ReviewChat(None, threading.Lock(), "http://ollama.test", "test-model")
        corpus = new_corpus("Lạp xưởng", [
            {"rating_id": "101", "rating_star": 2, "comment": "Mở gói ra đếm chỉ thấy có 8 cây thôi."},
            {"rating_id": "102", "rating_star": 5, "comment": "Giao hàng nhanh."},
        ])
        info = {"description": "Quy cách mỗi gói gồm 10 cây. Nướng bằng nồi chiên trong 8 phút."}

        def ollama(request, timeout):
            payload = json.loads(request.data)
            context = json.loads(payload["messages"][-1]["content"])
            self.assertIn("10 cây", context["product_passages"][0]["text"])
            self.assertEqual([row["rating_id"] for row in context["reviews"]], ["101"])
            result = {
                "product_claims": [{"text": "Một gói có 10 cây", "product_ids": [context["product_passages"][0]["id"]]}],
                "claims": [{"text": "kể chỉ đếm được 8 cây khi mở gói", "review_ids": ["101"]}],
            }
            return io.StringIO(json.dumps({"message": {"content": json.dumps(result)}}))

        with patch("review_chat.urlopen", side_effect=ollama):
            answer = chat.answer("Shop ghi gói mấy cây, người mua có nhận thiếu không?", corpus, COUNTS,
                                 product_info=info)
        self.assertEqual(answer["mode"], "llm")
        self.assertIn("10 cây", answer["answer"])
        self.assertIn("[Shopee P1]", answer["answer"])
        self.assertIn("1 review kể chỉ đếm được 8 cây", answer["answer"])
        self.assertIn("[review #101]", answer["answer"])
        self.assertEqual([row["id"] for row in answer["product_evidence"]], ["P1"])

    def test_free_form_listing_question_and_contextual_follow_up(self):
        chat = ReviewChat(None, threading.Lock(), "http://ollama.test", "test-model")
        corpus = new_corpus("Lạp xưởng", [])
        info = {"description": "Khi nấu bằng nồi chiên, nướng trong 8 phút ở 180 độ."}
        with patch.object(chat, "_generate", wraps=chat._generate) as generate, patch(
            "review_chat.urlopen", return_value=io.StringIO(json.dumps({"message": {"content": json.dumps({
                "product_claims": [{"text": "Nướng trong 8 phút ở 180 độ", "product_ids": ["P1"]}],
                "claims": [],
            })}})),
        ):
            answer = chat.answer("Thế mất bao lâu?", corpus, COUNTS, previous_question="Dùng nồi chiên để nấu được không?",
                                 product_info=info)
        self.assertEqual(answer["mode"], "llm")
        self.assertIn("8 phút", answer["answer"])
        self.assertEqual(generate.call_args.args[3], "Dùng nồi chiên để nấu được không?")
        self.assertEqual(answer["evidence"], [])

    def test_rejects_product_citations_and_numbers_outside_retrieved_listing(self):
        passages = [{"id": "P1", "text": "Khối lượng 500 g"}]
        with self.assertRaisesRegex(ValueError, "number"):
            cited_product_claims({"product_claims": [{"text": "Gói có 10 cây", "product_ids": ["P1"]}]}, passages)
        with self.assertRaisesRegex(ValueError, "number"):
            cited_product_claims({"product_claims": [{"text": "Gói có 500 cây", "product_ids": ["P1"]}]}, passages)
        with self.assertRaisesRegex(ValueError, "citation"):
            cited_product_claims({"product_claims": [{"text": "Khối lượng 500 g", "product_ids": ["P2"]}]}, passages)


if __name__ == "__main__":
    unittest.main()
