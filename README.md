# SongBridge

支持从网易云、QQ 音乐、Spotify、Apple Music、YouTube Music 读取歌单，导出 JSON/TXT，并通过桌面助手写入 Apple Music、Spotify 或 YouTube Music。

## 部署到 Cloudflare Workers

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/billionray/SongBridge)

## 本机助手

Windows 在解压目录内用 PowerShell 执行 `.\start.ps1`。macOS 双击 `start.command`。需要 Node.js 22+。覆盖更新时保留 `.state`。

1.1.0 的网页与助手使用协议 14，需一起更新。请从当前站点下载助手，关闭旧助手后覆盖解压并重启。可在首页输入连接码恢复本地任务。详见[助手说明](browser-helper/README.md)。

## 匹配与导入预览

默认使用严格匹配。只有单项证据的候选、替代版本、署名存疑或时长相差超过 4 秒的推荐，需要手动勾选。切换到宽松匹配可一并勾选这些推荐，已手动勾选或取消的歌曲保留原选择。

完成匹配后点「预览导入」，可以沿用同名歌单、从播放器资料库选择已有歌单，或指定新歌单名称。预览按目标歌曲 ID 统计新增、已存在和重复项，还可以逐首核对未确认版本、待复核提交及遗漏歌曲。

只有最终确认后才会创建歌单或添加歌曲。目标、勾选或歌曲版本发生变化时需要重新预览。重名时请按歌单链接和 ID 选择。若播放器菜单无法辨认所选 ID 或目标清单没有读全，助手将停止写入。

## 开发和验证

使用 Node.js 22.13+、npm 和 Python 3。在源码目录运行：

```sh
npm ci
npm ci --prefix browser-helper
npm run build
npx --no-install tsc --noEmit
npm test
node scripts/test-spotify.mjs
node scripts/test-deployment.mjs
node --test browser-helper/tests.mjs browser-helper/*.test.mjs
node scripts/test-source-ui.mjs
node scripts/test-preview-ui.mjs
node scripts/test-player-web.mjs
node scripts/test-large-playlist.mjs
npm run dev
```

本地预览地址为 http://127.0.0.1:5173 

SongBridge 采用 [GNU AGPL-3.0-only 许可证](LICENSE)。
