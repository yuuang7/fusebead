# 拼豆图纸吖（w-memes）

拼豆图纸生成器：图片转拼豆施工图、逐格色号、辅助线与用量统计；浏览器本地算图 + 微信小程序完整产品。

- **在线体验（GitHub Pages）**：[打开网页版 Demo](https://YOUR_GITHUB_USER.github.io/w-memes/)（推送并启用 Pages 后，将 `YOUR_GITHUB_USER` 换成你的 GitHub 用户名）
- **小程序**：微信搜索「拼豆图纸吖」（图库、记录、积分等仅在小程序内）

## 在线 Demo 能做什么

- 选择 PNG/JPEG，在**当前浏览器**生成带色号的拼豆施工图 PNG
- 与云函数同源 **`fuseBeadLocal`** 算图管线（色卡匹配、抠图、网格量化）
- **不上传**图片到任何服务器

完整编辑、历史、图库、云同步见微信小程序；本仓库同时开源小程序与云函数代码。

## 快速开始（网页开发）

```bash
cd web
npm ci
npm run dev
```

构建 GitHub Pages 静态站（输出到仓库根目录 `docs/`）：

```bash
cd web
npm ci
npm run build
```

## 微信小程序与云函数

1. 复制 `config/env.example.js` → `config/env.js`，填写云环境 ID（勿提交 git）
2. 复制 `cloudbaserc.example.json` → `cloudbaserc.json`
3. 复制 `functions/memes/secrets.example.js` → `functions/memes/secrets.js`
4. 用微信开发者工具打开项目根目录，上传云函数 `memes` / `memesList`

详见 `functions/memes/DEPLOY.md`。

## 仓库结构

| 路径 | 说明 |
|------|------|
| `web/` | 浏览器 Demo（Vite → `docs/`） |
| `pages/`、`utils/` | 微信小程序 |
| `functions/memes/fuseBeadLocal/` | 本地算图引擎（小程序云函数 + 网页共用） |
| `functions/memes/` | 云函数主逻辑 |

## 开源与隐私

- 密钥、AppID、云环境 ID、管理员 openid 等**不会**出现在 git 跟踪文件中，见各 `*.example` 与 `.gitignore`
- 网页版算图在本地完成；公开仓库会暴露业务源码，请知悉

## License

[Apache-2.0](LICENSE)