"use strict";

const { spawnSync } = require("child_process");

function candidates() {
  if (process.env.FUSEBEAD_PYTHON) {
    return [process.env.FUSEBEAD_PYTHON];
  }
  return process.platform === "win32" ? ["py", "python", "python3"] : ["python3", "python"];
}

function findPython() {
  for (const cmd of candidates()) {
    const probe = spawnSync(cmd, ["-c", "import sys; raise SystemExit(0 if sys.version_info >= (3, 9) else 1)"], {
      encoding: "utf8",
    });
    if (probe.status === 0) {
      return cmd;
    }
  }
  return null;
}

function pythonOrExit() {
  const python = findPython();
  if (!python) {
    console.error("需要 Python 3.9 或更高版本。请先安装 Python，再重新运行。");
    process.exit(1);
  }
  return python;
}

module.exports = { findPython, pythonOrExit };
