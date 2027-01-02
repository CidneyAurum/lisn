# 聆 LISN · Windows 0.3.3

## 播放台、队列与曲库

- src/desk/useSession.ts 连接播放器、系统媒体键和托盘。进度事件只刷新相应控件和歌词，列表与弹窗不按帧重建。搜索结果、当前队列、网易云歌单和收藏分开管理。
- 选择音频会加入曲库并播放。选择文件夹只登记位置，扫描子目录。library-refs.json 单独保存所选路径。丢失的目录不会自动删除，重新接入磁盘后可刷新。扫描跳过符号链接、空文件和点号开头的目录。导入歌单不会自动取得其中任意本地路径的读取能力。
- 识别同目录同名图片、cover 或 folder 的 JPEG、PNG、WebP，加载失败时使用应用绘制的备用封面。支持同名 LRC、同名 .zh.lrc 和当前曲临时载入的时间轴。
- 「音源」管理账号与可选扩展。星澜用于播放，网易云和 QQ 检索扩展只参与元数据查询。脚本经用户手动启用，固定版本依摘要检查。使用自定义脚本前应自行确认来源。
- 「桌面演出」支持静音预览、位置、字号、颜色和辉光。「桌面歌词」切换独立、点击穿透的透明窗口。播放时使用音频进度作锚点，短暂插值上限为 350 毫秒，暂停和跳转时立即校正。歌词偏移只改变显示时间，范围为前后五秒。

## 0.3.3 回归

- 运行 scripts/prepare-tones.ps1，设置 LISN_QA_TONES 和 LISN_QA_SUB_CACHE，按下文说明准备经摘要校验的原插件。用 Electron 执行 scripts/verify-musicfree.cjs。演练时不加载 LX，模拟服务只提供公开测试条目和本地 186 秒单音，不连接任何外部音源。
- 验收覆盖两个社区插件的真实搜索、二进制探测和取流调用。网易云插件检查前 64 字节，QQ 插件检查前 4,096 字节和首字节。每个来源都须在解码起点上再前进至少 15 秒，切换后保留当前条目及进度。全局 FLAC 偏好保持原值。
- 内置插件二进制响应上限为 8 MiB，未知长度也按实际字节数累计。此限制应用于插件的探测请求，正式媒体通过回环代理串流。检查拒绝分支和误报时请同时运行 scripts/verify-fragments.cjs。

## 0.3.2 回归

- scripts/verify-fragments.cjs 还覆盖真实星澜脚本在两个请求分别延迟、首项 403 的情况下等待完整候选。请求响应及音频均由测试提供。单曲切到同一脚本的另一平台后，原全局锁定和队列保持不变。此测试还检查未授权不能调用 MusicFree，已授权但未获得媒体时不发生播放。
- scripts/registry.test.ts 覆盖来源匹配与隐私隔离、受控 MusicFree 接口、对应平台域名限制、超时区分和响应编号。一个模拟插件返回符合条件的地址，仅用于核对调用契约，不代表分发站的服务可用。
- 本地日志中的 attempts 按发起顺序列出匿名请求序号、平台类别、状态及耗时。timeout 表示本机截止，HTTP 408 只记录服务端的实际响应。winner 表示能关联到最终地址的响应编号，no-request 只表示没有观察到网络请求。不会记录媒体地址、请求头或业务响应正文。

## 0.3.1 回归

