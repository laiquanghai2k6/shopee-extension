"""Install the released inference files, verifying each file against models.lock.json."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
from uuid import uuid4


SCRIPTS = Path(__file__).resolve().parent
MISSING_DEPENDENCY = 3


def is_valid(path, expected):
    if not path.is_file() or path.stat().st_size != expected["bytes"]:
        return False
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == expected["sha256"]


def install_file(download, models, release, filename, expected):
    local_dir = models / release["directory"]
    target = local_dir / filename
    # A separate destination keeps a local checkpoint intact until its replacement is verified.
    download_dir = local_dir
    if target.exists():
        download_dir = models / ".downloads" / expected["sha256"] / release["directory"]
    candidate = download_dir / filename
    if not is_valid(candidate, expected):
        if candidate != target and candidate.is_file():
            candidate.replace(candidate.with_name(f"{candidate.name}.invalid"))
        print(f"Đang tải {target.relative_to(models)} từ {release['repo']}...", flush=True)
        download(
            repo_id=release["repo"],
            revision=release["revision"],
            filename=filename,
            local_dir=download_dir,
        )
    if not is_valid(candidate, expected):
        raise ValueError(f"{target.relative_to(models)} sai kích thước hoặc SHA-256. "
                         "Kiểm tra file trên Hugging Face có đúng bản phát hành trong models.lock.json.")
    if candidate != target:
        backup = models / ".previous" / uuid4().hex / target.relative_to(models)
        backup.parent.mkdir(parents=True)
        shutil.copy2(target, backup)
        os.replace(candidate, target)
        print(f"Đã lưu bản cũ tại {backup.relative_to(models)}.", flush=True)


def main():
    parser = argparse.ArgumentParser(description="Tải và kiểm tra bộ model inference của dự án.")
    parser.add_argument("--models-dir", type=Path, default=SCRIPTS.parent / "models")
    parser.add_argument("--check-only", action="store_true", help="Chỉ kiểm tra file cục bộ.")
    args = parser.parse_args()
    models = args.models_dir.resolve()
    pending = []
    try:
        releases = json.loads((SCRIPTS / "models.lock.json").read_text(encoding="utf-8"))
        for release in releases:
            for filename, expected in release["files"].items():
                path = models / release["directory"] / filename
                if is_valid(path, expected):
                    print(f"Đã xác minh {path.relative_to(models)}.", flush=True)
                else:
                    pending.append((release, filename, expected))
                    if args.check_only:
                        print(f"Thiếu hoặc sai SHA-256: {path.relative_to(models)}.", file=sys.stderr)

        if pending and args.check_only:
            return 1
        if pending:
            try:
                from huggingface_hub import hf_hub_download
                from huggingface_hub.errors import HfHubHTTPError, LocalEntryNotFoundError
            except ImportError:
                print("Cần cài huggingface_hub để tải các file còn thiếu.", file=sys.stderr)
                return MISSING_DEPENDENCY
            for release, filename, expected in pending:
                try:
                    install_file(hf_hub_download, models, release, filename, expected)
                except LocalEntryNotFoundError:
                    raise ValueError(f"Không lấy được {filename}. Kiểm tra kết nối tới Hugging Face "
                                     "và chạy lại để tiếp tục tải.") from None
                except HfHubHTTPError as error:
                    status = error.response.status_code if error.response is not None else None
                    hint = ("Kiểm tra file, quyền đọc repo và đăng nhập bằng hf auth login hoặc HF_TOKEN."
                            if status in (401, 403, 404) else "Kiểm tra kết nối và chạy lại để tiếp tục tải.")
                    raise ValueError(f"{release['repo']}/{filename}: lỗi Hugging Face ({status}). {hint}") from None
                except Exception as error:
                    if isinstance(error, (ValueError, OSError)):
                        raise
                    raise ValueError(f"Tải {filename} thất bại ({type(error).__name__}). "
                                     "Kiểm tra kết nối và chạy lại để tiếp tục tải.") from None
    except (OSError, ValueError) as error:
        print(f"Lỗi cài model: {error}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("Đã ngắt tải. Chạy lại lệnh để tiếp tục.", file=sys.stderr)
        return 130
    print("Toàn bộ file model inference đã được xác minh.")
    return 0


if __name__ == "__main__":
    # Windows also uses UTF-8 for messages when PowerShell redirects output to a pipe.
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    raise SystemExit(main())
