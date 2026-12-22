#!/usr/bin/env python3
"""Lưu trữ nhật ký chẩn đoán NEU Agent (JSONL theo ngày) ra tệp nén, để chép ra khỏi máy 220.

  archive-diag.py [--src /var/lib/neu-agent/diag] [--dest /var/lib/neu-agent/diag-archive] [--min-age-days 2] [--dry-run]

- Chỉ ĐỌC thư mục nguồn; KHÔNG BAO GIỜ xoá hay sửa tệp nguồn. Ghi tệp nén mới vào --dest (0600, thư mục 0700).
- Mỗi ngày một tệp YYYY-MM-DD.jsonl.gz kèm YYYY-MM-DD.jsonl.gz.sha256 ("<sha256 nội dung gốc>  <số dòng>  <số byte gốc>").
- Chỉ lưu các ngày đã trọn vẹn (cũ hơn --min-age-days ngày, tính theo UTC như bộ thu). Chạy lại thoải mái:
  ngày đã lưu mà nguồn không đổi thì bỏ qua; nguồn đổi (lưu quá sớm) thì lưu lại bản mới.
- Ghi ra tệp tạm, fsync, kiểm lại bằng cách đọc ngược tệp nén và so mã băm rồi mới đổi tên. Thất bại thì thoát mã 1, không để lại tệp dở.
- Chỉ in số lượng và tên tệp ngày, không in nội dung. Dữ liệu chỉ chứa mã giả danh (không email, IP), nhưng vẫn là dữ liệu người dùng:
  chép ra ngoài qua kênh mã hoá (rsync/SSH) hoặc mã hoá bằng khoá công khai (age) như backup.py.

Cài lịch (tay, một lần, sau khi thầy duyệt):
  sudo install -d -m 0755 /usr/local/lib/neu-agent-backup && sudo install -m 0755 archive-diag.py /usr/local/lib/neu-agent-backup/
  sudo install -d -m 0700 -o neu-diag -g neu-diag /var/lib/neu-agent/diag-archive
  sudo install -m 0644 neu-agent-diag-archive.service neu-agent-diag-archive.timer /etc/systemd/system/
  sudo systemctl daemon-reload && sudo systemctl enable --now neu-agent-diag-archive.timer
Thử khô: sudo -u neu-diag python3 /usr/local/lib/neu-agent-backup/archive-diag.py --dry-run
"""
import argparse
import datetime
import gzip
import hashlib
import os
import re
import sys
import tempfile

DAY_FILE_RE = re.compile(r"^(\d{4}-\d{2}-\d{2})\.jsonl$")
CHUNK = 1 << 20


def digest_plain(path):
    """sha256, số dòng, số byte của tệp nguồn (đọc một lượt)."""
    h = hashlib.sha256()
    lines = size = 0
    with open(path, "rb") as f:
        while True:
            b = f.read(CHUNK)
            if not b:
                break
            h.update(b)
            size += len(b)
            lines += b.count(b"\n")
    return h.hexdigest(), lines, size


def digest_gz(path):
    h = hashlib.sha256()
    with gzip.open(path, "rb") as f:
        while True:
            b = f.read(CHUNK)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def read_sidecar(path):
    try:
        parts = open(path, encoding="utf-8").read().split()
        return parts[0], int(parts[1]), int(parts[2])
    except (OSError, ValueError, IndexError):
        return None


def archive_one(src_file, dest_dir):
    """Lưu một ngày. Trả về 'saved' hoặc 'skipped'. Ném OSError/ValueError khi lỗi."""
    name = os.path.basename(src_file)
    gz_path = os.path.join(dest_dir, name + ".gz")
    side_path = gz_path + ".sha256"
    sha, lines, size = digest_plain(src_file)
    if os.path.exists(gz_path) and read_sidecar(side_path) == (sha, lines, size):
        return "skipped"
    fd, tmp = tempfile.mkstemp(prefix=".tmp-" + name, dir=dest_dir)
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "wb") as raw:
            with gzip.GzipFile(filename="", mode="wb", fileobj=raw, compresslevel=6, mtime=0) as gz, open(src_file, "rb") as f:
                while True:
                    b = f.read(CHUNK)
                    if not b:
                        break
                    gz.write(b)
            raw.flush()
            os.fsync(raw.fileno())
        if digest_gz(tmp) != sha:
            raise ValueError("kiểm lại tệp nén không khớp: " + name)
        # nguồn không được đổi trong lúc nén (ngày chưa trọn vẹn)
        if digest_plain(src_file)[0] != sha:
            raise ValueError("nguồn đổi trong lúc lưu (ngày chưa trọn vẹn?): " + name)
        os.replace(tmp, gz_path)
        tmp = None
    finally:
        if tmp and os.path.exists(tmp):
            os.unlink(tmp)
    stmp = side_path + ".tmp"
    with open(stmp, "w", encoding="utf-8") as f:
        f.write("%s  %d  %d\n" % (sha, lines, size))
    os.chmod(stmp, 0o600)
    os.replace(stmp, side_path)
    return "saved"


def run(src, dest, min_age_days=2, dry_run=False, today=None):
    today = today or datetime.datetime.now(datetime.timezone.utc).date()
    cutoff = today - datetime.timedelta(days=min_age_days)
    days = []
    for name in sorted(os.listdir(src)):
        m = DAY_FILE_RE.match(name)
        if not m:
            continue
        try:
            d = datetime.date.fromisoformat(m.group(1))
        except ValueError:
            continue
        if d <= cutoff and os.path.isfile(os.path.join(src, name)):
            days.append(name)
    result = {"found": len(days), "saved": [], "skipped": [], "failed": []}
    if not dry_run:
        os.makedirs(dest, mode=0o700, exist_ok=True)
        os.chmod(dest, 0o700)
    for name in days:
        if dry_run:
            sha, lines, size = digest_plain(os.path.join(src, name))
            gz_path = os.path.join(dest, name + ".gz")
            same = os.path.exists(gz_path) and read_sidecar(gz_path + ".sha256") == (sha, lines, size)
            result["skipped" if same else "saved"].append(name)
            continue
        try:
            result[archive_one(os.path.join(src, name), dest)].append(name)
        except (OSError, ValueError) as e:
            result["failed"].append("%s (%s)" % (name, e.__class__.__name__))
    return result


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--src", default=os.environ.get("NEU_DIAG_DIR", "/var/lib/neu-agent/diag"))
    ap.add_argument("--dest", default=os.environ.get("NEU_DIAG_ARCHIVE", "/var/lib/neu-agent/diag-archive"))
    ap.add_argument("--min-age-days", type=int, default=2)
    ap.add_argument("--dry-run", action="store_true", help="chỉ đọc nguồn và báo sẽ lưu gì; không ghi gì")
    a = ap.parse_args(argv)
    if a.min_age_days < 1:
        print("--min-age-days phải >= 1 (không lưu ngày đang ghi).", file=sys.stderr)
        return 2
    if not os.path.isdir(a.src):
        print("Không thấy thư mục nguồn: " + a.src, file=sys.stderr)
        return 2
    r = run(a.src, a.dest, a.min_age_days, a.dry_run)
    print("%s: %d ngày hợp lệ; %s %d; bỏ qua (đã có, không đổi) %d; lỗi %d" % (
        "DRY-RUN" if a.dry_run else "Xong", r["found"], "sẽ lưu" if a.dry_run else "đã lưu", len(r["saved"]), len(r["skipped"]), len(r["failed"])))
    for n in r["failed"]:
        print("LỖI: " + n, file=sys.stderr)
    return 1 if r["failed"] else 0


if __name__ == "__main__":
    sys.exit(main())
