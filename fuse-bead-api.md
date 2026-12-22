# 拼豆图纸生成 API

将图片转换为拼豆施工图纸（色号网格、采购清单、预览图等）。算法在服务端本地执行（Pillow + NumPy），**不调用大模型**。

**部署地址：** 将下文 `{ORIGIN}` 替换为你的拼豆 API HTTPS 根地址（例如 `https://api.example.com`）。

**按 IP 直连时：** 需在请求头设置正确的 `Host`，且证书可能需跳过域名校验（等价 `curl -k`）；具体值写在 `functions/memes/secrets.js` 的 `FUSE_BEAD_ORIGIN` / `FUSE_BEAD_HOST`。

| 项 | 值 |
|----|-----|
| API 根路径 | `{ORIGIN}/api/v1` |
| 拼豆模块 | `{ORIGIN}/api/v1/instruments/fuse-bead` |

---

## 1. 鉴权

所有拼豆接口均需登录态，请求头：

```http
Authorization: Bearer <access_token>
```

### 1.1 账号登录（JWT）

```http
POST {ORIGIN}/api/v1/auth/login
Content-Type: application/json

{
  "email": "your@email.com",
  "password": "your-password"
}
```

响应：

```json
{
  "access_token": "eyJhbGciOiJIUzI1NiIs...",
  "token_type": "bearer",
  "user": { }
}
```

后续请求使用 `access_token`。

### 1.2 固定 API Token（可选）

若服务端配置了环境变量 `API_TOKEN`，可用：

```http
Authorization: Bearer <API_TOKEN>
```

说明见 [api-token-chat.md](./api-token-chat.md)。未配置时仅支持 JWT。

---

## 2. 调用流程

```
登录 / 配置 Token
    →（可选）GET /meta
    → POST /convert/json 或 /convert
    → 若 async_enabled 且 sync=false：轮询 GET /tasks/{task_id}
    → 使用 result.images_base64 或下载 /files/{job_id}/...
```

| 模式 | 条件 | 行为 |
|------|------|------|
| 异步（默认） | Redis + RabbitMQ 已配置，且 `sync=false` | 立即返回 `task_id`，Worker 后台算图 |
| 同步 | `sync=true` 或未开异步 | HTTP 阻塞至生成完成，直接返回完整 `result` |

---

## 3. 接口列表

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/instruments/fuse-bead/meta` | 默认参数、色卡、网格范围、是否异步 |
| POST | `/instruments/fuse-bead/upload-image` | 上传图片到用户目录（可选） |
| POST | `/instruments/fuse-bead/convert` | `multipart/form-data` |
| POST | `/instruments/fuse-bead/convert/json` | **JSON + image_url**（外链图推荐） |
| GET | `/instruments/fuse-bead/tasks/{task_id}` | 异步任务状态与结果 |
| GET | `/instruments/fuse-bead/files/{job_id}/{filename}` | 下载 PNG / CSV / JSON |

完整 URL 示例：`GET https://api.example.com/api/v1/instruments/fuse-bead/meta`

---

## 4. GET `/meta`

查询可选参数与默认值。

```bash
curl -s "{ORIGIN}/api/v1/instruments/fuse-bead/meta" \
  -H "Authorization: Bearer $TOKEN"
```

### 主要响应字段

| 字段 | 说明 |
|------|------|
| `min_grid` / `max_grid` | 网格边长 **16–128** |
| `grid_sizes` | 推荐快捷尺寸：32, 48, 64, 80, 96, 128 |
| `min_colors` / `max_color_count` | 色数范围 |
| `min_merge_delta_e` / `max_merge_delta_e` | 色差合并 ΔE：**0–12** |
| `palette_catalogs` | 色卡列表（`id`, `label`） |
| `bead_specs` | 拼豆规格，如 `midi_5mm`, `mini_2_6mm` |
| `async_enabled` | 是否默认走异步队列 |
| `input_sources` | `file` / `image_url` / `source_path` |
| `defaults` | 服务端默认：`grid 64×64`, `max_colors 24`, `merge_delta_e 8` 等 |

