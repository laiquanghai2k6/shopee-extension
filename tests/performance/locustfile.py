"""Luồng ingest -> list reviews (tùy chọn: analyses). Chỉ chạy trên local/staging của bạn."""
import os
import random
import time
import uuid
from itertools import cycle
from urllib.parse import urlparse

import requests
from locust import HttpUser, LoadTestShape, between, constant, events, task

HOST = os.getenv("TARGET_HOST", "http://localhost:8000")
API = "/api/v1"
ALLOWED_HOSTS = os.getenv("ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")
STEP_USERS = int(os.getenv("STEP_USERS", "50"))
STEP_SECONDS = int(os.getenv("STEP_SECONDS", "120"))
MAX_USERS = int(os.getenv("MAX_USERS", "1000"))
MAX_FAIL_RATIO = float(os.getenv("MAX_FAIL_RATIO", "0.05"))
MAX_P95_MS = float(os.getenv("MAX_P95_MS", "2000"))
ANALYSIS_USERS = int(os.getenv("ANALYSIS_USERS", "1"))  # số người phân tích cùng lúc
ANALYSIS_REVIEWS = int(os.getenv("ANALYSIS_REVIEWS", "10"))  # số review mỗi job
ACCOUNTS = int(os.getenv("ACCOUNTS", "5"))  # register giới hạn 5 request/60s theo IP
SHOP_ID, ITEM_ID = "990001", "990002"  # dữ liệu giả, dễ xóa sau khi test

tokens = []
token_cycle = None
ready_at = None  # thời điểm setup xong
job_seconds, job_failed = [], []


def review(rating_id):
    return {"shop_id": SHOP_ID, "item_id": ITEM_ID, "rating_id": str(rating_id),
            "rating_star": random.randint(1, 5), "comment": "Sản phẩm dùng tốt.",
            "author_username": "load_test", "ctime": 1760000000,
            "has_media": False, "like_count": 0, "variation": "Test"}


@events.test_start.add_listener
def setup(environment, **kwargs):
    global token_cycle, ready_at
    ready_at = None
    host = environment.host or HOST
    if urlparse(host).hostname not in ALLOWED_HOSTS:
        raise SystemExit(f"Host {host} không nằm trong ALLOWED_HOSTS")
    tokens.clear()
    for n in range(ACCOUNTS):
        if n and n % 5 == 0:
            print(f"Đã tạo {n}/{ACCOUNTS} tài khoản, chờ 61s...")
            time.sleep(61)
        r = requests.post(f"{host}{API}/auth/register", timeout=10, json={
            "email": f"load-{uuid.uuid4().hex[:10]}@example.com",
            "password": uuid.uuid4().hex})
        if r.status_code != 201:
            raise SystemExit(f"Register lỗi {r.status_code} (429: chờ 60s rồi chạy lại)")
        tokens.append(r.json()["access_token"])
        for first in range(1, ANALYSIS_REVIEWS + 1, 50):  # tối đa 50 review/batch
            ids = range(first, min(first + 50, ANALYSIS_REVIEWS + 1))
            seed = requests.post(f"{host}{API}/reviews/ingest", timeout=30,
                                 headers={"Authorization": f"Bearer {tokens[-1]}"},
                                 json={"reviews": [review(i) for i in ids]})
            if seed.status_code != 200:
                raise SystemExit(f"Ingest mẫu lỗi {seed.status_code}: {seed.text[:200]}")
    token_cycle = cycle(tokens)
    ready_at = time.time()


class ApiUser(HttpUser):
    host = HOST
    wait_time = between(1, 3)

    def on_start(self):
        self.client.headers["Authorization"] = f"Bearer {next(token_cycle)}"

    @task(1)
    def ingest(self):
        self.client.post(f"{API}/reviews/ingest", name="ingest", timeout=10,
                         json={"reviews": [review(random.randint(1, 500))]})

    @task(7)
    def list_reviews(self):
        self.client.get(f"{API}/products/{ITEM_ID}/reviews?limit=10",
                        name="list reviews", timeout=10)


class AnalysisUser(HttpUser):
    """Tạo job phân tích rồi chờ xong. Worker chỉ xử lý 1 job một lúc."""
    host = HOST
    fixed_count = ANALYSIS_USERS
    wait_time = constant(5)

    def on_start(self):
        self.client.headers["Authorization"] = f"Bearer {tokens[0]}"

    @task
    def analyse(self):
        start = time.time()
        r = self.client.post(f"{API}/products/{ITEM_ID}/analyses", name="create analysis",
                             json={"rating_ids": [str(i) for i in range(1, ANALYSIS_REVIEWS + 1)],
                                   "requested_total": ANALYSIS_REVIEWS}, timeout=10)
        if r.status_code != 202:
            return
        job_id = r.json()["id"]
        while time.time() - start < 180:
            time.sleep(2)
            p = self.client.get(f"{API}/analyses/{job_id}", name="poll analysis", timeout=10)
            status = p.json().get("status") if p.status_code == 200 else None
            if status == "done":
                job_seconds.append(time.time() - start)
                return
            if status == "failed":
                break
        job_failed.append(job_id)


@events.test_stop.add_listener
def report_jobs(environment, **kwargs):
    if job_seconds:
        avg = sum(job_seconds) / len(job_seconds)
        p95 = sorted(job_seconds)[int(0.95 * (len(job_seconds) - 1))]
        print(f"ANALYSIS: {len(job_seconds)} job xong, TB {avg:.1f}s, p95 {p95:.1f}s, max {max(job_seconds):.1f}s")
    if job_failed:
        print(f"ANALYSIS: {len(job_failed)} job lỗi hoặc quá 180s")


class StepUntilBreak(LoadTestShape):
    breach_since = None  # lúc bắt đầu vượt ngưỡng

    def tick(self):
        run_time = time.time() - ready_at if ready_at else 0
        users = (int(run_time // STEP_SECONDS) + 1) * STEP_USERS
        total = self.runner.stats.total
        rps = total.current_rps
        fail_ratio = total.current_fail_per_sec / rps if rps else 0
        p95 = total.get_current_response_time_percentile(0.95) or 0
        breached = run_time > 30 and (fail_ratio > MAX_FAIL_RATIO or p95 > MAX_P95_MS)
        if not breached:
            self.breach_since = None
        elif self.breach_since is None:
            self.breach_since = time.time()
            print(f"CẢNH BÁO: users={self.get_current_user_count()} fail={fail_ratio:.1%} p95={p95:.0f}ms")
        if breached and time.time() - self.breach_since >= 30:
            print(f"DỪNG: users={self.get_current_user_count()} rps={rps:.1f} "
                  f"fail={fail_ratio:.1%} p95={p95:.0f}ms")
            return None
        if users > MAX_USERS:
            print("Đạt MAX_USERS, chưa thấy điểm gãy")
            return None
        return users, 5  # thêm 5 user/giây, tránh dồn tải lúc đầu