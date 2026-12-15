"""On-device H01 conversation. No TCP listener, tools, disk history or remote fallback."""
import json
import os
import platform
import re
import select
import socket
import socketserver
import stat
from functools import lru_cache
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TOKENIZERS_PARALLELISM"] = "false"

from mlx_lm import load, stream_generate
from mlx_lm.models.cache import make_prompt_cache, KVCache
import mlx.core as mx

SOCKET = Path(os.environ["HAQI_COMPANION_SOCKET"]).resolve()
MODEL = Path(os.environ["HAQI_COMPANION_MODEL"]).resolve()
HOST = "Mac（macOS）" if platform.system() == "Darwin" else platform.system()
SYSTEM = f"""你的名字叫小哈，是 HAQI 的语音伙伴。像当面交谈一样，用口语接着聊。只回答对方刚问的内容，不复述问题，不讲背景，不主动追问或加结尾，不用 Markdown。
以下是真实的运行资料。只在有关时使用：
- 思考和生成答案的位置始终是同一台{HOST}电脑。本机模式用 Qwen3-8B，推理框架 MLX。不要自称是 Gemini。
- 用户可以用任何一部联网手机或电脑与我对话。网页负责收音、显示和播放。说话时，用户设备的麦克风录音，网页把录音发给{HOST}电脑。这台{HOST}先把声音转成文字，再由模型生成回答，连续对话时由这台电脑合成语音给网页播放，单句模式用用户设备朗读。不能说全程在用户设备上处理。切换设备只会换遥控器，模型仍在原来的{HOST}上。新设备要重新登录，没有之前的聊天记录。远程设备必须联网才能连接这台电脑，不能说手机可以离线对话。
- 我只能接收对方输入的文字和语音转写。我不知道用户用的是手机还是电脑。不能读屏、看摄像头、访问文件或控制设备。开麦和开关朗读都要用户亲自点，我不能替他开关。
- 工作要交给 HAQI 的工具层处理。你不能亲自执行或宣称做过任何操作，也不能猜工作数据。不能审批、发消息或操控真实硬件。"""


def as_text(value, limit):
    if not isinstance(value, str) or not 1 <= len(value) <= limit:
        raise ValueError("bad text")
    return value.replace("<|", "＜|").replace("|>", "|＞")


def instructions(data):
    # Only the authenticated Hub assembles these two fields. They are not HTTP input.
    directory = data.get("directory")
    if not directory:
        return SYSTEM
    directory = as_text(directory, 600)
    menu = data.get("menu")
    if menu:
        return """你是语音助手的意图分类器。只从下列一组能力中选一项，无权执行。
只输出一个 JSON 对象，格式为 {"action":"动作名"}。只写 action 这一个字段，不写 target、value、名称、时间、参数或解释。
只有明确指令才选变更。如何操作或能否操作选 explain，否定和不明确的要求选 clarify。
只允许本组动作：""" + as_text(menu, 900)
    return SYSTEM + """
HAQI 与 Mate 的能力索引：""" + directory + """
当用户想查询实际工作、委派或操作时，只输出 {"select":"目录中的英文名"}，由系统按需查出该类工具。询问我会做什么用 {"select":"index"}。
日常对话、解释概念、询问我的运行环境、听不见声音、提建议、创作或纯文本改写时直接自然回答，不输出 JSON，不调用工具。绝不能假称查询过或操作成功。"""


