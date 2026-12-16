# 小哈：独立语音预览

在已登录的本机 Hub 旁运行。复用正式的对话、查询、凭据验证和练习区回执逻辑。预览页面不包含通用控制台、命令行或 Hub 登录凭据。

## 本机准备

1. 按[本机对话](../companion-mlx/README.md)启动本地模型。检查个人 Hub 的语音转写服务。Mac 需要安装 Tingting 语音。其它系统会尝试浏览器本地语音。
2. 用独立域名和 HTTPS 接入 Cloudflare Access。只允许指定的个人账号。隧道指向预览进程，不能指向个人 Hub。服务端还会校验签名、签发方、应用、过期时间和账号。不能只凭转发的邮箱头登录。
3. 从仓库根目录构建页面。启动前在进程环境设置下表参数。私有配置、密钥、测试库和日志都放在仓库外。

```sh
bun run --cwd web vite build -c vite.companion.config.ts
bun --no-env-file scripts/companion-preview/serve.ts
```

| 环境变量 | 用途 |
| --- | --- |
| VOICE_PREVIEW_PORT、VOICE_HUB_PORT | 不同的本机端口。预览仅监听回环地址 |
| VOICE_SITE | 仅含构建产物的绝对目录，默认构建到 web/dist/voice |
| VOICE_ORIGIN | 页面来源，例如 https://haqi.example.com，不带末尾斜杠 |
| VOICE_ACCESS_ISSUER、VOICE_ACCESS_AUDIENCE、VOICE_OWNER | 访问网关签发方、应用受众、唯一允许的账号邮箱 |
| VOICE_HUB_SETTINGS | 本机 Hub 的设置文件路径。服务端获取短期登录凭据 |
| HAQI_COMPANION_SOCKET | 运行中的本机模型套接字 |
| VOICE_SPEECH_HELPER | 可选，macOS 常驻语音合成程序的绝对路径 |
| VOICE_ASR_PYTHON | 可选，装有 mlx-audio 和 NumPy 的 Python 绝对路径，配套下一项 |
| VOICE_ASR_MODEL | 已下载的本机语音识别模型目录绝对路径，需包含 model.safetensors |
| VOICE_GEMINI_KEY_FILE | 可选，开了结算的个人项目的长期 Gemini 密钥文件（0600，只含 `key`）。和 VOICE_GEMINI_TRIAL_FILE 二选一 |
| VOICE_BRAIN_EMPLOYEE | 可选，当大脑的 HAQI 数字员工 ID。同时有试音密钥时，个人页出现「连上 HAQI 大脑」 |

可在 Mac 上运行以下命令。常驻程序通过私有管道接收一句话，在内存生成音频，不访问麦克风或扬声器。打断请求时结束当前进程，下一次重新启动。未配置或合成失败时回退到系统 `say`。

```sh
mkdir -p -m 700 "$HOME/.local/lib/haqi-voice"
export VOICE_SPEECH_HELPER="$HOME/.local/lib/haqi-voice/speech"
swiftc -O scripts/companion-preview/speech.swift -o "$VOICE_SPEECH_HELPER"
```

预览启动时用固定的「你好」预热本机闲聊、待办识别和追问分类。预热不创建会话，不查询工作区，不连接 Google。

个人预览可用 Qwen3-ASR-0.6B-8bit 加速麦克风转写。使用本机听写服务相同的 Python 环境即可。首次查询听写状态时启动一个离线子进程。只接收浏览器生成的 16 kHz、单声道、16 位 PCM WAV，时长不超过 30 秒。音频只走内存管道。识别时适当延长句子内部的自然停顿，保留原音，不延长用户等待。空闲 3 分钟就释放模型。启动中、占用中、识别失败或格式不匹配时走原本的本机听写服务。未配置两项时保持原行为。

## 两个工作区

- `/share/voice` 只查当前工作区状态。服务端只允许固定的读接口和转写。工作记录仅返回页面必要字段。即使个人 Hub 已开启写入，也不能提交或读取会话正文。
- 可选的 `/share/voice/lab` 使用独立 Hub。为它准备独立的 HOME、HAPI_HOME、数据库、CLI_API_TOKEN 和监听端口。不要注册执行机器。预览端设置 VOICE_LAB_PORT 和 VOICE_LAB_SECRET（练习区凭据文件路径），不可复用个人凭据。
- 只在独立练习 Hub 中设置 HAQI_COMPANION_PRACTICE_SESSION 为该库里已有的示例会话标识。按需开启 HAQI_COMPANION_WRITES=1 和 HAQI_COMPANION_TRANSCRIPTS=1。语音不能提交操作，必须点确认。练习新建任务只保存记录，新定时默认停用。不要把练习 Hub 接入正式服务。

旧版控制台的浏览器缓存会接管 `/companion`。预览域名的 `/share/voice` 走网络，访问权限不变。预览端撤销旧版根作用域的缓存代理，不清除登录信息。必须使用独立域名，不要部署到控制台主域。

## 临时练习链接

