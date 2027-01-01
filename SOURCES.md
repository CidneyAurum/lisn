# 音源筛选与官方账号

Windows 0.1.11 · 2027 年 1 月 1 日

本次把脚本注册、曲目检索、取到地址、播放器开始解码和持续播放分开验证。测试中只使用合成信号、公开的检索元数据和未经登录的官方网页。已有运行记录可以说明一次播放成功，不能保证任意歌曲、账号和地区都能播放。

| 功能 | 默认提供的选项 | 验证结果 |
| --- | --- | --- |
| 播放脚本 | [星澜 v4.0.2](https://github.com/pdone/lx-music-source/tree/d078706ccc26956d9141044c6e5195ba8e833958/xinglan) | 已有酷我曲目的 FLAC 起播、进度推进和后续范围读取记录。另用本地测试音与模拟响应验证酷我、网易云和 QQ 三种编号路径。 |
| 检索、封面和歌词 | [网易云与 QQ 的社区插件](https://github.com/hebijunge/musicfree-plugins/tree/aad878533c74a8cd5a0da29e20ff8e8d3740eef5/plugins) | 匿名声道测试词分别返回 3 条和 10 条可匹配记录。已核对平台原始编号和官网链接。这两项不能锁定为播放源。 |
| 官网页面 | [网易云音乐](https://music.163.com/) 和 [QQ 音乐](https://y.qq.com/) | 两个独立的网页会话均显示登录入口，无法访问 LISN 的原生桥接接口。未进行账号登录或商业曲目整曲试听。 |

打开音源中心，按需启用星澜和两个检索插件。首次下载校验固定版本与 SHA-256，后续启动继续检查缓存。旧版中已经关闭的入选项不会自动开启。移出清单的内置项不再执行或参与锁定，自定义脚本、HTTP 模板和歌单保留。咪咕不出现在新检索、平台筛选或播放计划中，旧歌单中的其他平台记录仍可使用。

## 登录和播放

选择「音源中心 → 官方账号」，在对应官网完成登录。搜索结果中的平台标签、全屏播放器和失败提示可直接打开同曲的官网页面，前提是歌曲带有可信的原始编号。官网窗口播放时，LISN 会暂停自己的播放器。需要退出时在该官网内操作。不要把密码、Cookie、私钥或登录二维码交给插件。

官网只对自己的网页会话授权，不会将登录信息交给第三方脚本。官网窗口里播放的歌曲由网站控制，LISN 的桌面歌词和进度控制只对应本地播放器。账号、地区、曲目版权和会员等级都会影响网站实际可播放的内容。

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