def prompt_for(data):
    audio = {
        "muted": "当前朗读已关，用户可以亲自点喇叭听一次，或打开朗读回答。",
        "voice": "对方用语音问，打开了朗读回答，设备会尝试读出回复。",
        "text": "对方用打字提问，回复显示在屏幕上，可以点喇叭朗读。",
    }[data.get("audio", "text")]
    style = ""
    if not data.get("menu"):
        # A voice turn is short by default. Do not cut a sentence in half or
        # shorten a structured intent or a response that needs more detail.
        if re.search(r"展开|详细|仔细|多说|多讲|具体说|分步|一步步|举例|分别|写|讲个|列出|原因和|为什么.*怎么", data["question"]):
            style = "\n按要求给细节或作品。解释时用两三个短句，只说确定的信息。"
        else:
            style = "\n直接回答时只说一个短句，尽量不超过二十字。问哪一点就只答那一点，问两件事要答全。"
        if re.search(r"(?:你|小哈|本机|底层).{0,12}(?:什么|哪个|哪款|啥).{0,4}模型|你的模型(?:是|叫)", data["question"]):
            style += "\n问当前对话使用的模型时，用运行资料里的准确型号 Qwen3-8B 回答。小哈是助手名字，不是型号。"
        if re.search(r"听到|听见|收音|麦克风|录音|声音|朗读|转写|说话的|谁在说", data["question"]):
            style += (f"\n谈及语音链路时，明确区分：麦克风只录音；{HOST}电脑负责转写和推理；"
                      "连续语音由这台电脑合成声音，手机或电脑的浏览器播放。单句模式在浏览器朗读。远程设备需要联网。")
    messages = [{"role": "system", "content": instructions(data) +
                 "\n本轮界面状态（只在问到相关问题时说明）：" + audio + style}]
    history = [] if data.get("menu") else data["history"]
    if not isinstance(history, list) or len(history) > 4:
        raise ValueError("bad history")
    for pair in history:
        messages.append({"role": "user", "content": as_text(pair["question"], 500)})
        messages.append({"role": "assistant", "content": as_text(pair["reply"], 600)})
    messages.append({"role": "user", "content": as_text(data["question"], 500)})
    prompt = tokenizer.apply_chat_template(
        messages, tokenize=False, add_generation_prompt=True, enable_thinking=False
    )
    # The only reusable prefix ends BEFORE the first user message. Never cache
    # conversation history, a user-provided name, the original question or its answer.
    system, boundary, _ = prompt.partition("<|im_start|>user")
    if not boundary or os.getenv("HAQI_COMPANION_CACHE_DISABLED") == "1":
        return prompt, None
    special = tokenizer.bos_token is None or not prompt.startswith(tokenizer.bos_token)
    ids = tokenizer.encode(prompt, add_special_tokens=special)
    prefix = tokenizer.encode(system, add_special_tokens=special)
    if not prefix or len(ids) <= len(prefix) or ids[:len(prefix)] != prefix:
        return prompt, None
    cache = make_prompt_cache(model)
    if not all(isinstance(layer, KVCache) for layer in cache):
        return prompt, None
    for layer, state in zip(cache, prepared(tuple(prefix)), strict=True):
        # The state is sliced to the exact prefix length. Appending allocates
        # a new buffer, so generations cannot mutate a later turn's prefix.
        layer.state = state
    return ids[len(prefix):], cache


@lru_cache(maxsize=4)
def prepared(prefix):
    cache = make_prompt_cache(model)
    model(mx.array([list(prefix)]), cache=cache)
    states = tuple(layer.state for layer in cache)
    mx.eval([tensor for pair in states for tensor in pair])
    return states


def disconnected(conn):
    return bool(select.select([conn], [], [], 0)[0]) and not conn.recv(1, socket.MSG_PEEK)


class Chat(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(4)
        try:
            question = json.loads(self.rfile.readline(24576))
            if disconnected(self.connection):
                return
            prompt, cache = prompt_for(question)
            if disconnected(self.connection):
                return
            pieces = []
            for part in stream_generate(model, tokenizer, prompt=prompt, prompt_cache=cache,
                                        max_tokens=235 if question.get("menu") else 160):
                # A new turn or closing the room cancels the previous generation.
                if disconnected(self.connection):
                    return
                pieces.append(part.text)
            text = "".join(pieces).strip()
            if part.finish_reason == "length":
                cut = max(text.rfind(stop) for stop in "。！？")
                if cut < 0:
                    raise ValueError("incomplete")
                text = text[:cut + 1]
            # Drop a redundant customer-service sign-off, but never replace or invent an answer.
            text = re.sub(r"(?<=[。！？])(?:还)?需要我帮你(?:做点什么|做什么|什么忙)吗？$", "", text)
            if not text or "<think" in text or "</think" in text:
                raise ValueError("invalid reply")
            response = {"text": text}
        except Exception:
            response = {"error": "generation unavailable"}
        try:
            self.wfile.write(json.dumps(response, ensure_ascii=False).encode() + b"\n")
        except OSError:
            pass


if __name__ == "__main__":
    os.umask(0o077)
    parent = SOCKET.parent.stat()
    if parent.st_uid != os.getuid() or stat.S_IMODE(parent.st_mode) & 0o077:
        raise SystemExit("Use a private socket directory (mode 700)")
    if not (MODEL / "model.safetensors").is_file():
        raise SystemExit("Point HAQI_COMPANION_MODEL to the local Qwen3-8B-4bit directory")
    model, tokenizer = load(str(MODEL))
    with socketserver.UnixStreamServer(str(SOCKET), Chat) as server:
        print("H01 model ready", flush=True)
        try:
            server.serve_forever()
        finally:
            SOCKET.unlink(missing_ok=True)
