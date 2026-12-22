# 拼豆图纸 · Python 算图引擎

本地把图片转成拼豆施工图：逐格色号、辅助线、用量与采购清单。算法与 fishes 项目 `app/instruments/fuse_bead` 同源。

本公开仓库**只包含 Python 算图代码**。微信小程序、云函数 JS、网页 Demo 留在开发者本机，不进入本仓库。

## 安装

```bash
python3 -m pip install -r requirements.txt
```

## 用法

```bash
python3 convert.py path/to/photo.jpg -o out --grid 52 --colors 24 --catalog mard-221
```

`--grid` 是最长边格子数，另一边按原图比例自适应。若同时给出 `--width` 和 `--height`，则按指定宽高出图。

输出目录里会有 `sheet.png`（施工图）、`grid.json`、`shopping_list.csv` 等。

## 目录

| 路径 | 说明 |
|------|------|
| `convert.py` | 命令行入口 |
| `app/instruments/fuse_bead/` | 算图、量化、渲染、色卡 |
| `requirements.txt` | NumPy、Pillow |

## 协议

[Apache-2.0](LICENSE)
