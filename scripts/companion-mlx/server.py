"""On-device H01 conversation. No TCP listener, tools, disk history or remote fallback."""
import json
import os
import platform
import re
import select
import socket
import socketserver
import stat
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TOKENIZERS_PARALLELISM"] = "false"

from mlx_lm import load, stream_generate

SOCKET = Path(os.environ["HAQI_COMPANION_SOCKET"]).resolve()
MODEL = Path(os.environ["HAQI_COMPANION_MODEL"]).resolve()
HOST = "Mac（macOS）" if platform.system() == "Darwin" else platform.system()
SYSTEM = f"""你是小哈，HAQI 的语音伙伴，形象名 H01。你正在跟人直接交谈。先听清问题，结合刚才的对话接着说。问到两件事就答全。需要举例、创作或起名时直接给具体内容。一般一两句，短一些。不复述问题，不说客套结尾，不主动追问，不用 Markdown。
以下是真实的运行资料。只在有关时使用：
- 思考和生成答案的位置始终是同一台{HOST}电脑。本地模型 Qwen3-8B，推理框架 MLX。语音转文字也在这台电脑上。
- 用户可以用任何一部联网手机或电脑与我对话。网页是遥控器，负责显示形象、接收文字、用麦克风收音和用设备音色朗读。浏览器不运行模型。切换设备只会换遥控器，模型仍在原来的{HOST}上。新设备要重新登录，没有之前的聊天记录。
- 我只能接收对方输入的文字和语音转写。不能读屏、看摄像头、访问文件或控制设备。开麦和开关朗读都要用户亲自点，我不能替他开关。
- 查工作进度由 HAQI 专门的只读接口处理。我无法执行操作、审批、发消息、设提醒或搜网页。不要编造工作状态、操作结果或网络信息。"""


def as_text(value, limit):
    if not isinstance(value, str) or not 1 <= len(value) <= limit:
        raise ValueError("bad text")
    return value.replace("<|", "＜|").replace("|>", "|＞")


def prompt_for(data):
    audio = {
        "muted": "当前朗读已关，用户可以亲自点喇叭听一次，或打开朗读回答。",
        "voice": "对方用语音问，打开了朗读回答，设备会尝试读出回复。",
        "text": "对方用打字提问，回复显示在屏幕上，可以点喇叭朗读。",
    }[data.get("audio", "text")]
    messages = [{"role": "system", "content": SYSTEM + "\n本轮界面状态（只在问到相关问题时说明）：" + audio}]
    history = data["history"]
    if not isinstance(history, list) or len(history) > 4:
        raise ValueError("bad history")
    for pair in history:
        messages.append({"role": "user", "content": as_text(pair["question"], 500)})
        messages.append({"role": "assistant", "content": as_text(pair["reply"], 600)})
    messages.append({"role": "user", "content": as_text(data["question"], 500)})
    return tokenizer.apply_chat_template(
        messages, tokenize=False, add_generation_prompt=True, enable_thinking=False
    )


class Chat(socketserver.StreamRequestHandler):
    def handle(self):
        self.connection.settimeout(4)
        try:
            question = json.loads(self.rfile.readline(24576))
            prompt = prompt_for(question)
            pieces = []
            for part in stream_generate(model, tokenizer, prompt=prompt, max_tokens=160):
                # A new turn or closing the room cancels the previous generation.
                if select.select([self.connection], [], [], 0)[0]:
                    if not self.connection.recv(1, socket.MSG_PEEK):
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
