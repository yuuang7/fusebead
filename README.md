# 拼豆图纸吖 · 在线版

浏览器本地算图的拼豆施工图生成器：上传图片 → 逐格色号、辅助线、用量统计。**图片不上传服务器。**

- **在线使用**：[https://yuuang7.github.io/w-memes/](https://yuuang7.github.io/w-memes/)
- **协议**：[Apache-2.0](LICENSE)

## 功能

- PNG / JPEG 转拼豆施工图（PNG 下载）
- 多种色卡（MARD、Artkal、COCO 等）
- 与开源算图引擎同源（本仓库 `web/engine/`）

## 本地开发

```bash
cd web
npm ci
npm run build          # 输出到 ../docs/，供 GitHub Pages
GITHUB_PAGES_BASE=/ npm run dev   # 本地预览（根路径）
```

推送到 `main` 后，GitHub Actions 会自动构建并发布 Pages。

## 目录

| 路径 | 说明 |
|------|------|
| `web/src/` | 页面与交互 |
| `web/engine/` | 浏览器算图引擎 |
| `docs/` | 构建产物（Pages 站点） |
| `.github/workflows/` | 自动部署 |

## 隐私

- 算图在浏览器内完成
- 本仓库**仅含网页版**，不含微信小程序、云函数或其它后端密钥

## 微信完整版

图库、记录、积分等仅在微信小程序「拼豆图纸吖」，不在本开源仓库内。