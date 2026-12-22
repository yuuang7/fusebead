# fuseBeadPy 云函数

与 **fishes** `app/instruments/fuse_bead` 同源算图（Python + NumPy + Pillow）。  
由 `memes` 在 `bead_engine=local` 时通过 `cloud.callFunction` 调用。

## 同步 fishes 源码

```bash
chmod +x scripts/vendor-fuse-bead-py.sh
./scripts/vendor-fuse-bead-py.sh
# 或 FISHES_ROOT=/path/to/fishes ./scripts/vendor-fuse-bead-py.sh
```

## 部署

1. 先执行上面的 vendor 脚本（提交前务必跑一次，否则云端缺 `app/instruments/fuse_bead`）。
2. **若已有 `fuseBeadPy` 且状态为 CreateFailed**：必须先删除再重建（见下节）。
3. 微信开发者工具 → 右键 `functions/fuseBeadPy` → **上传并部署：云端安装依赖**。
4. 云开发控制台 → **执行方法** `index.main`（或 `index.main_handler`）· 超时 **300s** · 内存 **1024MB**。
5. 部署 `memes`（`fuse-bead-22+` 会调用本函数）。

### `CreateFailed` / `UpdateFunctionCode` 无法更新

第一次创建失败后函数处于 **CreateFailed**，**不能**再点「更新代码」，只能：

1. 云开发控制台 → 云函数 → **`fuseBeadPy` → 删除**
2. 确认 `functions/fuseBeadPy/index.py` 在函数目录根下（zip 根目录即 `index.py`，不要多包一层父文件夹）
3. 重新 **上传并部署：云端安装依赖**，等 numpy/Pillow 装完（1–3 分钟）
4. 状态变为 **Active** 后再改配置或更新代码

常见失败：执行方法写错、pip 装依赖失败、代码包过大。依赖已限制 `numpy<2`。仍失败时看该函数**创建/部署日志**里的具体报错。

若控制台**没有 Python 运行时**可选，说明当前环境不支持 Python 云函数，请关闭「云内 Python 算图」，改用 HTTP 下游。

## 入参（memes 传入）

- `image_url`：云存储临时 HTTPS 链接  
- `fuseBeadParams`：与下游 API 一致的网格/色数等

## 返回

- `ok: true` → `sheet_base64` + `meta`（memes 上传云存储）
