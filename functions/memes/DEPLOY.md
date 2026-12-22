# 部署 memes 云函数（拼豆）

## 算图引擎切换（`fuse-bead-23+`）

| 值 | 说明 |
|----|------|
| `remote`（默认） | HTTP 拼豆下游 API，需 `FUSE_BEAD_API_TOKEN` |
| `local` | `memes` 内 **`fuseBeadLocal/` 完整 JS 算图**（Lanczos 铺格、局部匀色、抠图、碎块合并、EXIF），**无需下游 Token** |

优先级：小程序请求体 `bead_engine` → 环境变量 `FUSE_BEAD_ENGINE` → `secrets.js` 同名项。

本地算图只需部署 **`memes`**（建议 **300s / 512MB+**）。可选实验目录 `functions/fuseBeadPy/` 不再被 `memes` 调用。

本地色卡：从 **fishes** `app/instruments/fuse_bead/data/*.json` 复制到 `functions/memes/fuseBeadLocal/data/`（已与 `palette_catalog.py` 登记一致）。算法对照同目录下 Python 源码。

## 下游产物 URL 模式（`fuse-bead-18+`）

- 下游 **`images_base64` 恒为空**；done 后必须用 `result.*_url`（带 `Authorization`）或 `GET /files/{task_id}/…` 下载。
- 下游磁盘产物约 **300s** 清理；云函数在 **`getJob` 轮询到 done 时立即拉图并上传微信云存储**（不再依赖小程序传 base64）。
- 轮询上限与下游 `GET /meta` 的 **`task_ttl_sec`**（默认 300）对齐。

## 记录保留策略（`fuse-bead-17+`）

- 列表接口 `listJobs`：**按创建时间从新到旧**排序。
- 每条生成记录（含云存储里的结果图）**保留 2 天**；用户打开「我的记录」或拉列表时会**自动清理**过期任务与文件。
- 单条查询 `getJob` 若已过期会直接删除并返回「已自动清理」。

## 现象

日志里同时出现：

- `Invoking task timed out after 3 seconds`
- `Duration: 3000ms` **`Memory: 256MB`**

**`MemUsage: 30MB` 不是「只剩 30MB」**：表示本次调用大约用了 30MB 内存；`Memory: 256MB` 是云函数分配的内存上限（应改为 512MB）。

说明**线上仍是默认 3 秒 / 256MB**。`fetchBeadSheet` 要从下游下载 `sheet.png` 再上传云存储，通常需要 **5～30 秒**，3 秒必失败。

仓库里 `functions/memes/config.json` 与根目录 `cloudbaserc.json` 已写 **timeout: 300、memorySize: 512**，但**只上传代码往往不会改控制台里的超时**，必须单独改配置。

## 必做（控制台）—— 3 秒只能在这里改大

**代码和 `config.json` 无法绕过微信云开发的 3 秒默认上限**；日志里 `Duration: 3000ms` 说明控制台配置未生效。

1. 微信开发者工具 → 右键 `functions/memes` → **上传并部署：云端安装依赖**
2. 打开 [微信公众平台](https://mp.weixin.qq.com/) → **开发** → **开发管理** → **云开发** → 进入环境  
   或在开发者工具 **云开发** 按钮 → **云函数**
3. 选中 **`memes`** → **函数配置** / **配置**
4. **执行超时时间** 改为 **300**（秒）；**内存** 改为 **512**（MB）
5. **保存**（有的界面需点「确定」后等 1～2 分钟生效）
6. 再跑一次任务，日志应出现 **`Memory: 512MB`**，且 **`Duration` 可大于 3000**

## 可选（CLI 改配置）

在项目根目录执行（需已登录 CloudBase CLI）：

```bash
chmod +x scripts/deploy-memes-config.sh
./scripts/deploy-memes-config.sh
```

## 环境变量 / secrets

- `functions/memes/secrets.js`（勿提交 git）或云函数环境变量：`FUSE_BEAD_API_TOKEN`
- 可选：`FUSE_BEAD_ORIGIN`、`FUSE_BEAD_HOST`、`FUSE_BEAD_TLS_INSECURE`

## 版本

部署成功后 `fuseBeadHealth` 的 `handler` 应为 **`fuse-bead-18`**。

`getJob` / `fetchBeadSheet` 会在云端从下游 URL 下载并写入云存储。