### 色卡 ID（`palette_catalog`）

| ID | 展示名 | 色号数量 | 说明 |
|----|--------|----------|------|
| `mard-221` | MARD 221 色 | 221 | 默认；国内常用，色号如 H2、A5、F12 |
| `mard-291` | MARD 扩展色卡 | 291 | MARD 291 色版，色系更全 |
| `artkal-m221` | Artkal M 系列 | 220 | Artkal 官方 5mm（Midi），色号如 MA1 |
| `artkal-c197` | Artkal C 系列 | 188 | Artkal 官方 2.6mm（Mini），色号如 CA1 |
| `coco-291` | COCO 色卡 | 291 | COCO / 可可类平价色卡 |

### 拼豆规格（`bead_spec`）

| ID | 说明 | 单颗边长 | 分板参考（单块底板） |
|----|------|----------|----------------------|
| `midi_5mm` | 5mm 标准豆（Midi） | 5.0 mm | 29×29 格/块 |
| `mini_2_6mm` | 2.6mm 迷你豆（Mini） | 2.6 mm | 57×57 格/块 |

---

## 5. POST `/convert/json`（图片 URL，推荐）

**Content-Type:** `application/json`

### 请求体

| 字段 | 类型 | 必填 | 默认 | 说明 |
|------|------|------|------|------|
| `image_url` | string | **是** | — | `http://` 或 `https://`，服务端下载，≤ 15MB |
| `grid_width` | int | 否 | 64 | 16–128 |
| `grid_height` | int | 否 | 64 | 16–128 |
| `max_colors` | int | 否 | 24 | 2–96 |
| `bead_spec` | string | 否 | `midi_5mm` | 拼豆规格 |
| `palette_catalog` | string | 否 | `mard-221` | 色卡 ID |
| `remove_background` | bool | 否 | `false` | 自动抠背景（可能裁切边缘） |
| `draw_codes` | bool | 否 | `true` | 格内标注色号 |
| `merge_delta_e` | float | 否 | `8.0` | 全图色卡 ΔE 合并，越大色种越少 |
| `sync` | bool | 否 | `false` | `true` 同步等待结果 |

### 示例

```bash
curl -s -X POST "{ORIGIN}/api/v1/instruments/fuse-bead/convert/json" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "image_url": "https://example.com/photo.png",
    "grid_width": 64,
    "grid_height": 64,
    "max_colors": 24,
    "merge_delta_e": 8,
    "sync": true
  }'
```

---

## 6. POST `/convert`（multipart 表单）

**Content-Type:** `multipart/form-data`

### 图片来源（三选一，不可混用）

| 字段 | 说明 |
|------|------|
| `file` | 本地上传 |
| `image_url` 或 `url` | 图片链接 |
| `source_path` | `upload-image` 返回的服务端路径 |

### 其它表单字段

与 JSON 接口相同：`grid_width`, `grid_height`, `max_colors`, `bead_spec`, `palette_catalog`, `remove_background`, `draw_codes`, `merge_delta_e`, `sync`

### 本地上传示例

```bash
curl -s -X POST "{ORIGIN}/api/v1/instruments/fuse-bead/convert" \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@./photo.png" \
  -F "grid_width=64" \
  -F "grid_height=64" \
  -F "sync=true"
```

### URL 表单示例

```bash
curl -s -X POST "{ORIGIN}/api/v1/instruments/fuse-bead/convert" \
  -H "Authorization: Bearer $TOKEN" \
  -F "image_url=https://example.com/photo.png" \
  -F "grid_width=64" \
  -F "grid_height=64"
```

---

## 7. 响应结构

### 7.1 同步成功 — 完整结果

`sync=true` 或未启用异步时，返回对象类型 **FuseBeadConvertResponse**。

