# 参考实现

这一目录提供对照协议文档的最小参考代码，方便硬件厂商先把对接跑通。

## 内容

| 路径 | 说明 |
|------|------|
| `python/` | 组包库、软件板、电脑端示例 |
| `firmware/esp32/` | ESP32 Arduino 最小固件 |
| `firmware/host_test/` | 在电脑上编译核对固件协议代码 |

参考板按 16×16 处理。没有灯板时，固件先把图纸放在内存里。存储、按键、电量、屏幕这一版未实现。

演示密钥是 `0011223344556677`，只用于这块参考板。正式产品必须换成每块板子各自不同的密钥。

## 先在电脑上核对协议

```bash
python3 protocol/ref/python/test_fb_protocol.py
python3 protocol/ref/python/host.py --simulate
g++ -std=c++17 -I protocol/ref/firmware/esp32 protocol/ref/firmware/esp32/fb_protocol.cpp protocol/ref/firmware/host_test/test_fb_protocol.cpp -o /tmp/test_fb_protocol
/tmp/test_fb_protocol
```

## 连接 ESP32

1. 用 Arduino IDE 打开 `firmware/esp32/esp32.ino`，开发板选 ESP32，烧录。
2. 安装电脑端依赖：`python3 -m pip install -r protocol/ref/python/requirements.txt`
3. 运行：`python3 protocol/ref/python/host.py --secret 0011223344556677`

电脑需要支持低功耗蓝牙。系统可能会弹出配对提示，需要允许。

## 许可

参考代码与协议文档一样：个人使用免费，商用需要授权。
