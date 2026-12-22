# 拼豆图纸

把一张图片转成拼豆施工图：逐格色号、辅助线、用量和采购清单。

网页版：[https://yuuang7.github.io/fusebead/](https://yuuang7.github.io/fusebead/)  
打开后在浏览器里用 Python 引擎出图，图片不会上传到服务器。

## 微信小程序

微信扫一扫，打开小程序「拼豆图纸吖」：

<p align="center">
  <img src="./docs/miniprogram-qr.png" alt="拼豆图纸吖 小程序码" width="240" />
</p>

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
| `docs/` | 在线网页（浏览器内运行 Python） |
| `requirements.txt` | NumPy、Pillow |

微信小程序和云函数代码留在开发者本机，不进入本仓库。

## 请作者喝杯咖啡

如果这个工具帮到了你，欢迎请作者喝杯咖啡。

<p align="center">
  <img src="./docs/coffee-wechat.jpg" alt="微信赞赏码" width="260" />
</p>

## 协议

[Apache-2.0](LICENSE)