- 先运行 scripts/prepare-tones.ps1 生成 6、11、40、186 秒测试信号。可指定 LISN_QA_TONES。使用 scripts/verify-fragments.cjs 时，LISN_QA_SUB_CACHE 需指向按 shared 目录两份清单校验的本地脚本目录，包含 pack-xinglan.js、mf-sub-wy.js、mf-sub-tx.js。脚本仅使用拦截响应，核对不同编号、同规格片段、迟到的目录资料、真正的短曲、手动锁定、同曲切换和取消。
- scripts/verify-netease.cjs 检查 171 首模拟歌单跨页顺序和 -460 拒绝时的恢复。若系统有网易云客户端，测试在系统调用处拦截并检查协议，不唤起外部软件。scripts/verify-libraries.cjs 用真实回环 Navidrome 与生成音频验证单独授权、拒绝时的同版回退及撤销。
- scripts/verify-local-flac.cjs 在隔离目录制造局部损坏和严重截断，确认坏帧前后采样数据、时间轴、选择切换和访问撤销。备用解码器基于 [libflac.js](https://github.com/mmig/libflac.js) 与 [Xiph 流解码接口](https://xiph.org/flac/api/group__flac__stream__decoder.html)。只处理由曲库明确许可的本机 FLAC。解码失败时在独立工作线程临时生成内存 PCM，按样本编号保留静音缺口，选择其他曲目时释放。暂支持 16/24 位单声道或立体声、8–192 kHz，输入和解码后的 PCM 分别最多 128 MiB。缺口总长不得超过 2 秒或歌曲时长的 3%，缺失开头或结尾无法校验时停止。
- 上述测试均需先构建。Windows 可取已解包的 resources/app.asar 作为 LISN_QA_ASAR，并保留相邻的 app.asar.unpacked。发行包检查应同时覆盖工作线程、WASM 和许可文件。

## 原有验证

详见[设计与源码对应表](DESIGN.md)。使用脚本前按下方步骤准备本地测试信号。

- scripts/verify-motion.cjs 读取两个真实 Canvas，各自采样中文原文、仅中文译文、双语中的中文译行，每组 30 帧。测量时固定句子与截取区域，排除切句和换行。暂停或关闭震动应停止位移。设置 LISN_MOTION_DIR 可保存桌面演出帧及两个窗口的原始测量结果。
- scripts/verify-audius.cjs 默认断网使用测试响应。LISN_QA_AUDIUS=1 只放行指定关键词的公开 JSON 搜索与详情，不放行外部音频。检索和权限验证与音频解码分开报告。
- scripts/verify-libraries.cjs 的 LISN_NAV_TEST 指向独立测试目录，含官方 navidrome.exe、ffmpeg-path.txt 和 library 子目录。只绑定 127.0.0.1，启动临时用户，关闭外部服务。使用名为 LISN - Dawn.flac 和 LISN - Short.mp3 的 40 秒和 6 秒合成音，元数据为同名标题、歌手 LISN、专辑 Signals。测试结束关闭服务。不使用个人曲库。
- scripts/brand-icon.cjs 核验程序图标与历史版原件一致。

## 设计参照

本版在 LISN 现有媒体服务、用户授权和音频恢复能力上重建 Windows 播放台。以下链接说明架构参考，仓库本身不参与音乐取流。

- [MusicFree 的队列](https://github.com/maotoumao/MusicFree/blob/c7ba2797f5c0c4fb9582c9dfd2d8cb826053ad31/src/core/player/queue.ts)与[插件入口](https://github.com/maotoumao/MusicFree/blob/c7ba2797f5c0c4fb9582c9dfd2d8cb826053ad31/src/core/plugin/sourcePlugin.ts)分别处理播放顺序和来源。
- [洛雪桌面歌词](https://github.com/lyswhut/lx-music-desktop/blob/bb3b3eff0b247b9ebe2ecc1d4e642d9420e7dcd9/src/renderer/core/lyric.ts)和[移动端歌词模块](https://github.com/lyswhut/lx-music-mobile/blob/ab57ea2355a4509f3cd46d90b46f911a8b3cd1fb/src/core/lyric.ts)展示了进度和偏移变更时的时间轴校正。
- [Any Listen](https://github.com/any-listen/any-listen/blob/ff0385eb63ca329ff1b77c4d6570252c5a826565/packages/desktop/src/modules/player/state.ts)将播放器状态与窗口分开。[澜音](https://github.com/timeshiftsauce/CeruMusic/blob/64c90f5952c7a2a90962b11a96c8988e02cf595c/src/main/events/lyric.ts)提供桌面歌词状态回放的参考。
- [BakaMusic](https://github.com/Zencok/BakaMusic/blob/68ebec528f761e869b50902a5a88a7cd1a4b32f9/src/amll-core/lyric-player/base/timeline.ts)展示歌词布局与时间计算的分工。LISN 使用自己的 TypeScript 排版和 Canvas 绘制逻辑，按同一句时间处理原文和译文。

## 我的网易云

- 在顶部选择「网易云」，可使用网易云 App 扫码。也可先在 LISN 内置官网窗口登录，再点「连接已登录的官网」。核验成功后才能浏览歌单。网页登录与扫码是两个会话，网站不确认登录时可使用扫码。
- 本机账号凭据由 Electron 主进程管理。扫码会话通过系统加密保存，加密存储不可用时仅存于内存。网页模式使用隔离会话，不读取浏览器 Cookie。退出 LISN 中的连接会撤销临时播放地址和相关下载，官网仍须在官网窗口单独退出。
- 在此页面搜索或打开歌单后点播放或下载。账号曲目不走第三方脚本。旧歌单使用网易云原始编号，也可锁定「网易云 · 我的账号」做同曲查找。登录过期、只允许试听、无下载权、无同版记录各有独立提示。曲目和收藏保留在本地，退出后再次点播账号曲目需重新连接。
- 设置和播放台中可选中文、原文、双语。窗口、演出、桌面共用一条时间轴，最近的译文偏差不超过 500 毫秒，缺译时回到原文。切换时不重载歌曲。
- 播放台和桌面共享 [LISN 的排版实现](shared/lyricLayout.ts)，参考 [LimbusLyricSimulator 的分行与时间轴设计](https://github.com/YouRanCoder/LimbusLyricSimulator/blob/9e1bbc8cd6488768bbd5b297c0f7b758445f39e1/ui/lyric_window.py)。使用播放器自身进度，不读取其他软件窗口或日志。外文优先在词间折行，译文独立排版。快句加快显示，遇长间奏每个字最多间隔 100 毫秒。

## 账号过期提醒和短曲

1. 01 月 01 日的两次故障都来自 `lx:qdy`，标称 FLAC，实际为 101,273 字节的 `audio/mpeg`。HTTP 206 只代表范围响应成功。播放器能解码该响应，也不能证明它是目标歌曲。
2. 代理先检查响应路径、文件名和已知来源组合。对范围请求读取 `Content-Range` 中的总长度，不能把单个分片的长度当成整个文件。再等待媒体元数据，在调用 `play()` 之前复核时长。目录标注至少 30 秒、实测比标注少至少 15 秒且不超过标注的 60% 时拦截。旧曲缺少时长时可在已启用的检索插件中按歌名、歌手、专辑及已知编号补查。识别星澜酷我错误响应时还会检查整体资源长度、格式与请求信息。仅凭 6 秒或 11 秒不拒绝短曲。
3. 提示音不记入播放成功和最近播放。本轮排除来源及相同地址，优先同曲备用来源。近五分钟内有提示音失败的来源自动排序靠后，手动锁定不被越过。若没有有效候选，保留当前曲及队列。请先检查授权或切回自动，不必清空歌单、下载或缓存。
4. 识别基于文件名、来源、长度和时长信息，不做语音识别。未知新提示若没有可辨识特征，仍可能漏过。不要仅新增“短于几秒即报错”的规则。

## 运行边界

1. `src/player/playbackController.ts` 负责点歌、暂停、进度与失败处理。每次主动操作有新的请求代次。切歌或暂停会撤销已过时的解析。
2. `electron/main/sources/playbackResolver.ts` 按可用能力、手动选择与近期反馈排序。首选慢时延迟 650 毫秒增加一个并发源，最多两个。所有候选失败后可以在原预算内重试一次超时的候选。单个音源的质量组合参见 `shared/playback-contract.json`。
3. `electron/main/mediaServer.ts` 只监听本机回环地址，通过临时标识引用上游或本地文件。相同 URL 的续传检查字节范围、已知长度、响应类型及可用的 ETag 或 Last-Modified。缺少校验标识时仍有上游内容变化的可能。更换来源时按时间重新打开，避免直接拼接两个不同文件。
4. 同一次起播或故障恢复以 12 秒为目标上限，最多打开 4 份候选资源。地址过期允许先刷新，解码失败排除当前候选和已知失效 URL。恢复后播放点应越过故障点且进度累计稳定推进 30 秒。全部失败保留当前曲及队列。
5. 选中音源会在主进程生成短期媒体地址。调试引用只面向开发和离线测试。脚本运行在限制动态代码生成的 VM 中，禁用后清理定时器和网络请求。只添加可信脚本，脚本执行环境并非独立的操作系统进程。依赖动态执行的旧插件可能无法初始化。

## 复测

先运行 pnpm install --frozen-lockfile 和 pnpm run prepare:netease。推荐使用 Node 24。测试播放器请清除当前终端的 ELECTRON_RUN_AS_NODE。运行 scripts/test-audio.ps1 准备合成测试音后，执行 pnpm run test:studio 检查新播放台的窗口交互。可指定 LISN_QA_ASAR，以压缩包中的程序代码替代开发目录。


安装项目依赖后，从仓库根目录运行下面的命令。界面回归需要本地 Chrome。真实解码检查需要 FFmpeg，可通过环境变量 `LISN_FFMPEG` 指定路径，也可使用已安装的 imageio_ffmpeg。

```powershell
node node_modules/typescript/bin/tsc --noEmit
pnpm run prepare:netease
pnpm test
pnpm build
node scripts/ui-regression.mjs
.\scripts\test-audio.ps1
.\scripts\test-audio.ps1 -Signal
.\scripts\test-audio.ps1 -Seconds 7200
```

如需复核可选插件，先运行上述普通音频测试生成测试音，再运行 `node_modules\.bin\electron.cmd scripts/verify-subscription.cjs`。可用环境变量 `LISN_QA_ASAR` 指定打包后的 app.asar。脚本使用独立临时配置，仅允许清单脚本下载及一次非音乐测试词检索，所有 LX 播放请求使用模拟接口和本地测试音。最后一行 `SUBSCRIPTION` 分别记录加载、检索和本地解码结果。检索需另查 `lookup` 与 `search` 字段，退出码不能证明外部歌曲可播放。

加 `-Signal` 后，常规回归完成时会用 Web Audio 分析同一播放器输出的两个单频音，校验频率偏差不超过 10 Hz 且均方根幅度超过 0.0002。只在隔离测试窗口临时允许读取本机媒体代理的测试流。应用本身的跨域设置不变，信号分析之后的输出增益为零。

每轮音频测试在日志目录保存同名前缀的 `.events.jsonl`、`.log` 和 `.status`。前者每五秒记录播放位置、累计解码字节和循环次数。运行 `node scripts/verify-audio-trace.mjs <日志文件路径>` 可离线复核这三份文件。校验包含两个退出事件、宿主退出码、采样顺序、正常循环、解码增量、断点续传和 20 次受控起播的第 95 百分位。缺失退出记录的中途运行不可作为通过依据。

界面测试拦截外部请求，模拟媒体事件。音频测试使用单独的临时用户目录、回环 HTTP 服务、440、660 和 880 Hz 自制单音，并静音运行测试实例。它验证实际解码字节、进度、拖动、暂停换音质、重载续播、错误网页、手动锁定、20 次起播和快速切歌。在第 16,000 字节主动断开连接，并校验重连 Range。约 145 秒的异常通过注入同类播放器事件复现，前后音频均由 Electron 实际解码。此测试不证明声卡物理输出，也不依赖在线音乐平台。

首次构建需要 Node、pnpm、npm、curl 和可访问的 GitHub 原始文件服务。网易云模块由 `tools/netease/upstream.json` 固定版本及逐文件摘要。也可设置 `LISN_NCM_SRC` 指向同一提交的本地源码根目录。每次构建校验摘要，只打包选用的模块和许可说明。无需部署后端，不需要上传密钥或提供公共代理。

运行音频测试准备测试信号后，可在隔离配置里执行以下检查。

- `node_modules\.bin\electron.cmd scripts/verify-netease.cjs` 调用完整的网易云工具，用模拟 HTTP 响应检查授权和独立下载，用本地测试音验证解码。另设 `LISN_QA_NETEASE=1` 时只联网执行匿名测试词检索、二维码生成与一次未扫码状态查询。
- `node_modules\.bin\electron.cmd scripts/verify-desktop.cjs` 检查封面、语言切换、暂停和悬浮窗。
- `node scripts/compare-xinglan.cjs` 需要 Node 24、完整 Git 历史与 `LISN_QA_SUB_CACHE` 指向含 `bundle-lx-xinglan.js.src` 的目录。脚本先检查 SHA-256，使用离线接口对比原脚本事件、0.1.11 和当前适配层。该目录中另放 `bundle-hub-netease.js.src` 和 `bundle-hub-qq.js.src` 可供订阅测试离线使用。
- `node scripts/verify-search.cjs --live --matrix` 只查固定的测试词。`--live --catalog` 查询八组公开曲目信息，检查同版匹配。两者均不读用户歌单，不访问播放或下载接口。

可运行 `node scripts/verify-search.cjs --live` 检查两家匿名检索的编号、条目匹配和官网链接。只检索测试词，不访问歌词、歌曲和封面。公开接口有可能暂时不可用。

### 桌面窗口与图片检查

运行普通音频测试生成文件后，执行 `node_modules\.bin\electron.cmd scripts/verify-desktop.cjs`。默认在临时配置中用测试 MP3、自制时间标签和本地图像验证回退、暂停、拖动、恢复与无歌词状态。设置 `LISN_QA_OFFICIAL=1` 可额外检查两个未登录的公开网页。可选的 `LISN_QA_COVERS` 指向本机 JSON 文件，含两个经确认的 HTTPS JPG 封面地址。测试排除媒体请求及远程歌词，网站部分不登录、不读取凭据。不要将测试配置、截图或私人 URL 提交到仓库。

## 本地打包及回退

```powershell
.\scripts\build-windows.ps1
.\scripts\verify-package.ps1 -Folder .\release\local-0.3.3
```

脚本优先使用工作区 qa-local/electron 内与锁定版本匹配的官方运行时 ZIP。也可通过 `-ElectronArchive` 指定该 ZIP，校验值来自本机安装的 electron 依赖。没有 ZIP 时使用安装目录，缺少中文或英文语言包时会停止。输出写入新建目录，显式禁用发布。再次构建时通过 `-Output` 指定新目录。逐一比对 SHA256SUMS.txt 并执行 `scripts/test-audio.ps1 -Archive <包内 app.asar 的路径>` 验证最终代码。

- 临时排障可在设置中关闭播放故障恢复，改为单路尝试。此开关不撤销数据保护和格式校验。
- 音源升级先检查脚本接口，再切换实例。升级失败时继续使用原实例。可展开当前音源并回退到上一个通过校验的版本。
- 设置、歌单及音源配置保留原字段，并按需保存 .original 和 .previous。主文件损坏时优先回读后者。导入、回退应用或人工恢复前先完全退出托盘程序并备份整个用户数据目录。可回到 [v0.3.2](https://github.com/CidneyAurum/lisn/releases/tag/v0.3.2)。无需清空下载目录。
- 诊断查看 Electron 用户数据目录下的 lisn.log。按 id 关联 open、started、progress、failure、recovered 和 stopped，记录错误类别、响应类型和时间位置。历史版本日志可能含歌曲信息，对外分享前请人工检查并脱敏。
