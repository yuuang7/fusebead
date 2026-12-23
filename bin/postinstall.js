"use strict";

const { spawnSync } = require("child_process");
const path = require("path");
const { findPython } = require("./python");

const python = findPython();
if (!python) {
  console.warn("未找到 Python 3.9+。安装 Python 后，请执行：python3 -m pip install -r requirements.txt");
  process.exit(0);
}

const req = path.join(__dirname, "..", "requirements.txt");
const result = spawnSync(python, ["-m", "pip", "install", "-r", req], {
  stdio: "inherit",
});

if (result.status !== 0) {
  console.warn("Python 依赖安装失败。请手动执行：python3 -m pip install -r requirements.txt");
}
