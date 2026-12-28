#!/usr/bin/env -S uv run --quiet --no-project --python >=3.12 --with pyarrow==22.0.0 python
import hashlib
import io
import json
import os
import sys
import time
import urllib.error
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pyarrow.parquet as parquet

REVISION = "c65f8d6041aea7b3bc767a54d93772c3c6a365f6"
PLACE = f"https://huggingface.co/datasets/metmuseum/openaccess/resolve/{REVISION}/default/train/openaccess-%05d-of-00052.parquet"
LIST = Path(__file__).parent.parent / "test/eval/data/museum.json"
CACHE = Path(os.environ.get("CRUMBS_EVAL_CACHE", Path.home() / ".cache/crumbs-eval")) / "museum"
FILES = range(0, 52, 2)
WANTED = 700
MOST_PER_NAME = 12
MOST_BYTES = 6_000_000
FACTS = ["objectID", "isPublicDomain", "title", "objectName", "medium", "culture", "artistDisplayName", "tags"]
PATIENCE = [2, 10, 30]


def digest(data):
    return hashlib.sha256(data).hexdigest()


class Remote(io.RawIOBase):
    def __init__(self, number):
        self.address = PLACE % number
        self.at = 0
        with urllib.request.urlopen(urllib.request.Request(self.address, method="HEAD")) as reply:
            self.size = int(reply.headers["Content-Length"])

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.at

    def seek(self, offset, whence=0):
        self.at = offset + (0, self.at, self.size)[whence]
        return self.at

    def readinto(self, target):
        wanted = min(len(target), self.size - self.at)
        if wanted <= 0:
            return 0
        request = urllib.request.Request(self.address, headers={"Range": f"bytes={self.at}-{self.at + wanted - 1}"})
        for pause in [*PATIENCE, None]:
            try:
                with urllib.request.urlopen(request, timeout=300) as reply:
                    data = reply.read()
                break
            except (urllib.error.URLError, TimeoutError):
                if pause is None:
                    raise
                time.sleep(pause)
        target[: len(data)] = data
        self.at += len(data)
        return len(data)


def read_group(number, group, columns):
    file = parquet.ParquetFile(io.BufferedReader(Remote(number), 1 << 20))
    return file.read_row_group(file.num_row_groups * 2 // 5 if group is None else group, columns=columns).to_pylist(), (
        file.num_row_groups * 2 // 5 if group is None else group
    )


def tags_of(row):
    tags = json.loads(row["tags"]) if row["tags"] else []
    return [tag["term"] for tag in tags or []]


def usable(number):
    rows, group = read_group(number, None, [*FACTS, "image"])
    found = []
    for at, row in enumerate(rows):
        picture = (row["image"] or {}).get("bytes")
        if not (picture and picture[:2] == b"\xff\xd8" and len(picture) <= MOST_BYTES):
            continue
        tags = tags_of(row)
        if not (row["isPublicDomain"] and row["title"] and row["objectName"] and tags):
            continue
        sha256 = digest(picture)
        (CACHE / f"{row['objectID']}.jpg").write_bytes(picture)
        found.append({
            "id": row["objectID"], "title": row["title"], "name": row["objectName"], "medium": row["medium"] or "",
            "culture": row["culture"] or "", "artist": row["artistDisplayName"] or "", "tags": tags,
            "at": [number, group, at], "sha256": sha256,
        })
    print(f"file {number}: {len(found)} of {len(rows)} usable", flush=True)
    return found


def choose():
    with ThreadPoolExecutor(3) as pool:
        found = [item for items in pool.map(usable, FILES) for item in items]
    per_name = Counter()
    varied = []
    for item in sorted(found, key=lambda item: digest(str(item["id"]).encode())):
        per_name[item["name"]] += 1
        if per_name[item["name"]] <= MOST_PER_NAME:
            varied.append(item)
    kept = sorted(varied[:WANTED], key=lambda item: item["id"])
    if len(kept) < WANTED // 2:
        raise SystemExit(f"Only {len(kept)} pictures were found, so the list was left alone.")
    names = {f"{item['id']}.jpg" for item in kept}
    for file in CACHE.glob("*.jpg"):
        if file.name not in names:
            file.unlink()
    LIST.parent.mkdir(parents=True, exist_ok=True)
    LIST.write_text("[\n" + ",\n".join(json.dumps(item, ensure_ascii=False, separators=(",", ":")) for item in kept) + "\n]\n")
    print(f"{len(found)} usable, {len(varied)} varied, {len(kept)} kept")


def fetch():
    missing = {}
    for item in json.loads(LIST.read_text()):
        file = CACHE / f"{item['id']}.jpg"
        if not (file.exists() and digest(file.read_bytes()) == item["sha256"]):
            missing.setdefault(tuple(item["at"][:2]), []).append(item)
    for (number, group), items in missing.items():
        rows, _ = read_group(number, group, ["image"])
        for item in items:
            picture = rows[item["at"][2]]["image"]["bytes"]
            if digest(picture) != item["sha256"]:
                raise SystemExit(f"Picture {item['id']} is not the one that was chosen.")
            (CACHE / f"{item['id']}.jpg").write_bytes(picture)
    print("All museum pictures are here.")


CACHE.mkdir(parents=True, exist_ok=True)
choose() if sys.argv[1:] == ["choose"] else fetch()
