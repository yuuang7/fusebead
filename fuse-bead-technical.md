# 拼豆图纸生成 — 技术说明与 JavaScript 实现指南

本文描述 **Fishes 拼豆算图内核** 的设计与数据流，便于阅读源码或用 **JavaScript/TypeScript** 做等价实现。  
对外 HTTP 契约见 [fuse-bead-api.md](./fuse-bead-api.md)。

---

## 1. 系统分层（总览）

拼豆功能分两层，不要混在一起理解：

| 层级 | 职责 | 技术栈 |
|------|------|--------|
| **算图内核** | 读图 → 网格 → 量化 → 出 PNG/CSV/JSON | Python：`processor` + NumPy + Pillow |
| **服务编排** | 鉴权、入队、Redis 状态、MQ、文件下载、TTL | FastAPI + Redis + RabbitMQ + Worker |

算图本身 **不调用大模型**；Worker 只是「收到 MQ 消息后调用 `process_fuse_bead_image`」。

```mermaid
flowchart LR
  subgraph api [API]
    A[POST /convert] --> B{async?}
    B -->|是| C[Redis + MQ]
    B -->|sync=true| D[process_fuse_bead_image]
  end
  subgraph worker [fuse-bead-worker]
    C --> E[消费 MQ]
    E --> F[CPU 全局限流 Gate]
    F --> D
  end
  D --> G[output/fuse_bead/...]
  G --> H[GET /files/...]
```

**源码根目录：** `app/instruments/fuse_bead/`

---

## 2. 算图流水线（核心）

入口函数：`process_fuse_bead_image(source, out_dir, options)`（`processor.py`）。

### 2.1 阶段一览

```
┌─────────────┐   ┌──────────────┐   ┌─────────────┐   ┌──────────────┐   ┌─────────────┐
│ 1. 载入预处理 │ → │ 2. 铺格采样   │ → │ 3. 色号量化   │ → │ 4. 报表与分板  │ → │ 5. 渲染出图   │
│ segmentation│   │ build_cell_  │   │ quantize_   │   │ report.py    │   │ render.py    │
│ + 锐化可选   │   │ grid         │   │ cells       │   │              │   │              │
└─────────────┘   └──────────────┘   └─────────────┘   └──────────────┘   └─────────────┘
```

### 2.2 阶段说明

#### 阶段 1：载入与主体（`segmentation.py`）

| 步骤 | 说明 |
|------|------|
| 读图 | 支持 bytes/路径；`EXIF` 方向校正 |
| `remove_background=false`（默认） | 整图参与铺格，不裁切 |
| `remove_background=true` | 四边种子 + 色差泛洪抠背景；失败则保留整图并写 `note` |
| 锐化 | `sharpen_amount > 0` 时对 RGB 做 UnsharpMask |
| 输出 | `source.png`（RGBA 预览） |

数据结构 **`SubjectExtraction`**：

- `rgb`: `(H, W, 3)` uint8  
- `alpha`: `(H, W)` float32，0–1  
- `removed_background`, `coverage`, `note`

#### 阶段 2：铺格采样（`quantize.build_cell_grid`）

把原图映射到用户指定的 **`grid_width × grid_height`** 格子。

| 概念 | 含义 |
|------|------|
| **一格 = 一颗豆** | 与 5mm / 2.6mm 规格无关；规格只影响 mm 尺寸与分板 |
| `map_full_image=true`（默认） | 整图拉伸铺满内区（仅 `margin_cells` 留白） |
| `map_full_image=false` | 等比居中，按 `coverage_threshold` 决定格是否有效 |
| 采样 | 默认 `area_mean`：每格 supersample 后 **截尾均值**；可选 `dominant` 主色投票 |
| 重采样 | Lanczos；supersample 约 `4–16`，与格数自适应 |

输出 **`CellGrid`**：

- `rgb`: `(cells_h, cells_w, 3)` 每格代表色  
- `mask`: 哪些格参与量化（无效格后续 label = -1）  
- `subject_cells`, `offset`: 主体占用的格宽高与偏移  

#### 阶段 3：色号量化（`quantize.quantize_cells` + `palette.py`）

在 **色卡 JSON**（`data/*.json`）限定的离散色号里选 **`max_colors`** 种，给每格一个 palette 下标。

**顺序（与注释一致，勿随意调换）：**

