# Windows 播放故障与上游实现对照

本页固定到核对时的代码提交。链接指向具体文件，表中“取舍”包括采用的设计、既有实现与未引入的功能。检索、取到链接、读到可解码数据和完整播放是四种不同结果。

## 星澜 v4.0.2

- [平台与后端池](https://github.com/pdone/lx-music-source/blob/d078706ccc26956d9141044c6e5195ba8e833958/xinglan/latest.js#L1159-L1273)由同一个脚本管理。酷我 FLAC 经过[音质过滤与并发选择](https://github.com/pdone/lx-music-source/blob/d078706ccc26956d9141044c6e5195ba8e833958/xinglan/latest.js#L1546-L1592)，前三个候选中先给出 HTTP 地址的会胜出。只有前三个都没有交出地址，才继续尝试后面的候选。
- [地址缓存](https://github.com/pdone/lx-music-source/blob/d078706ccc26956d9141044c6e5195ba8e833958/xinglan/latest.js#L1523-L1542)使用平台、[曲目编号和目标音质](https://github.com/pdone/lx-music-source/blob/d078706ccc26956d9141044c6e5195ba8e833958/xinglan/latest.js#L1596-L1609)组成键。不同编号不会按同一个键读回地址。仅有相同的响应类型和字节数，不能证明两个文件完全相同，也不能判断其中说了什么。
- 每日[连通性检查](https://github.com/pdone/lx-music-source/blob/d078706ccc26956d9141044c6e5195ba8e833958/probe.py#L320-L389)和[逐曲探测](https://github.com/pdone/lx-music-source/blob/d078706ccc26956d9141044c6e5195ba8e833958/tools/playback-probe/README.md)是两套工具。未运行涉及提取外部音乐的探测。未找到可独立核实的星澜原作者仓库，这里引用的是实际加载脚本的分发仓库。
- LISN 在[媒体代理](electron/main/mediaServer.ts)验证完整资源长度与实际类型，在[候选管理](electron/main/sources/registry.ts)补齐旧曲时长并排除坏响应，在[播放器](src/player/playbackController.ts)等元数据就绪后再次检查。持续推进与最近播放分开统计。

### 为什么看起来有三个候选，实际只发出了两个请求

酷我 FLAC 的首批三个候选里，[第二个的音质枚举](https://github.com/pdone/lx-music-source/blob/d078706ccc26956d9141044c6e5195ba8e833958/xinglan/latest.js#L1170-L1223)不含 FLAC，会在调用网络之前退出。首批两个实际请求都没返回可用地址后，才进入脚本标记的[酷我官方分支](https://github.com/pdone/lx-music-source/blob/d078706ccc26956d9141044c6e5195ba8e833958/xinglan/latest.js#L1224-L1238)。这说明同一次解析中的第三次请求有其特定含义。旧日志缺少响应与地址的一一对应关系，无法据此断言某个真实服务器发出了特定内容。

0.3.1 及以前的宿主将每个请求截到 1.85 秒，并将本机中止也记为 408。用 2.35 秒才返回完整候选的隔离响应，能重现 408/408/200 和 403/408/200 两种顺序。0.3.2 的 [请求窗口](electron/main/sources/playbackResolver.ts)按剩余时间分配，保留插件更短的超时。单次请求最多 4.2 秒，整次点歌保持 12 秒预算。新测试中两组都采用了 2.35 秒的候选，没有发起第三次短响应请求。这个实验验证客户端的选择逻辑，不能证明上游目前能够返回完整曲目。

「本曲来源」借鉴下表的单曲候选、失败排除与用户选择。查看 [候选识别](electron/main/sources/registry.ts)、[MusicFree 单曲接口](electron/main/sources/musicfree/manager.ts)、[单曲选择窗口](src/components/TrackSources.tsx)和[隔离回归](scripts/verify-fragments.cjs)。

## MusicFree 宿主的二进制约定

[MusicFree Desktop 请求执行器](https://github.com/maotoumao/MusicFreeDesktop/blob/8d77826c94982742497439f6b0491177cd7464a6/src/infra/pluginHost/main/http/executor.ts#L276-L323)按字节合并响应，再交给插件。另对照了 [MusicFree 的插件 Axios 适配层](https://github.com/maotoumao/MusicFree/blob/c7ba2797f5c0c4fb9582c9dfd2d8cb826053ad31/src/pluginRuntime/pluginAxios.ts)。LISN 的旧适配器统一读成文本，音频的非文本字节会损坏。改成主进程的普通二进制对象后，仍有脚本对对象类型的判断不兼容。

[0.3.3 的适配器](electron/main/sources/musicfree/host.ts)用每个脚本环境自己的 ArrayBuffer 构造器，限制响应大小，支持 HEAD 和 Range 探测。在断开真实网络的情况下，用同一份自制 MP3 对照前后两版。旧版没有进入播放器，新版两个原插件都通过探测，还能在切换后从相同位置继续。详情见[测试脚本](scripts/verify-musicfree.cjs)。真实在线服务仍取决于其状态与授权。

## 逐项核对

| 上游及固定版本 | 具体模块和结论 | LISN 的取舍 |
| --- | --- | --- |
| [maotoumao/MusicFree · sourceResolver.ts](https://github.com/maotoumao/MusicFree/blob/c7ba2797f5c0c4fb9582c9dfd2d8cb826053ad31/src/core/player/sourceResolver.ts) | 把原条目、质量和相似来源分开，在总时间内限制候选并合并重复查询。 | 旧记录的时长查找与同曲检索共用请求，超时不会延长整次点歌。 |
| [maotoumao/MusicFreeDesktop · similarSource.ts](https://github.com/maotoumao/MusicFreeDesktop/blob/8d77826c94982742497439f6b0491177cd7464a6/src/renderer/mainWindow/core/trackPlayer/similarSource.ts) | 原来源失败后才查同曲，避免同一候选反复进入队列。 | 同曲切换保留当前曲、队列索引和播放位置，失败不跳到下一首。 |
| [maotoumao/MusicFreePlugins · index.ts](https://github.com/maotoumao/MusicFreePlugins/blob/3fa57cf37c100f32ca96e9199c6b008e79db28c1/plugins/navidrome/index.ts) | 插件分别实现搜索和媒体请求，私人服务需要用户配置。 | 对照其 Navidrome 接口。LISN 用独立服务端适配器，账号凭证留在主进程。该仓库目录本身不提供通用网易云播放权限。 |
| [hebijunge/musicfree-plugins · netease-source.plugin.js](https://github.com/hebijunge/musicfree-plugins/blob/0578fe1f0ab42d89a83b47ec4800191fce368b5b/plugins/netease-source.plugin.js) | MusicFree、LX、澜音和 Baka 是不同宿主格式。当前分发内容与 LISN 固定摘要分开核对。 | 只在断网测试中调用本机已启用版本的 getMediaSource。脚本向多处第三方请求，并有与星澜重合的主机。未确认独立媒体授权，默认只启用检索与歌词。0.3.2 增加显式单曲授权检查。 |
| [lyswhut/lx-music-desktop · action.ts](https://github.com/lyswhut/lx-music-desktop/blob/bb3b3eff0b247b9ebe2ecc1d4e642d9420e7dcd9/src/renderer/core/player/action.ts) | 区分原始歌曲与换源后的播放对象，支持关闭进一步的换源。 | 同曲临时切换和保存默认锁定分开。换源时不改原始平台编号。 |
| [lyswhut/lx-music-mobile · request.js](https://github.com/lyswhut/lx-music-mobile/blob/ab57ea2355a4509f3cd46d90b46f911a8b3cd1fb/src/core/init/userApi/request.js) | 网络超时使用取消信号中断请求。 | 对照暂停与切歌取消。仅核对移动端源码，本次没有变更移动端。 |
| [pdone/lx-music-source · 4.0.2.js](https://github.com/pdone/lx-music-source/blob/d078706ccc26956d9141044c6e5195ba8e833958/xinglan/4.0.2.js) | 星澜分发脚本将地址缓存 20 分钟，普通酷我音质从多个后端竞速选地址。 | 核对了脚本内容、缓存键和回退顺序。实际媒体另行检查，坏地址排除，发生异常的星澜平台在自动模式下后移。 |
| [Macrohard0001/lx-ikun-music-sources · 001_[A]星澜聚合音源 (StellarWave)_v4.0.2.js](https://github.com/Macrohard0001/lx-ikun-music-sources/blob/c5db2c0eda85b6453b84d33b816ef641bdedbd11/V261204/A%E7%BA%A7/001_%5BA%5D%E6%98%9F%E6%BE%9C%E8%81%9A%E5%90%88%E9%9F%B3%E6%BA%90%20%28StellarWave%29_v4.0.2.js) | 该合集的星澜 v4.0.2 与 pdone 同版本脚本内容一致。 | 不把分发镜像当成第二个独立来源，不重复安装。 |
| [cdyUuu/lx-music-xinghai-source · xinghai-music-source.js](https://github.com/cdyUuu/lx-music-xinghai-source/blob/d53fac9f92091e01bd9fdd2d105a5877dac7ffae/xinghai-music-source.js) | 检查了平台映射、音质选择、请求返回和受保护内容的默认处理。 | 星澜已有星海后端路径。没有独立的稳定实播证据，未把星海加入默认列表。 |
| [ZxwyWebSite/lx-source · api_music.go](https://github.com/ZxwyWebSite/lx-source/blob/9155f341051d2570e06bf9acaa38476705a3bc4d/src/server/api_music.go) | 归档的自建服务端对各客户端适配同一路由。 | 服务端需要可用后端及授权，脚本本身不能替代运行中的服务。 |
| [any-listen/any-listen · musicUrl.ts](https://github.com/any-listen/any-listen/blob/ff0385eb63ca329ff1b77c4d6570252c5a826565/packages/shared/app/modules/resources/musicUrl.ts) | 用排除列表依次向合适的扩展取流。 | 先排除本轮失败平台和地址。一次换源不会抹掉全局偏好。 |
| [timeshiftsauce/CeruMusic · playbackRequests.ts](https://github.com/timeshiftsauce/CeruMusic/blob/64c90f5952c7a2a90962b11a96c8988e02cf595c/src/main/services/plugin/playbackRequests.ts) | 媒体请求数据由主进程管理，记录有到期时间。 | 真实上游地址保留在主进程。新增诊断只记录受限的类型、长度、状态和原因，不记录原始地址。 |
| [Zencok/BakaMusic · playback-log.ts](https://github.com/Zencok/BakaMusic/blob/68ebec528f761e869b50902a5a88a7cd1a4b32f9/src/shared/plugin-manager/playback-log.ts) | 播放记录明确来源、阶段与失败事件。 | 分别记录选源、响应、时长复核、起播和持续推进。首秒解码不再计入来源成功。 |
| [listen1/listen1_desktop · .gitmodules](https://github.com/listen1/listen1_desktop/blob/bbc38654bd593d4ae70143230ea7814b34d09128/.gitmodules) | 桌面壳与扩展分别维护，桌面仓库引用扩展。 | 具体同曲匹配依据在扩展实现中。桌面壳不计作额外音源。 |
| [listen1/listen1_chrome_extension · loweb.js](https://github.com/listen1/listen1_chrome_extension/blob/3f24efa045125875a609dcb0f3f3f0be4edb8b37/js/loweb.js) | bootstrapTrack 在失败后按曲名和歌手查其他供应商，避免循环请求原来源。 | 采用同曲回退思路，增加专辑、时长及唯一性校验。私人歌单不会自动提交给社区脚本。 |
| [nukeop/nuclear · useStreamRecovery.ts](https://github.com/nukeop/nuclear/blob/3641366fd9cdee7f6fbaa94ea418eb4c02a53a64/packages/player/src/hooks/useStreamRecovery.ts) | 当前队列项单独计次，失败时重新解析。 | 连续失败有次数及时间上限，重新选歌会取消旧操作。 |
| [team-spotube/spotube · AlternativeTracksRepository.kt](https://github.com/team-spotube/spotube/blob/4f6b0c433c02f4423675760f90a76acf75ff488b/composeApp/src/commonMain/kotlin/org/spotube/spotube/core/server/AlternativeTracksRepository.kt) | 作品元数据、候选音频和用户选择分开保存。 | 通过临时匹配恢复播放，保留歌曲的原始编号。没有把 Spotify 条目当作播放授权。 |
| [pear-devs/pear-desktop · song-info.ts](https://github.com/pear-devs/pear-desktop/blob/26b79469d82b35cde818f145823f4135545f2c36/src/providers/song-info.ts) | 网页播放状态包含媒体标识、暂停状态、总时长和已经过的时间。 | 客户端交接只提示已提交请求，不把它写入 LISN 内部播放成功记录。没有提取网页媒体地址。 |
| [qier222/YesPlayMusic · streams.go](https://github.com/qier222/YesPlayMusic/blob/568d579cdb25ae99c3e3eb0d1431bb766fd5d223/mygo/internal/app/online/streams.go) | 缓存、预加载与现场查询分层，按来源区分缓存。 | 同一版资料复用，异常资源与目录缓存分开，响应成功不直接作为播放成功。 |
| [algerkong/AlgerMusicPlayer · resolver.ts](https://github.com/algerkong/AlgerMusicPlayer/blob/7e107d58b5ec7bd432bf296c6e907ec7ad1d31c7/src/renderer/services/musicSource/resolver.ts) | 检查候选媒体与声明时长的差距，再决定是否可用。 | 先检查实际媒体类型与整体长度，后检查解码时长。给缺时长的旧记录做独立补查。 |
| [SPlayer-Dev/SPlayer · song.ts](https://github.com/SPlayer-Dev/SPlayer/blob/40d9ec606cc1e323c964ffea7bf0ab02f137e93b/src/api/song.ts) | 播放音质、歌曲链接和不同服务接口分开建模。 | 保留账号授权边界，区分播放和下载。未采用第三方解锁逻辑。 |
| [metowolf/Meting · meting.js](https://github.com/metowolf/Meting/blob/e812b0e8596e6891f5615769b969693e5f92b614/src/meting.js) | 当前固定版本通过 ProviderFactory 分派平台。 | 按统一接口评估候选，平台标识和真实媒体服务分别判断。 |
| [metowolf/MetingJS · Meting.js](https://github.com/metowolf/MetingJS/blob/1ad6814f4136a15b41658b117ed709d6b9acf1ce/src/Meting.js) | 网页组件将 API 元数据交给 APlayer。 | 仍依赖一个能工作的服务器，不能作为独立音源加入。 |
| [Binaryify/NeteaseCloudMusicApi · README.MD](https://github.com/Binaryify/NeteaseCloudMusicApi/blob/b976e68cc3a068342a87f921f9bf086a611aaea0/README.MD) | 该仓库当前提交仅有停止维护的说明。 | 用现有已固定版本的恢复仓库核对实际请求。 |
| [CidneyAurum/NeteaseCloudMusicApi-Restored · song_url_v1.js](https://github.com/CidneyAurum/NeteaseCloudMusicApi-Restored/blob/0c5914602b9b921b52f30e0ff88dc7a318654eae/module/song_url_v1.js) | 按曲目编号与音质查询媒体。业务结果与 HTTP 状态需要分别判断。 | 捕获 -460 的返回和拒绝两种形态，保留会话。客户端交接仅接受数字曲号。 |
| [wwh1004/NeteaseCloudMusicApi · CloudMusicApiProviders.cs](https://github.com/wwh1004/NeteaseCloudMusicApi/blob/7b0c2bfb3ecd0dc1a028af2367f97b3b01d5149f/NeteaseCloudMusicApi/CloudMusicApiProviders.cs) | C# 版本按接口描述构造请求，单曲详情与播放服务是不同操作。 | 换一套客户端实现仍依赖相同平台的账号及权限，未作为新源登记。 |
| [jsososo/QQMusicApi · song.js](https://github.com/jsososo/QQMusicApi/blob/13b08afd3180cc74d76fff208956b77a560abd22/routes/song.js) | 歌曲详情、媒体编号与音质选择是不同字段。 | 保留 QQ songmid 和音频标识的区分。没有嵌入公共账号或将 QQ 搜索结果写成播放成功。 |
| [MakcRe/KuGouMusicApi · song_url.js](https://github.com/MakcRe/KuGouMusicApi/blob/12f29340af26e7073c72385dc76f50b60df33b24/module/song_url.js) | 音质、文件标识和专辑编号共同决定请求对象。 | 检查已有分音质编号路径。未验证授权的完整音频，未新增默认服务。 |
| [jsososo/MiguMusicApi · song.ts](https://github.com/jsososo/MiguMusicApi/blob/2b269488bdf8f7f1c511b02ba9cf7002995410e8/routes/song.ts) | 音质回落及重定向由服务端处理。 | 仅审阅参考。咪咕仍未列入候选。 |
| [qyhqiu/kuwoMusicApi · playUrl.ts](https://github.com/qyhqiu/kuwoMusicApi/blob/e8e720b90b4d7e3052078a3380906f2b3349e388/app/service/playUrl.ts) | 酷我通过平台编号和参数向上游请求链接。 | 缺少独立服务保障，未把一个链接接口当成新曲库。 |
| [guohuiyuan/go-music-api · music.go](https://github.com/guohuiyuan/go-music-api/blob/7b24f0ed4a21690a2b8e7bcd78e579c7b0916be2/handler/music.go) | 统一处理平台、质量、扩展名、代理和 Range。 | 核查范围请求的总长度、实际响应类型及授权隔离。没有连接未配置的自建实例。 |
| [caiyonglong/MusicApi · BaseApiImpl.kt](https://github.com/caiyonglong/MusicApi/blob/880067a5d6a3e959c613ddff070cc1385a54d71d/musicapi/src/main/java/com/cyl/musicapi/BaseApiImpl.kt) | 老版 Android API 项目将多种服务封装为统一调用。 | 作为结构对照。没有与桌面播放器一起打包旧接口。 |
| [sigma67/ytmusicapi · browsing.py](https://github.com/sigma67/ytmusicapi/blob/7ae8f3f36bf75d2b98e404a741833ed01b385843/ytmusicapi/mixins/browsing.py) | get_song 返回歌曲和播放信息，浏览及播放权限需分开判断。 | 未把视频元数据或受保护流当作新的直接音源。 |
| [NetEase/skills · README.md](https://github.com/NetEase/skills/blob/58ff0771d6977feb847d6bfe322280eec4bec004/README.md) | 官方助手文档说明 CLI 接入与登录要求。 | 未安装命令行程序，桌面端仅在用户明确点击后调用本机注册的客户端。 |

各仓库按各自许可证使用。本表用于技术对照，没有把收集站脚本、账号或平台私钥装入安装包。独立测试范围见[复测指南](PLAYBACK.md)及[音源说明](SOURCES.md)。
