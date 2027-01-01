# 在线来源核验记录

适用 Windows 0.1.10 与 Android 0.2.10，核对日期为 2027 年 1 月 1 日。

**从音源中心选择「启用五平台」或「启用 LX 扩展」。** 其他插件在「插件管理」中逐项开启。只启用可信的第三方代码，使用自己有权收听的内容。此版本不随包分发脚本、账号或曲库。新收录脚本首次启用需要联网，按版本清单验证 SHA-256。校验成功只能确认收到的文件与清单相符。

## 能力与验证范围

| 接入项目 | Windows | Android | 已验证的范围 |
| --- | --- | --- | --- |
| [社区 MusicFree 清单](https://github.com/hebijunge/musicfree-plugins/tree/aad878533c74a8cd5a0da29e20ff8e8d3740eef5) | 5 个主平台 | 同左 | 网易云、QQ 音乐、酷狗、酷我、咪咕。五个脚本均能加载。无账号的声道测试检索中，网易云返回 3 条，QQ 的主接口返回 10 条，插件都保留了编号及原始字段。 |
| 同一社区的单独选项 | 9 个 | 同左 | 汽水、B 站、5sing、千千、街声、一听、华为、JOOX、Audius。其中街声、华为和 Audius 各解析到 3 条声道测试元数据。 |
| [星海原仓](https://github.com/cdyUuu/lx-music-xinghai-source/tree/d53fac9f92091e01bd9fdd2d105a5877dac7ffae) 与 [LX 脚本清单](https://github.com/pdone/lx-music-source/tree/d078706ccc26956d9141044c6e5195ba8e833958) | 9 个 | 7 个 | 两端共有星海、非常刀、杰翔、溯音、星澜、Hello World、玉宁熙。Fish Music 和豆包定制在 Android 初始化未通过，只保留在 Windows。 |

- Windows 打包程序的隔离测试从上游取回 23 份脚本，全部通过校验和注册。9 个 LX 扩展在模拟解析响应下经媒体代理解码了本地合成测试信号。Android 模拟器离线载入同版本清单中的 21 份脚本，使用 QuickJS 验证注册。
- 另用桌面 MusicFree 宿主对 10 个公开搜索入口做了小样本检查。只查询“左右声道测试”元数据，不传凭据、脚本指定的请求头、登录参数或私有配置。检索结果可识别的 5 项见上表。返回结果有编号并能在同一批次匹配，不能据此推断任意旧歌单都能匹配。
- 其他 5 项中，酷狗返回空列表，酷我返回非 JSON，咪咕的响应未得到插件能使用的列表，一听返回 403，5sing 的 HTTPS 请求未完成。QQ 的旧备用搜索端点另有一次 500，实际主接口可以检索。这些请求使用独立的最小参数，网络和服务可能发生变化。汽水、B 站、千千和 JOOX 仅完成注册与基本接口检查。
- 在 [Windows 仓库](https://github.com/CidneyAurum/lisn/blob/v0.1.10/scripts/verify-search.cjs)执行 `node scripts/verify-search.cjs --live` 可核对上述 10 个入口的匿名检索，输出只保留计数和响应状态。工具不会解析或读取音乐地址。
- **未以外部商业曲目验证整曲播放。** 脚本数量、平台数量与可用后端数量不能等同。检索可返回结果仍可能遇到授权过期、地区限制、服务离线或不可用的音质。是否需要登录以及可用地区取决于实际曲目、账号与服务。LISN 不提供通用账号，不改变平台授权。
- 故障恢复使用本机 MP3、FLAC 和回环 HTTP。识别到账号提示时跳过同一来源和已失败地址，自动模式继续尝试同曲候选。锁定模式尊重手动选择。全部失败会停在当前曲目。若插件只报告已加载，请在音源中心查看实际播放结果。

## 已有来源的去留

| 来源 | 核对依据及处理 |
| --- | --- |
| ikun、六音 | [维护方归档记录](https://github.com/pdone/lx-music-source/blob/main/archive/README.md)载明服务域名异常，原活动目录已撤走。移出内置目录及播放候选。 |
| 独家音源 | 上游[风险报告](https://github.com/pdone/lx-music-source/issues/17)与[移除提交](https://github.com/pdone/lx-music-source/commit/07dca9589e)。不执行旧缓存，不推定所有旧版本行为相同。 |
| 全豆要 | [9.7 修订](https://github.com/pdone/lx-music-source/commit/d1e2be25d6f4c89ea6757485bb8b574bd35b1814)已适配。对匹配的旧缓存做有校验、可回退的迁移。可解码的账号提醒不算成功，单独的六秒时长不能判定为提醒。 |
| [Huibq](https://github.com/Huibq/keep-alive) 及小蜗、小蜗·狗、小秋、小芸、小蜜等同服务入口 | 同一后端的多种入口按组排序。服务探测曾超时，保留用户的启停选择。 |
| 长青、幻音、聚合、野花、野草 | [现有脚本分发目录](https://github.com/pdone/lx-music-source)。在本机验证了部分响应格式，聚合的初始化接口成功返回平台信息。野花和野草默认关闭。分发目录不代表每个脚本的原创仓库，独立作者仓库尚未逐一证实。 |
| GD | [服务入口](https://music-api.gdstudio.xyz/)有跳转，未以跳转结果推定音频可用。 |

上述已移除项的旧配置不会重新参与调度。原先只锁定到已移除项的设置恢复为自动选择，其他手动选择、歌单和个人配置保留。

## 其余上游项目

以下按项目入口与公开说明区分用途。没有把仓库数量计作音源数，也没有运行第三方播放器、部署代理或向这些项目发送个人凭据。

- 参考 [MusicFree](https://github.com/maotoumao/MusicFree)、[官方插件](https://github.com/maotoumao/MusicFreePlugins)、[LX 桌面](https://github.com/lyswhut/lx-music-desktop) 与 [LX 移动](https://github.com/lyswhut/lx-music-mobile) 的接口约定。[另一个脚本集合](https://github.com/Macrohard0001/lx-ikun-music-sources)有重复项，[ZxwyWebSite](https://github.com/ZxwyWebSite/lx-source) 已归档。未把这些仓库本身作为服务添加。
- [any-listen](https://github.com/any-listen/any-listen)、[澜音](https://github.com/timeshiftsauce/CeruMusic)、[BakaMusic](https://github.com/Zencok/BakaMusic)、[Listen1 桌面](https://github.com/listen1/listen1_desktop)与[浏览器扩展](https://github.com/listen1/listen1_chrome_extension)、[Nuclear](https://github.com/nukeop/nuclear)、[Spotube](https://github.com/team-spotube/spotube)、[Pear Desktop](https://github.com/pear-devs/pear-desktop)、[YesPlayMusic](https://github.com/qier222/YesPlayMusic)、[AlgerMusicPlayer](https://github.com/algerkong/AlgerMusicPlayer)、[SPlayer](https://github.com/SPlayer-Dev/SPlayer) 提供独立客户端或服务体系。其账号、插件协议和私有曲库不能直接当成 LISN 的地址提供器。
- [Meting](https://github.com/metowolf/Meting)、[MetingJS](https://github.com/metowolf/MetingJS)、[网易云 Node](https://github.com/Binaryify/NeteaseCloudMusicApi)及 [C#](https://github.com/wwh1004/NeteaseCloudMusicApi)、[QQ](https://github.com/jsososo/QQMusicApi)、[酷狗](https://github.com/MakcRe/KuGouMusicApi)、[咪咕](https://github.com/jsososo/MiguMusicApi)、[酷我](https://github.com/qyhqiu/kuwoMusicApi)、[go-music-api](https://github.com/guohuiyuan/go-music-api)、[MusicApi](https://github.com/caiyonglong/MusicApi) 和 [ytmusicapi](https://github.com/sigma67/ytmusicapi) 是开发库、接口实现或网页组件。要接入具体服务，需要另行验证服务地址、授权范围及接口格式。MusicApi 有多个同名项目，此处按 2021 年更新的项目核对。

版本号、上游路径、固定提交和文件摘要见本仓库的 [MusicFree 清单](shared/musicfree-subscription.json) 和 [LX 清单](shared/lx-catalog.json)。测试及回退步骤见 [播放维护说明](PLAYBACK.md)。