| 字段 | 说明 |
|------|------|
| `job_id` | 作业 ID，用于下载文件 |
| `grid_width` / `grid_height` | 网格格数 |
| `color_count` | 实际用色数 |
| `total_beads` | 总豆数 |
| `palette[]` | 色号、用量、占比、建议采购量 `purchase` |
| `boards[]` | 分板信息 |
| `tips[]` | 制作建议 |
| `physical_size_mm` | `[宽mm, 高mm]` |
| `mean_delta_e` / `max_delta_e` | 与原图色差统计 |
| `sheet_url` … `source_url` | 产物相对路径（见下节拼完整 URL） |
| **`images_base64`** | PNG 纯 Base64（无 `data:` 前缀） |
| `message` | 摘要文案 |

#### `images_base64` 键名

| 键 | 产物 |
|----|------|
| `sheet` | 施工图（坐标轴 + 色号 + 图例） |
| `pattern` | 纯色像素图 |
| `pattern_labeled` | 带色号网格 |
| `bead_preview` | 圆点预览 |
| `legend` | 色卡图例 |
| `source` | 预处理后整图 |

展示示例：

```html
<img src="data:image/png;base64,{images_base64.sheet}" />
```

#### `palette[]` 单项示例

```json
{
  "index": 0,
  "code": "H2",
  "name": "深红",
  "hex": "#C84848",
  "rgb": [200, 72, 72],
  "count": 120,
  "percent": 12.5,
  "purchase": 130
}
```

### 7.2 异步入队

启用异步且 `sync=false` 时：

```json
{
  "task_id": "64位十六进制",
  "status": "queued",
  "poll_url": "/api/v1/instruments/fuse-bead/tasks/{task_id}",
  "queue_position": 3,
  "estimated_wait_sec": 12.5,
  "message": "任务已入队，正在排队生成拼豆图纸…"
}
```

---

## 8. GET `/tasks/{task_id}`

查询异步任务（仅创建该任务的用户可访问）。

```bash
curl -s "{ORIGIN}/api/v1/instruments/fuse-bead/tasks/{task_id}" \
  -H "Authorization: Bearer $TOKEN"
```

### `status` 取值

| 值 | 含义 |
|----|------|
| `queued` | 排队中 |
| `processing` | 生成中 |
| `done` | 成功，`result` 为完整转换结果 |
| `failed` | 失败，查看 `error` |

### 成功响应（节选）

```json
{
  "task_id": "...",
  "status": "done",
  "error": "",
  "queue_position": 0,
  "estimated_wait_sec": 0,
  "result": {
    "job_id": "...",
    "images_base64": { "sheet": "iVBORw0KGgo..." },
    "sheet_url": "/api/v1/instruments/fuse-bead/files/.../sheet.png"
  }
}
```

**轮询建议：** 间隔 1–2 秒，总超时建议 10–15 分钟（大网格更久）。

---

## 9. GET `/files/{job_id}/{filename}`

下载二进制产物（需鉴权）。

```bash
curl -s -o sheet.png \
  "{ORIGIN}/api/v1/instruments/fuse-bead/files/{job_id}/sheet.png" \
  -H "Authorization: Bearer $TOKEN"
```

### 允许的 `filename`

| 文件名 | 类型 |
|--------|------|
| `sheet.png` | 施工图 |
| `pattern.png` | 像素图 |
| `pattern_labeled.png` | 带色号网格 |
| `bead_preview.png` | 圆点预览 |
| `legend.png` | 图例 |
| `source.png` | 预处理原图 |
| `shopping_list.csv` | 采购清单 |
| `grid.json` | 数据矩阵 + 设置 + `images_base64` |

约束：`job_id` 仅字母数字，长度 ≤ 64（与响应中 `job_id` / 异步 `task_id` 一致）。

响应中的 `*_url` 为相对路径，完整地址：

```text
{ORIGIN} + sheet_url
```

例：`https://api.example.com/api/v1/instruments/fuse-bead/files/abc123/sheet.png`

---

## 10. POST `/upload-image`（可选）

```bash
curl -s -X POST "{ORIGIN}/api/v1/instruments/fuse-bead/upload-image" \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@photo.png"
```

