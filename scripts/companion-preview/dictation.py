"""Single private preview microphone. Read bounded PCM from stdin, never a path."""
import base64
import json
from pathlib import Path
import sys

import numpy as np


def separate_clauses(samples):
    """Emphasize existing interior pauses for punctuation, without removing speech."""
    # Ten-millisecond frames. Do not extend the tail or hold the microphone
    # open longer. Bound the extra input to one second and the utterance to 30s.
    step = 160
    frames = samples[:samples.size // step * step].reshape(-1, step)
    quiet = (frames ** 2).mean(axis=1) < 0.009 ** 2
    edges = np.flatnonzero(np.diff(quiet, prepend=False, append=False))
    budget = min(16000, 480000 - samples.size)
    parts = []
    offset = 0
    for begin, end in edges.reshape(-1, 2):
        if budget <= 0:
            break
        if begin == 0 or end == quiet.size or not 20 <= end - begin < 44:
            continue
        size = min(budget, 16 * step, (48 - end + begin) * step)
        middle = (begin + end) * step // 2
        parts.extend((samples[offset:middle], np.zeros(size, dtype=samples.dtype)))
        offset = middle
        budget -= size
    return np.concatenate([*parts, samples[offset:]]) if parts else samples


def recognize(line):
    audio, hotwords = json.loads(line)
    samples = np.frombuffer(base64.b64decode(audio, validate=True), dtype="<i2")
    if not 320 <= samples.size <= 480000:
        raise ValueError("bad sample count")
    pcm = samples.astype(np.float32) / 32768
    result = model.generate(separate_clauses(pcm), hotwords=hotwords)
    return result.text.strip()


if __name__ == "__main__":
    from mlx_audio.stt.utils import load_model

    directory = Path(sys.argv[1])
    if not directory.is_absolute() or not (directory / "model.safetensors").is_file():
        sys.exit(1)
    model = load_model(str(directory))
    model.generate(np.zeros(16000, dtype=np.float32))
    print("ready", flush=True)
    while request := sys.stdin.buffer.readline(1_300_000):
        if not request.endswith(b"\n"):
            break
        print(json.dumps(recognize(request), ensure_ascii=True), flush=True)
        del request
