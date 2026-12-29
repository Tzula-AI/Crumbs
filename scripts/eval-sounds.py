#!/usr/bin/env -S uv run --quiet --no-project --python >=3.12 --with pyarrow==22.0.0 python
import csv
import hashlib
import io
import json
import os
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pyarrow.parquet as parquet

HOST = "https://huggingface.co/datasets"
EFFECTS = f"{HOST}/Fhrozen/FSD50k/resolve/ccf1acaff12f3f4a4c10052dddafbb6d22152c9b"
SONGS = f"{HOST}/Lucasgitguy-co/FMA-CC0-Text-to-Music/resolve/c0db247d55ca7fe6c07dfbd7890c95569210aefc"
VOICES = f"{HOST}/fixie-ai/common_voice_17_0/resolve/34f78a43893414e7b6e271ba94c1d5e05f18b239"
LIST = Path(__file__).parent.parent / "test/eval/data/sounds.json"
CACHE = Path(os.environ.get("CRUMBS_EVAL_CACHE", Path.home() / ".cache/crumbs-eval")) / "sounds"
LABELS = """Rain Thunder Waves_and_surf Wind Stream Crackle Chirp_and_tweet Bark Meow Frog Cricket Piano Acoustic_guitar Electric_guitar
Bass_guitar Drum_kit Harp Bowed_string_instrument Trumpet Accordion Organ Glockenspiel Gong Harmonica Church_bell Bicycle_bell Ringtone Siren
Car_passing_by Motorcycle Train Aircraft Applause Crowd Cheering Laughter Crying_and_sobbing Cough Sneeze Walk_and_footsteps Slam Knock Typing
Keys_jangling Coin_(dropping) Shatter Water_tap_and_faucet Toilet_flush Frying_(food) Microwave_oven Tick-tock Camera Scissors Zipper_(clothing)
Drill Hammer Sawing Fireworks Gunshot_and_gunfire Explosion Whispering Singing Screaming Child_speech_and_kid_speaking
Male_speech_and_man_speaking Female_speech_and_woman_speaking""".split()
PER_LABEL = 8
GENRES = ["Classical", "Rock", "Electronic", "Hip-Hop", "Folk", "Chiptune", "Noise", "Ambient", "Spoken Word", "Jazz", "Country", "Metal", "Old-Time / Historic"]
PER_GENRE = 8
PER_ALBUM = 2
LONGEST_SONG = 420
VOICE_FILES = {"en": 60, "de": 10, "fr": 10, "es": 10, "pt": 10}
SHORTEST_SENTENCE = 6


def fetch(address):
    with urllib.request.urlopen(address, timeout=300) as reply:
        return reply.read()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def order(key):
    return digest(str(key).encode())


def effects():
    facts = json.loads(fetch(f"{EFFECTS}/metadata/eval_clips_info_FSD50K.json"))
    labels = {row["fname"]: row["labels"].split(",") for row in csv.DictReader(io.StringIO(fetch(f"{EFFECTS}/labels/eval.csv").decode()))}
    free = sorted((name for name in labels if "publicdomain/zero" in facts[name]["license"]), key=order)
    chosen = dict.fromkeys(name for label in LABELS for name in [one for one in free if label in labels[one]][:PER_LABEL])
    return [{"id": f"effect-{name}", "file": f"{name}.wav", "address": f"{EFFECTS}/clips/eval/{name}.wav", "labels": labels[name]} for name in chosen]


def songs():
    known = [json.loads(line) for line in fetch(f"{SONGS}/metadata.jsonl").decode().splitlines()]
    known = sorted((song for song in known if 20 <= song["duration_s"] <= LONGEST_SONG), key=lambda song: order(song["fma_track_id"]))
    chosen, albums = {}, {}
    for genre in GENRES:
        found = 0
        for song in known:
            if found == PER_GENRE:
                break
            if genre not in song["genres"]:
                continue
            if song["file_name"] not in chosen:
                if albums.get(song["album"], 0) == PER_ALBUM:
                    continue
                albums[song["album"]] = albums.get(song["album"], 0) + 1
                chosen[song["file_name"]] = song
            found += 1
    return [
        {"id": f"song-{song['fma_track_id']}", "file": f"{song['fma_track_id']}.mp3", "address": f"{SONGS}/{name}", "labels": song["genres"], "instrumental": song["instrumental"]}
        for name, song in chosen.items()
    ]


def voices():
    for language, wanted in VOICE_FILES.items():
        listing = json.loads(fetch(f"https://huggingface.co/api/datasets/fixie-ai/common_voice_17_0/tree/34f78a43893414e7b6e271ba94c1d5e05f18b239/{language}"))
        first = min(entry["path"] for entry in listing if entry["path"].startswith(f"{language}/test-"))
        rows = parquet.read_table(io.BytesIO(fetch(f"{VOICES}/{first}")), columns=["audio", "sentence"]).to_pylist()
        rows = [row for row in rows if len(row["sentence"].split()) >= SHORTEST_SENTENCE]
        rows.sort(key=lambda row: order(row["sentence"]))
        for row in rows[:wanted]:
            data = row["audio"]["bytes"]
            name = f"{language}-{digest(data)[:12]}"
            (CACHE / f"{name}.mp3").write_bytes(data)
            yield {"id": f"voice-{name}", "file": f"{name}.mp3", "address": f"{VOICES}/{first}", "labels": ["Speech"], "language": language, "sentence": row["sentence"], "sha256": digest(data)}


def place(entry):
    target = CACHE / entry["file"]
    data = target.read_bytes() if target.exists() else None
    if data is None or entry.get("sha256") not in (None, digest(data)):
        data = fetch(entry["address"])
        target.write_bytes(data)
    if entry.setdefault("sha256", digest(data)) != digest(data):
        raise SystemExit(f"{entry['id']} is not the expected file")
    return entry


def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    if LIST.exists():
        entries = json.loads(LIST.read_text())
        if any(not (CACHE / entry["file"]).exists() for entry in entries if entry["id"].startswith("voice-")):
            list(voices())
    else:
        entries = [{**entry, "licence": "CC0-1.0"} for entry in [*effects(), *songs(), *voices()]]
    with ThreadPoolExecutor(8) as pool:
        entries = list(pool.map(place, entries))
    if not LIST.exists():
        LIST.write_text("[\n" + ",\n".join(json.dumps(entry, ensure_ascii=False, separators=(",", ":")) for entry in entries) + "\n]\n")
    print(f"{len(entries)} sounds are in {CACHE}")


main()
