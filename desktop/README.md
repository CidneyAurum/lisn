# 聆 LISN Windows 2.0

新版使用独立的 Electron 窗口、播放队列和桌面歌词窗口。桌面入口在 `desktop/online/main.cjs`，共用内核在 `desktop/src/engine.js`。Windows 2.0 的代码和许可文本位于本目录，复用仓库已有的本地音频、账号与歌词模块。

## 使用

- 在「发现音乐」搜索公开曲库。默认并行查询 Bandcamp、Audius、街声 StreetVoice 和 Free Music Archive。结果按来源分批出现，点击结果上方的来源标签可临时筛选。右上角的选择会在下次启动时保留。曲名或封面可开始播放，音乐人名可进入对应的 Bandcamp 单曲页。
- 「我的网易云」使用已有的扫码会话或新二维码。支持账号歌单、喜欢、音乐云盘、每日推荐、账号内搜索与单曲授权检查。下载操作单独请求许可，不能用播放地址保存。若出现 -460，表示服务没有接受请求，登录有效也可能遇到这个状态。
- 旧歌单在「我的歌单」中只读显示。选择「查找同曲」时只在确认后，使用选定歌曲的曲名、歌手访问公开检索。新版可以把队列存为歌单。新建歌单、收藏、最近播放、队列、进度和显示设置都保存在本机。
- 本地音频支持 MP3、FLAC、WAV、M4A、OGG、Opus、AAC。解码能力取决于实际编码。通过系统对话框选择文件或文件夹。已登记的目录才可用于同版录音匹配。遇到局部损坏的 FLAC 时，播放器可在内存中尝试重新解码，缺失采样由静音补齐。程序不会改写音频。
- 点击底部封面进入沉浸播放，按 Esc 返回。桌面歌词窗口透明、置顶、鼠标穿透。可以预览逐字演出、切换中文、原文或双语，调整字号、震动强度、颜色、位置和时间偏移。配对不到译文时显示原文。
- 本地歌词使用同名 `.lrc` 和可选的 `.zh.lrc`。可以为当前歌曲手动载入 LRC。公开歌曲的在线歌词匹配默认关闭，点击匹配或在「歌词演出」开启后，才会将公开曲名和歌手交给 [LRCLIB](https://lrclib.net/docs)。只选用身份和时长符合条件的唯一同步版本。账号歌词仅使用账号接口，本地文件不发送到此服务。

## 曲库和启动校验

- 街声支持简繁检索。只尝试允许公开播放的完整单曲，校验曲名、发布者、时长和分段清单。授权地址由主进程保管，仅允许未加密的站内点播内容。
- Free Music Archive 提供独立音乐与开放录音。播放前复核详情页的许可、版本、时长和实际串流入口，不使用下载链接替代。
- 自动模式按同一录音的条件尝试其他来源，手动锁定不会自动修改。本机已登记的文件可作为最后的同版候选。
- Windows 便携版解包时可能使用 8.3 短路径。IPC 只信任所属窗口的主框架和实际应用归档中指定的页面。界面没有完成初始化时不保存空配置。读到受损的状态文件时，先尝试上一份快照，保护原始内容。

## 播放边界

Bandcamp 和 Audius 的接入基于 [Nuclear Bandcamp](https://github.com/NuclearPlayer/nuclear-plugin-bandcamp) 和 [MusicFree 的 Audius 插件](https://github.com/SGJki/musicfree-plugins) 的接口实现。仅接受上游标为允许串流的条目。实际可听范围会受版权、账号、地区、上架状态和网络影响。本版不运行第三方音源脚本，不使用公共账号。

播放器在出声前比较条目标注时长和解码结果。正常的短曲仍可播放。异常短响应或解码失败时，自动模式优先寻找同曲名、同歌手、无版本冲突且时长相符的唯一备选。全部失败时停留在当前歌曲。账号曲目遇到临时错误可尝试已登记本机录音。向其他公开曲库查询账号曲目需要逐首主动确认。

## 升级与回退

Windows 数据根目录沿用 `%APPDATA%\LISN`。2.0 版本数据位于 `v2` 子目录，旧歌单保留原样。原扫码会话失效或使用不兼容的登录方式时需重新连接。升级前建议在应用退出后备份数据目录。回退时退出新版再打开旧版。不要同时运行两个版本，也不要在同步目录中分享账号或加密状态文件。

## 构建

使用 Node.js 24、pnpm、npm 和 Windows x64。从仓库根目录执行以下命令。

```powershell
pnpm install --frozen-lockfile
npm run prepare:netease
Set-Location desktop
npm ci --ignore-scripts
npm test
npm run pack
```

构建会核对仓库中的两个上游源码清单，并校验 [NeteaseCloudMusicApi-Restored](https://github.com/CidneyAurum/NeteaseCloudMusicApi-Restored) 固定提交的所需模块。Electron 版本为 45.6.1，打包使用 electron-builder。默认输出位于 `desktop/dist/portable`，可用 `LISN_OUTPUT` 指定另一输出目录，`LISN_ELECTRON_DIST` 可指向已核实的解压运行时。打包命令不会自动发布。

## 验证

`npm test` 在构建后运行离线测试。首次准备上游依赖时需要联网。单独的集成检查使用指定的 Electron 可执行程序，独立测试配置、隐藏窗口和静音解码。生成的测试音频仅包含单频信号，歌词样本为演示文字。重启测试要沿用上一条测试生成的独立目录，不能指向日常使用的配置目录。

```powershell
$env:LISN_TEST_PROFILE = Join-Path $env:TEMP ([guid]::NewGuid().ToString('N'))
$env:LISN_CASE = 'device'
& $env:LISN_TEST_ELECTRON tests/window.cjs
$env:LISN_CASE = 'resume'
& $env:LISN_TEST_ELECTRON tests/window.cjs
```

网络集成检查分别使用 `bc`、`au`、`sv` 和 `fm`。每项使用独立的临时配置。对应样本为单频信号、粉噪声、麦克风环境音和自然实地录音。测试记录实际解码、进度与自然结束。它们不能代表音乐作品已通过整曲测试。

源码来源和许可证见 [NOTICE.md](NOTICE.md) 与 [LICENSE](LICENSE)。