1. 有效格 RGB → Lab  
2. **`select_palette_indices`**：在色卡上做受限选色（贪心 + 覆盖代价，默认色差 **CIEDE2000**）  
3. **`_drop_rare_colors`**：去掉用量过少的色  
4. **`_fill_palette_to_budget`**：若不足 `max_colors`，从色卡补色  
5. **`_smooth_labels`**：邻域投票匀色；**`merge_delta_e`** 控制平坦区合并强度（越大越「整片同色」）  
6. **`_remove_small_regions`**：去掉过小孤立区域  
7. 再次 drop rare + prune  

输出 **`QuantizedGrid`**：

- `labels`: `(H, W)` int32，**-1 = 留白格**  
- `palette`: 本图实际用到的 `BeadColor` 列表  
- `counts`, `mean_delta_e`, `max_delta_e`, `stats`

色彩科学在 **`palette.py`**：`srgb_to_lab` / `lab_to_srgb`、**CIEDE2000**、`delta_e_matrix`（分块，防 OOM）。

#### 阶段 4：报表（`report.py`）

| 函数 | 产出 |
|------|------|
| `build_color_rows` | 色号、用量、占比、`purchase`（含 `spare_ratio` 备豆） |
| `build_boards` | 按 `bead_spec.board_cells`（29 或 57）切分底板矩形 |
| `confusable_pairs` | 易混色对（给 tips） |
| `build_tips` | 制作建议文案 |
| `build_shopping_csv` | 采购清单 |

**`bead_spec`**（`specs.py`）在此阶段主要影响：

- `physical_size_mm = 格数 × bead_mm`  
- 分板格数、施工图红色虚线间隔  

**不改变** `labels` 矩阵内容（同色卡、同网格时）。

#### 阶段 5：渲染（`render.py`）

| 文件 | 函数 | 内容 |
|------|------|------|
| `sheet.png` | `render_construction_pair` | 坐标轴、每 10 格加粗、格内色号、分板红线、图例、tips |
| `pattern_labeled.png` | 同上 | 仅网格+色号，无图例 |
| `pattern.png` | `render_pattern_image` | 纯色块，无字 |
| `bead_preview.png` | `render_bead_preview` | 圆点间隙模拟真豆 |
| `legend.png` | `render_legend_image` | 色块 + 用量 + 采购量 |

字体：内置 **文泉驿微米黑**（`fonts/`），避免 Worker 环境缺中文字形。

最后写入 **`grid.json`**（色号矩阵、palette、boards、settings、stats；**不含**内嵌图片）。

---

## 3. 用户可见参数（`FuseBeadProcessOptions`）

前端/API 常改项：

| 参数 | 默认 | 作用 |
|------|------|------|
| `grid_width` / `grid_height` | 64 | 16–128；**决定豆数** |
| `max_colors` | 24 | 2–96，且 ≤ 色卡总数 |
| `palette_catalog` | `mard-221` | 见 `palette_catalog.py` |
| `bead_spec` | `midi_5mm` | `midi_5mm` / `mini_2_6mm` |
| `remove_background` | false | 抠图 |
| `draw_codes` | true | 格内标注色号 |
| `merge_delta_e` | 5.0 | 0–12，局部匀色 |

其余（`smooth_passes`、`sample_mode`、`color_metric` 等）有默认值，测试或高级客户端可覆盖。

---

## 4. 色卡数据

- 路径：`app/instruments/fuse_bead/data/*.json`  
- Schema：`{ "id", "title", "count", "colors": [{ "code", "rgb", "group" }, ...] }`  
- 加载：`get_catalog(catalog_id)` → `BeadCatalog`（颜色列表 + Lab 缓存）

JS 实现时：**直接 `import` 同一份 JSON**（复制到 Node/前端 `assets/`），保证色号一致。

---

## 5. 异步服务（摘要）

与算图无关，但部署必知：

- 任务状态 Redis key：`fuse_bead_task_key(task_id)`，TTL 默认 **300s**  
- Worker：`job_id === task_id`  
- 产物目录 TTL + 定时清理：`output_cleanup.py`、`fuse_bead_output_retention_service.py`  
- 并发：`FUSE_BEAD_GLOBAL_CONCURRENCY`（默认 4）限制**同时算图**数  

细节见 [fuse-bead-api.md](./fuse-bead-api.md) 与 `app/workers/fuse_bead_gate.py`。