1. 单独准备空白练习库和示例数据，不复用上面的个人区或有人用过的练习库。启用独立转写进程，设置 HAQI_ASR_HUB_URL 指向这个练习 Hub。练习 Hub 的 HAQI_ASR_URL 指回独立转写进程。勿连接执行机器。
2. 给练习入口准备独立 HTTPS 域名，只给出 VOICE_ORIGIN、VOICE_PREVIEW_PORT、VOICE_SITE、VOICE_LAB_PORT、VOICE_LAB_SECRET 和 VOICE_INVITATION。不要提供个人 Hub 设置、正式密钥、真实语音热词或用户数据。
3. VOICE_INVITATION 是私有目录内的配置文件路径。文件包含 invite（32 字节安全随机数的无填充 base64url）和 expires（毫秒时间戳，最长 24 小时）。从仓库根目录运行 `bun --no-env-file scripts/companion-preview/practice.ts`。
4. 只向受邀者提供 `/share/voice/lab#join=<invite>`。链接持有人可访问同一个练习库，勿公开链接。浏览器换取仅本站可用的会话后移除片段。到期后禁止访问，重启会丢失会话；需提前撤销时停止进程并作废邀请文件。
5. 用无登录状态、允许缓存代理的新浏览器验收。确认刷新后仍可语音对话；去掉邀请片段后，另一个新浏览器应无法读取数据。验证个人入口、通用登录和正式工作区均被拒绝。

## 语音和验证

个人页默认在本机转写和回答。用户填入自己的密钥并手动开启 Gemini 后，浏览器向 Google 申请一次性令牌。Google 会收到用户说的话，包括工作问题。工作查询结果留在本机。连接失败会结束通话，不自动换模型。

试音页 `/share/voice/live` 仅供已验证的本人试用。点「同意并开始试音」后，先在本机识别。允许闲聊时，浏览器把该句录音发给 Google。免费服务可能使用输入改进产品。语音识别会出错，试音只说非敏感内容。说私事前先点「转到 HAQI」。

默认试音在本机确认第一句闲聊后才连接 Google。快速试音 `/share/voice/live?connect=early` 在用户点同意、授权麦克风并确认本机能转写后提前连接 Google。即使没有闲聊也会消耗一次连接额度。完成本机判断前只发送固定配置。确认是闲聊后，只发送本句转写文字，不重复传录音。中途打断会撤掉待发内容。转入工作区会取消未完成的连接。

识别到工作问题后，浏览器关闭云端连接，保留原麦克风，用个人页的只读权限查询。后续对话和刷新都留在本机。试音凭证不能查询工作区。Google 不能触发工作操作，也拿不到查询结果。若本机转写服务不可用，不会转发未识别的音频。

**独立直连试音** `/share/voice/live?mode=realtime` 有单独的同意说明。用户明确授权后，浏览器在讲话期间向 Google 发送语音，停顿 500 毫秒就收句。它不做本机判断。不要在此入口说工作或隐私内容。它没有工作接口，不能自动切换。「转到 HAQI」会挂断、关麦并打开本机入口，需要重新点开始。此入口与其他试音共用限额和绝对截止时间。

**大脑房间** `/share/voice/live?mode=brain` 只给本人个人区。Gemini 当小脑，边说边听；工作问题由 Gemini 调用 `ask_haqi`，预览服务转给 VOICE_BRAIN_EMPLOYEE 的主会话，结论再交回 Gemini 念出来。Google 会收到用户原声和大脑写的「小哈说」一句话，不会收到大脑的依据和工作记录。练习区和试音凭证都不能用这个房间。大脑在本机用 `scripts/companion-brain/hub.ts` 读 HAQI，写只允许给在线会话发一句问题。

只有核实 HAQI 与 Mate 确实共用同一个认证工作区时，才设置 `VOICE_MATE_SAME_HUB=1`。该配置只影响来源说明。小哈回答连接问题前会重新查会话状态，不会跨站转发用户凭据。

1. 用独立无结算账号的项目。只允许密钥访问 Generative Language API。将 VOICE_GEMINI_TRIAL_FILE 指向静态目录和仓库之外的私有 JSON 文件（权限 0600）。文件只含 `key` 和 `expires`（毫秒时间戳，最多 24 小时）。不要同时设置 VOICE_TEST_FILE。
2. 浏览器申请单次令牌后，须在 1 分钟内连接。令牌与连接使用一致的语音配置。默认试音每次只传本机转写过的音频帧，至少等 700 毫秒。快速试音只发转写文字，完整问句至少等 600 毫秒。两者都给操作或没说完的句子保留 2 秒改口时间。
3. 验收时核对实际播音。带后台推理的模式要等 `interactionStatus: IDLE`。仅直连试音使用 MINIMAL，若没有状态则以 `turnComplete` 收尾。两种模式都要等播放完毕。超时结束本次通话，不重发录音。
4. 截止前最后 1 分钟不再发令牌。到期不会自动删除 Google 密钥。提前结束时，移除配置并重启预览服务，在独立项目中撤销测试密钥。

日常运行不设置 VOICE_TEST_FILE。临时联调需单独配置受限的测试身份、随机第二凭证和毫秒过期时间，仍然要求有效的网关签名。结束后撤掉该配置。不要把测试凭证放入链接或静态页面。

验收：未登录应看到网关。登录后刷新，点「开始对话」，问「现在有多少个会话在工作」，播放时插话。离开页面后麦克风应关闭。个人区要求创建任务应只得到草案。练习区点确认后，重新查询目标状态。见[对话和设备说明](../../web/src/companion/README.md)。
