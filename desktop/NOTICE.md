# 聆 LISN Windows 2.0

桌面版在 desktop 目录，采用 GNU AGPL v3。许可文本见 LICENSE，原图标沿用本项目 build 目录。运行时及依赖的许可说明另附。

- [MusicFree Desktop](https://github.com/maotoumao/MusicFreeDesktop/tree/809600ead2b22ddf4e3a8a7e50b6c28183f53403) 的 8 个 TypeScript 文件和许可证原文位于 upstream/MusicFreeDesktop，作者 maotoumao 及贡献者。媒体适配、相似搜索、同曲调度和缓存代码按固定版本编译。
- [NuclearPlayer 的 Bandcamp 插件](https://github.com/NuclearPlayer/nuclear-plugin-bandcamp/tree/2e789d3bced87ddc67cdbb822d2dcbb73e89b3a5) 中的 search、config、html、types 和许可文本位于 upstream/NuclearBandcamp。复用搜索与元数据读取函数。
- [SGJki 的 Audius 插件](https://github.com/SGJki/musicfree-plugins/blob/cae5dcc49cd2230b782467e6f30dd4006e75df7a/audius-plugin.js) 供接口设计参考。未捆绑社区脚本、音频、歌词或共享账号。
- 街声与 Free Music Archive 的公开目录字段参考 [musicdl 的街声模块](https://github.com/CharlesPikachu/musicdl/blob/00aa00a8c817f7f7533c25cc9711e0ae6aa83971/musicdl/modules/sources/streetvoice.py) 与 [FMA 模块](https://github.com/CharlesPikachu/musicdl/blob/00aa00a8c817f7f7533c25cc9711e0ae6aa83971/musicdl/modules/sources/fma.py)。LISN 自行实现公开条目核对、流媒体会话及播放，不捆绑下载器代码。
- 未加密的点播分段通过 [hls.js](https://github.com/video-dev/hls.js/tree/v1.7.5) 加载，见 HLS-LICENSE.txt。检索文字转换使用 [opencc-js](https://github.com/nk2028/opencc-js)，许可见 OPENCC-LICENSE.txt、OPENCC-APACHE.txt 和 OPENCC-THIRD-PARTY.md。
- 网易云模块按 tools/netease/upstream.json 校验，源自 [NeteaseCloudMusicApi-Restored](https://github.com/CidneyAurum/NeteaseCloudMusicApi-Restored)。许可信息见 NETEASE-NOTICES.txt。
- 歌词排版和逐字演出延续 LISN 的 shared 模块。动效参考 [LimbusLyricSimulator](https://github.com/YouRanCoder/LimbusLyricSimulator) 的分层、逐字运动和换行思路，不包含其资产。

对应源代码和构建说明位于 https://github.com/CidneyAurum/lisn/tree/v2.0.0-beta.2/desktop 。