响应：

```json
{
  "path": "/app/output/...",
  "filename": "xxx.png",
  "size": 12345
}
```

随后在 `/convert` 中传 `source_path=<path>`（勿与 `file` / `image_url` 同时使用）。

---

## 11. 错误码

| HTTP | 常见原因 |
|------|----------|
| 401 | 未登录或 Token 无效 |
| 400 | 参数错误、未提供图片来源、多种来源混用、URL 无法下载 |
| 404 | 任务或文件不存在 |
| 503 | 队列已满、Redis/RabbitMQ 不可用 |
| 500 | 服务端生成异常 |

错误体示例：

```json
{ "detail": "图片链接须以 http:// 或 https:// 开头" }
```

---

## 12. 完整脚本示例（URL + 异步 + 轮询）

将 `{ORIGIN}`、`email`、`password` 替换为实际值。

```bash
ORIGIN="https://api.example.com"

TOKEN=$(curl -s -X POST "$ORIGIN/api/v1/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"email":"you@example.com","password":"your-password"}' \
  | jq -r .access_token)

TASK=$(curl -s -X POST "$ORIGIN/api/v1/instruments/fuse-bead/convert/json" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "image_url": "https://example.com/photo.png",
    "grid_width": 64,
    "grid_height": 64,
    "max_colors": 24
  }')

TASK_ID=$(echo "$TASK" | jq -r .task_id)
echo "task_id=$TASK_ID"

while true; do
  BODY=$(curl -s "$ORIGIN/api/v1/instruments/fuse-bead/tasks/$TASK_ID" \
    -H "Authorization: Bearer $TOKEN")
  STATUS=$(echo "$BODY" | jq -r .status)
  echo "status=$STATUS"
  if [ "$STATUS" = "done" ]; then
    echo "$BODY" | jq '.result | {job_id, color_count, total_beads, message}'
    break
  fi
  if [ "$STATUS" = "failed" ]; then
    echo "$BODY" | jq -r .error
    exit 1
  fi
  sleep 2
done
```

---

## 13. 服务端部署要点

### 13.1 异步队列

环境变量（示例）：

```env
REDIS_URL=redis://...
RABBITMQ_URL=amqp://...
FUSE_BEAD_CONVERT_ASYNC=true
FUSE_BEAD_WORKER_CONCURRENCY=2
FUSE_BEAD_GLOBAL_CONCURRENCY=3
FUSE_BEAD_MAX_QUEUED=200
```

启动 Worker：

```bash
python scripts/run_fuse_bead_worker.py
```

或 Docker Compose 服务 `fuse-bead-worker`。

未配置 Redis/RabbitMQ 时，请对每次请求使用 **`sync: true`**。

### 13.2 外链图片

- 服务端需能访问 `image_url` 指向的地址。
- 下载经 SSRF 防护，内网地址可能被拒。
- 防盗链图床可能返回 400。

### 13.3 性能与体积

- 128×128 网格生成较慢；异步队列可积压大量任务，**并行算力**由 Worker 并发配置限制。
- `images_base64` 体积较大，集成时可优先用 `*_url` 按需下载。

---

## 14. OpenAPI

若生产环境开启 Swagger，可访问：

- `{ORIGIN}/docs`
- `{ORIGIN}/redoc`

在 **instruments-fuse-bead** 标签下查看 schema 与在线调试。

---

## 15. 相关代码路径

| 模块 | 路径 |
|------|------|
| HTTP 路由 | `app/api/instruments/fuse_bead.py` |
| 业务与入参解析 | `app/instruments/fuse_bead/service.py`, `input_loader.py` |
| 异步任务 | `app/services/fuse_bead_task_service.py`, `app/messaging/fuse_bead_queue.py` |
| Worker | `app/workers/fuse_bead_worker.py`, `scripts/run_fuse_bead_worker.py` |
| 前端页面 | `frontend/src/pages/FuseBeadInstrumentPage.tsx` |
