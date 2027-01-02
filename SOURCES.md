# 音源筛选与官方账号

Windows 0.3.3 · 2027 年 1 月 2 日

## 本曲来源

- 点击播放台顶部的「本曲来源」后按当前曲目标识和启用的目录查同版。只列出能匹配的版本。选定后保留原队列、位置和锁定偏好。换一首时恢复默认设置。
- 星澜下的酷我、QQ 等平台共用一个脚本。出现短音频的路线会显示近期异常。可主动选择其它已匹配的平台。名单只说明匹配到了曲目资料。
- MusicFree 的订阅插件默认只用于检索。单曲检查默认用标准档位，可选跟随全局首选。单曲检查只面向公开条目。本人确认拥有使用权后，才允许已启用的插件对该条目调用 getMediaSource，可能向第三方服务发送其公开资料。只接受对应平台的 HTTPS 媒体地址，拒绝带凭据、受限标记、重定向及已识别的试听片段。不能借此下载或传递个人会话。QQ 和网易云的社区脚本没有通过外部整曲实播验收，故不自动加入默认播放源。已连接网易云账号时不提供该平台的插件取流选项。

二进制兼容性已用两支固定版本的社区脚本验证。测试环境拦截所有网络请求并返回本地合成信号。此项仅能确认播放器与脚本之间的接口可用，未验证第三方服务在具体账号、地区或时间的可用性。

## 选择与恢复

