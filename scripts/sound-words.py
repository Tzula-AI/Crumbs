#!/usr/bin/env -S uv run --quiet --no-project --python 3.12 --with onnxruntime==1.32.0 --with tokenizers==0.22.2 --with numpy==2.5.5 python
import base64
import hashlib
import json
import os
import subprocess
import urllib.request
from pathlib import Path
from shutil import copyfile

import numpy as np
import onnxruntime
from tokenizers import Tokenizer

CLAP = "https://huggingface.co/Xenova/clap-htsat-unfused/resolve/c28f2883575e590e04d3146ff0713c2448d691ba"
ROOT = Path(__file__).parent.parent
WORDS = ROOT / "src/main/local/page/sound-words.json"
SOUNDS = ROOT / "test/eval/data/sounds.json"
CACHE = Path(os.environ.get("CRUMBS_EVAL_CACHE", Path.home() / ".cache/crumbs-eval"))
WORK = CACHE / "sound-words"
THREADS = 8
RATE, WINDOW, HOP, SECONDS = 48000, 1024, 480, 10
KEPT = 256


def unit(rows):
    return rows / np.linalg.norm(rows, axis=-1, keepdims=True)


def small(row):
    return base64.b64encode(np.round(row / np.abs(row).max() * 127).astype(np.int8).tobytes()).decode()


def session(path):
    options = onnxruntime.SessionOptions()
    options.log_severity_level = 3
    options.intra_op_num_threads = THREADS
    return onnxruntime.InferenceSession(str(path), options, providers=["CPUExecutionProvider"])


def fetched(name, address):
    file = WORK / name
    if not file.exists():
        urllib.request.urlretrieve(address, file)
    return file


def tokenizer_from(path):
    tokenizer = Tokenizer.from_file(str(path))
    tokenizer.no_padding()
    return tokenizer


def heard_as():
    model = session(fetched("clap-text.onnx", f"{CLAP}/onnx/text_model_quantized.onnx"))
    tokenizer = tokenizer_from(fetched("clap-tokenizer.json", f"{CLAP}/tokenizer.json"))
    return lambda text: unit(model.run(None, {"input_ids": np.array([tokenizer.encode(text).ids])})[0][0])


def meant_as():
    for name, own in [("meaning.onnx", "meaning.onnx"), ("meaning.onnx_data", "model_quantized.onnx_data")]:
        copyfile(CACHE / "models" / name, WORK / own)
    model = session(WORK / "meaning.onnx")
    tokenizer = tokenizer_from(CACHE / "models/meaning-tokenizer.json")

    def run(text):
        ids = np.array([tokenizer.encode(text).ids])
        return model.run(["sentence_embedding"], {"input_ids": ids, "attention_mask": np.ones_like(ids), "token_type_ids": np.zeros_like(ids)})[0][0][:KEPT]

    return run


def mel_weights():
    to_mel = lambda hertz: np.where(hertz >= 1000, 15 + np.log(np.maximum(hertz, 1) / 1000) * 27 / np.log(6.4), hertz * 3 / 200)
    to_hertz = lambda mel: np.where(mel >= 15, 1000 * np.exp(np.log(6.4) / 27 * (mel - 15)), 200 * mel / 3)
    points = to_hertz(np.linspace(to_mel(np.array(50.0)), to_mel(np.array(14000.0)), 66))
    slopes = points[None, :] - np.linspace(0, RATE / 2, WINDOW // 2 + 1)[:, None]
    steps = np.diff(points)
    return np.maximum(0, np.minimum(-slopes[:, :-2] / steps[:-1], slopes[:, 2:] / steps[1:])) * (2 / (points[2:] - points[:-2]))


def middle_sound():
    model = session(fetched("clap-audio.onnx", f"{CLAP}/onnx/audio_model_quantized.onnx"))
    weights = mel_weights()
    hann = 0.5 - 0.5 * np.cos(2 * np.pi * np.arange(WINDOW) / WINDOW)
    heard = []
    for sound in json.loads(SOUNDS.read_text()):
        if hashlib.sha256(sound["id"].encode()).digest()[0] % 2:
            continue
        command = ["ffmpeg", "-v", "error", "-i", str(CACHE / "sounds" / sound["file"]), "-t", str(SECONDS), "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"]
        samples = np.frombuffer(subprocess.run(command, capture_output=True, check=True).stdout, np.float32)
        size = RATE * SECONDS
        samples = np.tile(samples, max(1, size // len(samples)))[:size]
        samples = np.pad(np.pad(samples, (0, size - len(samples))), WINDOW // 2, mode="reflect")
        frames = np.lib.stride_tricks.sliding_window_view(samples, WINDOW)[::HOP] * hann
        loudness = 10 * np.log10(np.maximum(1e-10, np.abs(np.fft.rfft(frames)) ** 2 @ weights))
        heard.append(unit(model.run(None, {"input_features": loudness[None, None].astype(np.float32)})[0][0]))
    return np.mean(heard, axis=0)


def main():
    os.nice(19)
    WORK.mkdir(parents=True, exist_ok=True)
    words = json.loads(WORDS.read_text())["words"]
    hear, mean = heard_as(), meant_as()
    heard = [unit(np.mean([hear(text) for text in word["said"]], axis=0)) for word in words]
    middle = np.mean(heard, axis=0)
    for word, row in zip(words, heard):
        word["heard"] = small(row - middle)
        word["meant"] = [small(mean(text)) for text in word["said"]] if word["group"] != "mood" else []
    middle = [round(float(value), 5) for value in middle_sound()]
    WORDS.write_text(json.dumps({"middle": middle, "words": words}, separators=(",", ":")) + "\n")
    print(f"{len(words)} words, {WORDS.stat().st_size} bytes")


main()
