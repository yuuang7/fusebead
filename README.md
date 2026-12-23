# 拼豆图纸

把一张图片转成拼豆施工图：逐格色号、辅助线、用量和采购清单。

网页版：[https://yuuang7.github.io/fusebead/](https://yuuang7.github.io/fusebead/)  
打开后在浏览器里用 Python 引擎出图，图片不会上传到服务器。

## 寻找硬件厂商合作

希望找到智能拼豆板硬件厂商合作。我可以提供本仓库的蓝牙对接协议，供厂商按文档开发新板；也可以支持按厂商现成的蓝牙协议做软件对接。

本协议文档个人使用免费，商用需要授权。

联系微信：`yy201000000000`  
加好友请备注：`github`

协议文档：[protocol/README.md](protocol/README.md)  
参考代码：[protocol/ref/README.md](protocol/ref/README.md)

## 微信小程序

微信扫一扫，打开小程序「拼豆图纸吖」：

<p align="center">
  <img src="./docs/miniprogram-qr.png" alt="拼豆图纸吖 小程序码" width="240" />
</p>

## 安装

需要 Python 3.9 或更高版本。

从 GitHub 安装：

```bash
npm install -g github:yuuang7/fusebead
```

从 npm 安装：

```bash
npm install -g fusebead
```

也可以只安装 Python 依赖：

```bash
python3 -m pip install -r requirements.txt
```

## 用法

```bash
fusebead path/to/photo.jpg -o out --grid 52 --colors 24 --catalog mard-221
```

未全局安装时：

```bash
npx fusebead path/to/photo.jpg -o out --grid 52 --colors 24 --catalog mard-221
```

也可以直接运行 Python：

```bash
python3 convert.py path/to/photo.jpg -o out --grid 52 --colors 24 --catalog mard-221
```

`--grid` 是最长边格子数，另一边按原图比例自适应。若同时给出 `--width` 和 `--height`，则按指定宽高出图。

输出目录里会有 `sheet.png`（施工图）、`grid.json`、`shopping_list.csv` 等。

## 目录

| 路径 | 说明 |
|------|------|
| `convert.py` | 命令行入口 |
| `package.json` | npm 包入口 |
| `bin/` | npm 命令行封装 |
| `app/instruments/fuse_bead/` | 算图、量化、渲染、色卡 |
| `docs/` | 在线网页（浏览器内运行 Python） |
| `protocol/` | 智能拼豆板蓝牙协议，供硬件厂商实现 |
| `protocol/ref/` | 协议参考代码：电脑 Python 示例和 ESP32 最小固件 |
| `requirements.txt` | NumPy、Pillow |

微信小程序和云函数代码留在开发者本机，不进入本仓库。
智能拼豆板协议见 [protocol/README.md](protocol/README.md)。这套协议用于按文档新做的板子。现成板子如果使用其他蓝牙协议，可以通过合作另行对接。

## 请作者喝杯咖啡

如果这个工具帮到了你，欢迎请作者喝杯咖啡。

<p align="center">
  <img src="./docs/coffee-wechat.jpg" alt="微信赞赏码" width="260" />
</p>

## 协议

算图软件和网页使用 [Apache-2.0](LICENSE) 许可证。  
蓝牙协议文档和参考代码个人使用免费，商用需要授权，详见 [protocol/LICENSE](protocol/LICENSE)。