- 锁定来源发生故障时，「仅本曲换源」只对当前播放操作跳过这一来源。下一首保留原设定。「切回自动」才会更改长期偏好。
- 网易云授权接口可能在 HTTP 200 中返回业务码 -460。此时保留已验证的会话，展示原错误类型。自动模式下，公开聚合条目可继续尝试其他平台的独立备选。账号条目不发给社区脚本。私人曲库连接表单中另有一项授权，默认关闭，开启后仅在需要时用歌名和歌手向这台服务器查找唯一同版录音。授权过期、仅试听、权限不足和下载拒绝不会触发这一处理。
- 已安装桌面网易云时可以手动交给客户端。先用合法的网易云编号，缺少时只接受启用的公开目录里唯一同版匹配。参照[桌面协议示例](https://github.com/a2tem1sia/netease-music-mcp/blob/4e948e7ba258d1c1aae3dd0634c7c9e4d5f7be40/src/local.ts)和[网易云网页版](https://music.163.com/)。调用只包含数字曲号和固定操作，不共享登录信息，不记录为 LISN 内部播放。外部客户端接管后由其控制进度和歌词。
- 具体的[上游文件与采用范围](SOURCE_REVIEW.md)和[回归方法](PLAYBACK.md)。

## 播放能力和验证范围

| 入口 | 依赖与覆盖 | 实测范围 |
| --- | --- | --- |
| 本地曲库 | 本人添加的音频文件及下载目录。可在设置中关闭同曲优先。 | MP3、FLAC 解码和进度通过。读取曲名、歌手、专辑和时长，拒绝版本不明确的匹配。 |
| [Navidrome](https://www.navidrome.org/docs/developers/subsonic-api/) | 连接用户拥有的服务。支持播放器密钥或账号。不会自动搜索局域网。 | 在隔离的 Navidrome 0.66.0 服务中用合成音验证登录、检索、歌单请求、HTTP 206 串流、FLAC 解码、唯一同曲匹配和断开撤销。没有连接个人服务器。 |
| [Audius](https://api.audius.co/v1) | 官方公开目录，实际权限与地区由服务决定。拒绝受限记录，不提供下载。 | 公开检索及曲目详情返回 HTTP 200，实测从元数据生成临时播放票据。解码使用本地测试音，没有拉取外部作品。 |
| 播放脚本 | [星澜 v4.0.2](https://github.com/pdone/lx-music-source/tree/d078706ccc26956d9141044c6e5195ba8e833958/xinglan) | 有过有效的 FLAC 范围读取，也遇到标称 FLAC 实为短 MPEG 的情况。旧记录不保证当前可用。另用本地测试音与模拟响应验证酷我、网易云、QQ 和酷狗四种编号路径。 |
| 检索、封面和歌词 | [网易云与 QQ 的社区插件](https://github.com/hebijunge/musicfree-plugins/tree/aad878533c74a8cd5a0da29e20ff8e8d3740eef5/plugins) | 匿名声道测试词分别返回 3 条和 10 条可匹配记录。已核对平台原始编号和官网链接。这两项不能锁定为默认播放源。可在「本曲来源」中对同版公开条目执行单曲检查。 |
| 我的网易云 | [NeteaseCloudMusicApi-Restored](https://github.com/CidneyAurum/NeteaseCloudMusicApi-Restored/tree/0c5914602b9b921b52f30e0ff88dc7a318654eae) | 匿名检索、扫码等待及已有会话核验已联通。实测一次播放授权返回 -460，没有取得音频。分开用合成信号和模拟响应检查授权分支、解码和保存。 |
| 官网页面 | [网易云音乐](https://music.163.com/) 和 [QQ 音乐](https://y.qq.com/) | 两个独立的网页会话均显示登录入口，无法访问 LISN 的原生桥接接口。未进行账号登录或商业曲目整曲试听。 |

打开「音源」，按需启用星澜和两个检索插件。首次下载校验固定版本与 SHA-256，后续启动继续检查缓存。旧版中已经关闭的入选项不会自动开启。移出清单的内置项不再执行或参与锁定，自定义脚本、HTTP 模板和歌单保留。咪咕不出现在新检索、平台筛选或播放计划中，旧歌单中的其他平台记录仍可使用。

## 自动选择

设置中可单独控制「优先使用本地文件」和「同曲恢复」。同名异人、专辑或时长冲突、多个相同候选均不自动替换。关闭或锁定来源后尊重用户选择。私有条目不会送到其他社区脚本查找。遇到账号权限不足、仅试听或没有独立下载授权时停止相应操作。提醒音和恢复测试均使用本地测试信号。

## 登录和播放

选择「我的网易云」扫码，或者点「连接已登录的官网」主动授权使用内置窗口会话。连接后可以浏览歌单、检索并请求账号有权播放或下载的曲目。LISN 分别使用播放和下载接口，核对曲目编号及权限。遇到试听、加密文件、授权不足时停止该操作。退出账号会撤销相关临时流地址。不要把密码、Cookie、登录二维码交给插件。

QQ 保持独立官网入口。搜索结果中的平台标签、全屏播放器和失败提示可直接打开同曲的官网页面。官网窗口播放时，LISN 会暂停自己的播放器。网页窗口里的进度与歌词由网站控制。账号、地区、曲目版权和会员等级都会影响实际可用范围。

## 星澜如何换源

这次核对的脚本由 [pdone 仓库分发](https://github.com/pdone/lx-music-source/blob/d078706ccc26956d9141044c6e5195ba8e833958/xinglan/latest.js)。脚本声明的项目主页是占位地址，未找到可独立核实的原作者仓库。对照了 [LX 的平台搜索实现](https://github.com/lyswhut/lx-music-desktop/tree/master/src/renderer/utils/musicSdk) 和 [MusicFree 插件](https://github.com/hebijunge/musicfree-plugins)。未修改第三方脚本，也没有加入公共账号。

| 对照项目 | 0.1.11 | 0.1.12 |
| --- | --- | --- |
| 四平台各三档音质的本地严格编号样本 | 通过 7/12 | 通过 12/12，原脚本直接调用也是 12/12 |
| 网易云或 QQ 旧条目没有可用响应，另一平台有唯一匹配 | 无法补查 | 可用启用中的检索插件双向补查，也可匹配酷我 |
| 失效提醒和首包超时 | 排除整个脚本 | 排除该平台，拒绝重用已识别提醒的地址摘要 |
| 两条同名同版记录 | 可能被短键合并 | 无法唯一确认时拒绝自动补入 |

旧版对带 MUSIC_ 前缀的酷我编号和酷狗不同音质的文件标识处理有误。在本地对照样本里，QQ 和网易云的编号原本就正确。星澜会先并发请求若干服务，再依次尝试其余服务，并缓存解析返回的地址。旧版的超时日志不足以证明具体哪条上游线路失效。新版按平台记录请求数量、状态码、耗时和结果，不记录请求地址、曲名、Cookie 或响应正文。

匿名检索了八组公开曲目名称，五组在网易云与 QQ 的两边都找到了唯一同版记录。其余三组未认定同版。检索命中与音频授权独立，覆盖率随平台和地区变化。另检查了 14 份 LX 脚本和 10 份 MusicFree 插件的接口行为，模拟响应只用于定位兼容性，未据此增加内置音源。

## 平台接入资料

- 网易云的[个人接入 FAQ](https://developer.music.163.com/st/developer/document?docId=3b75ab8e475d41ca93d91ebd4dfd383f)和[官方 CLI](https://developer.music.163.com/st/developer/document?docId=2327e302009c437eb02af48f63d6e514)区分个人工具和厂商接口。[网易官方说明](https://github.com/NetEase/skills)另列出了开发者配置与登录要求。LISN 没有内置开发者私钥。
- QQ 的 [QPlay 示例](https://github.com/tencentmusic/QQMusic_Innovation_QPlay_OpenAPI_Demo/tree/partner)需要管理方分配的接入参数。网页登录不等于取得平台播放器 SDK 的授权。
- [酷狗曲库开放计划](https://www.kugou.com/musiclibrary_openplan/?from=pcweb)提供移动端接入说明。本轮未确认 Windows 可直接使用的授权接口。[酷我官网](https://www.kuwo.cn/)在本次测试中返回 500，不能据此推断所有地区或时间都不可用。

## 筛选记录

- 第一轮曾把注册成功的脚本列为可选项。本轮只保留有播放证据的内置音频路径。非常刀返回与已知提醒同规格的短 MP3，长青多次未读到首包。星海的一次尝试剩余时间过短，无法断定服务失效。其余只有模拟结果的条目均未入选。
- 聚合 API 的初始化返回 429，GD 的两条公开检索路径返回 521。Huibq 和共享同一后端的多个旧入口没有独立的有效播放证据。移出内置列表不等于认定服务永久失效。
- 另测了酷狗、酷我、5sing、街声、一听、华为和 Audius 等检索路径。华为、Audius 可返回检索记录，仍缺少可靠播放证据。各类检索、配置和注册测试不计作外部音频播放。
- 历史清理依据见[维护方归档说明](https://github.com/pdone/lx-music-source/blob/main/archive/README.md)及[安全下架记录](https://github.com/pdone/lx-music-source/commit/07dca9589e)。
- 对下列 6 个仓库所选分发目录中的 772 份 JS/TS 文件比对摘要，去重后有 545 份不同内容。只做静态检查，没有批量运行收集站中的未知脚本。内容差异、文件数量、下载次数和项目热度均不作为可用性证据。

| 上游 | 核对范围 | 文件数 |
| --- | --- | --- |
| [MusicFree 官方插件](https://github.com/maotoumao/MusicFreePlugins/tree/3fa57cf) | dist 下的 JS | 13 |
| [hebijunge](https://github.com/hebijunge/musicfree-plugins/tree/acbe6e2aa786a9dcc4cfeec1df2bf7713977b057/plugins) | plugins 下的脚本，含不同于已核对摘要的同版本文件 | 60 |
| [pdone](https://github.com/pdone/lx-music-source/tree/d078706ccc26956d9141044c6e5195ba8e833958) | 非归档 latest.js，含网站镜像 | 38 |
| [Macrohard0001](https://github.com/Macrohard0001/lx-ikun-music-sources/tree/c5db2c0/V261204) | V261204 分发批次，含历史版本 | 652 |
| [星海](https://github.com/cdyUuu/lx-music-xinghai-source/tree/d53fac9f92091e01bd9fdd2d105a5877dac7ffae) | 发布脚本和旧版本 | 3 |
| [Huibq](https://github.com/Huibq/keep-alive/tree/e5db694) | 保活脚本及 MusicFree 集合 | 6 |

## 其余上游项目

本次核对了 32 个项目仓库的公开目录，抽查 31 个仓库的代表性源文件。Binaryify 原仓库仅见迁移说明。没有把仓库数量计作音源数，也没有运行第三方播放器、部署代理或向这些项目发送个人凭据。

- 参考 [MusicFree](https://github.com/maotoumao/MusicFree)、[官方插件](https://github.com/maotoumao/MusicFreePlugins)、[LX 桌面](https://github.com/lyswhut/lx-music-desktop) 与 [LX 移动](https://github.com/lyswhut/lx-music-mobile) 的接口约定。[另一个脚本集合](https://github.com/Macrohard0001/lx-ikun-music-sources)有重复项，[ZxwyWebSite](https://github.com/ZxwyWebSite/lx-source) 已归档。未把这些仓库本身作为服务添加。
- [any-listen](https://github.com/any-listen/any-listen)、[澜音](https://github.com/timeshiftsauce/CeruMusic)、[BakaMusic](https://github.com/Zencok/BakaMusic)、[Listen1 桌面](https://github.com/listen1/listen1_desktop)与[浏览器扩展](https://github.com/listen1/listen1_chrome_extension)、[Nuclear](https://github.com/nukeop/nuclear)、[Spotube](https://github.com/team-spotube/spotube)、[Pear Desktop](https://github.com/pear-devs/pear-desktop)、[YesPlayMusic](https://github.com/qier222/YesPlayMusic)、[AlgerMusicPlayer](https://github.com/algerkong/AlgerMusicPlayer)、[SPlayer](https://github.com/SPlayer-Dev/SPlayer) 提供独立客户端或服务体系。其账号、插件协议和私有曲库不能直接当成 LISN 的地址提供器。
- [Meting](https://github.com/metowolf/Meting)、[MetingJS](https://github.com/metowolf/MetingJS)、[网易云 Node](https://github.com/Binaryify/NeteaseCloudMusicApi)及 [C#](https://github.com/wwh1004/NeteaseCloudMusicApi)、[QQ](https://github.com/jsososo/QQMusicApi)、[酷狗](https://github.com/MakcRe/KuGouMusicApi)、[咪咕](https://github.com/jsososo/MiguMusicApi)、[酷我](https://github.com/qyhqiu/kuwoMusicApi)、[go-music-api](https://github.com/guohuiyuan/go-music-api)、[MusicApi](https://github.com/caiyonglong/MusicApi) 和 [ytmusicapi](https://github.com/sigma67/ytmusicapi) 是开发库、接口实现或网页组件。要接入具体服务，需要另行验证服务地址、授权范围及接口格式。MusicApi 有多个同名项目，此处按 2021 年更新的项目核对。

版本号、上游路径、固定提交和文件摘要见本仓库的 [MusicFree 清单](shared/musicfree-subscription.json) 和 [LX 清单](shared/lx-catalog.json)。测试及回退步骤见 [播放维护说明](PLAYBACK.md)。