---

## 6. 用 JavaScript 实现（指南）

**本仓库（w-memes）已落地：** `functions/memes/fuseBeadLocal/`，行为与参数默认值对齐同机 fishes 工程：

- Python 参考路径：`PycharmProjects/fishes/app/instruments/fuse_bead/`（`processor.py`、`quantize.py`、`palette.py`、`render.py`、`report.py`、`specs.py`、`palette_catalog.py`）
- 色卡 JSON 自 fishes `data/` 复制到 `fuseBeadLocal/data/`
- 云函数开关：`FUSE_BEAD_ENGINE=local|remote` 或小程序 `bead_engine` 参数

**`fuse-bead-23` 起** `fuseBeadLocal` 已补齐：Lanczos3 铺格、`_local_harmonize_labels`、抠图泛洪、`remove_small_regions`、JPEG EXIF 方向。施工图仍为简化 `render`（单张 sheet）；多 PNG / 中文字体与下游可能略有像素差。

---

目标：**与 Python 输出可对比**（同一输入 → 同一 `labels` / 相近 ΔE），而非「随便画一张像素图」。

### 6.1 推荐技术选型

| Python 模块 | Node.js 建议 | 浏览器建议 |
|-------------|--------------|------------|
| Pillow 读图/缩放/画图 | **sharp**（resize、PNG）+ **@napi-rs/canvas** 或 **skia-canvas** 画网格与文字 | **Canvas 2D** + `createImageBitmap`；大图慎用 |
| NumPy 矩阵运算 | **typed arrays** + 自写循环；或 **ndarray**（`scijs`）轻量版 | 同上；重计算放 **Web Worker** |
| CIEDE2000 | 包如 **`culori`**（部分 ΔE）或 port `palette.py` 公式 | 同左 |
| 连通域 / Union-Find | 与 `segmentation.connected_regions` 同算法即可 | 同左 |

**不建议**：仅用 `jimp` 逐像素处理 128×128×supersample 全图（慢且难对齐 Lanczos）。

### 6.2 建议的 TS/JS 包结构（与 Python 一一对应）

```
fuse-bead-js/
  src/
    specs.ts           ← specs.py
    paletteCatalog.ts  ← palette_catalog.py（读 JSON）
    palette.ts         ← palette.py（Lab、ΔE2000、select_palette_indices）
    segmentation.ts    ← segmentation.py
    quantize.ts        ← quantize.py（build_cell_grid、quantize_cells）
    report.ts          ← report.py
    render.ts          ← render.py（或拆 sheet / legend）
    processor.ts       ← processor.py 主流程
    types.ts           ← CellGrid、QuantizedGrid、Options
  data/                ← 复制 mard_221.json 等
```

对外暴露：

```ts
export async function processFuseBeadImage(
  input: Buffer | string, // 路径或二进制
  outDir: string,
  options: FuseBeadProcessOptions,
): Promise<FuseBeadProcessResult>;
```

### 6.3 实现顺序（降低返工）

按依赖顺序 port，每步加 **黄金样例测试**（与 Python 同图同参对比 `labels` 或 PNG hash）：

1. **`palette.ts`** — `srgb_to_lab`、`ciede2000`、`delta_e_matrix`（先对单色/双色单元测试）  
2. **`paletteCatalog.ts`** — 加载 JSON，预计算 `Float32Array` Lab 表  
3. **`segmentation.ts`** — 可先实现 `remove_background=false` 直通整图 alpha=1  
4. **`quantize.ts`** — `build_cell_grid` → `quantize_cells`（最费时，优先对齐采样与 `select_palette_indices`）  
5. **`report.ts`** — 纯数据，易测  
6. **`render.ts`** — 最后做；允许 PNG 像素有 1–2 级抗锯齿差异，但 `grid.json` 的 `code_matrix` 应一致  
7. **`processor.ts`** — 串起来写文件  

### 6.4 关键对齐点（易踩坑）

