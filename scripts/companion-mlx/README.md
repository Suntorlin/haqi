# H01 本机对话

工作进度沿用 HAQI 的只读查询。聊天、解释和创作交给 Qwen3-8B。语音转写服务和系统朗读各自独立，打字也能聊天。

## 运行

在 Apple Silicon Mac 上准备本地的 Qwen3-8B-4bit 模型目录。测试使用 MLX 和 mlx-lm 0.31.1。服务只读已下载的权重，不从网络下载模型。

```sh
python3 -m venv .venv
.venv/bin/python -m pip install 'mlx-lm==0.31.1'
export HAQI_COMPANION_MODEL="$HOME/models/Qwen3-8B-4bit"
export HAQI_COMPANION_SOCKET="$HOME/.hapi-dev/companion/chat.sock"
mkdir -p -m 700 "$(dirname "$HAQI_COMPANION_SOCKET")"
.venv/bin/python scripts/companion-mlx/server.py
```

把同一个 HAQI_COMPANION_SOCKET 路径提供给开发 Hub。服务用独立进程运行，一次生成一条回复。不要将这个套接字放进共享目录。若进程异常退出，确认旧进程已停止再清理遗留的套接字。

## 边界

- Hub 登录校验后才接收 POST /api/voice/companion。输入是问题、最近四组自由对话和朗读状态，不传登录凭据、工作清单或原始音频。模型没有工具。排队加上正在处理的请求最多两条。
- 不开启思考输出，单次最多生成 160 个词元。关闭对话或打断时中止请求。未配置本机模型、进程故障或超时，界面直接提示，不拿工作状态代答。
- 工作核对走独立接口。聊天内容不作为验收、授权或操作记录。对话只保存在当前页面内，清空后不可恢复。
- 测试：在仓库根目录运行 `bun test hub/src/web/routes/voice.test.ts hub/src/web/routes/companionChat.test.ts` 和 `bun run --cwd web test src/companion`。打开 /companion，先查一次待办，再问模型运行在哪里，接着用代词追问。关闭后重新打开，确认上一轮话题已清除。