| 点 | Python 行为 | JS 要对齐 |
|----|-------------|-----------|
| 缩放 | `Image.Resampling.LANCZOS` | sharp `kernel: lanczos3` |
| 整图模式 | 透明叠白底再采样 | 同逻辑，勿 premultiply 压暗 |
| 每格颜色 | 默认截尾均值 `area_mean` | 同一 supersample 分块公式 |
| 选色 | CIEDE2000 + `cover_cost` lab76 | 复制 `select_palette_indices` 与 `_PaletteState` 逻辑 |
| 匀色 | `_smooth_labels` + `merge_delta_e` | 参数名与默认值一致（processor 传入的 `smooth_passes` 等） |
| 留白 | `labels === -1` | 渲染时空格或背景色 |
| 中文施工图 | 文泉驿 TTF | Node 注册同字体；浏览器用 `FontFace` |

### 6.5 最小伪代码（主流程）

```ts
async function processFuseBeadImage(input: Buffer, outDir: string, opts: Options) {
  const catalog = loadCatalog(opts.paletteCatalog);
  const spec = getBeadSpec(opts.beadSpec);
  validate(opts);

  const image = await decodeImage(input); // sharp
  const subject = extractSubject(image, opts);
  const sharpened = maybeSharpen(subject, opts.sharpenAmount);

  await writePng(join(outDir, "source.png"), toRgba(sharpened));

  const grid = buildCellGrid(sharpened, {
    cellsW: opts.gridWidth,
    cellsH: opts.gridHeight,
    marginCells: opts.marginCells,
    sampleMode: opts.sampleMode,
    mapFullImage: opts.mapFullImage && !opts.removeBackground,
  });

  const quantized = quantizeCells(grid, catalog, {
    maxColors: opts.maxColors,
    metric: opts.colorMetric,
    mergeDeltaE: opts.mergeDeltaE,
    // ... 其余与 Python 默认一致
  });

  const rows = buildColorRows(quantized.palette, quantized.counts, opts.spareRatio);
  const boards = buildBoards(opts.gridWidth, opts.gridHeight, spec.boardCells);
  const tips = buildTips(/* ... */);

  const legend = renderLegend(rows);
  const { sheet, patternLabeled } = renderConstructionPair(quantized.labels, quantized.palette, {
    boardCells: opts.drawBoardLines ? spec.boardCells : 0,
    headerLines: buildHeaderLines(opts, spec, catalog, quantized),
    legendImg: legend,
    tips,
  });
  const pattern = renderPattern(quantized.labels, quantized.palette);
  const preview = renderBeadPreview(quantized.labels, quantized.palette);

  await writeAllPngsAndJson(outDir, { sheet, pattern, /* ... */ });
  return buildResult(quantized, spec, rows, boards, tips);
}
```

### 6.6 如何验证「效果没变差」

1. 固定测试图（人像 / 卡通 / 透明 PNG）+ 参数 `64×64, max_colors=24, mard-221`。  
2. Python 跑一遍导出 `grid.json`；JS 跑一遍对比：  
   - `code_matrix` 一致率或逐格 ΔE  
   - `palette` 长度、`total_beads`  
3. 目视对比 `pattern.png`（允许渲染字体抗锯齿差异）。  

### 6.7 与现有 Fishes 服务集成方式

| 方案 | 说明 |
|------|------|
| **A. 保持 Python Worker** | 零风险，仅维护现状 |
| **B. 独立 Node Worker** | 新进程消费同一 MQ 队列，消息格式不变；需约定 `result` JSON 字段与文件命名一致 |
| **C. 纯前端生成** | 不调后端算图；适合小图 demo，与当前 API 产品形态不同 |

MQ payload 字段见 `fuse_bead_task_service.submit`（`task_id`, `user_id`, `input_path`, `options` JSON）。

---

## 7. 模块索引（Python）

| 文件 | 职责 |
|------|------|
| `processor.py` | 主流程、参数校验、写产物 |
| `quantize.py` | 铺格、量化、匀色、清碎块 |
| `palette.py` | Lab、CIEDE2000、选色、k-means 相关 |
| `palette_catalog.py` | 色卡 JSON 注册表 |
| `segmentation.py` | 抠图、连通域 |
| `render.py` | 全部 PNG 渲染 |
| `report.py` | 分板、CSV、tips、易混色 |
| `specs.py` | 豆子规格与底板格数 |
| `service.py` | HTTP 层编排、异步入队 |
| `input_loader.py` | URL/上传路径解析 |

---

## 8. 相关文档

- [fuse-bead-api.md](./fuse-bead-api.md) — 鉴权、接口、轮询、下载、部署环境变量  
- OpenAPI：`/docs` → `instruments-fuse-bead`  

---