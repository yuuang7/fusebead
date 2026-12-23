#!/usr/bin/env node
"use strict";

const { spawnSync } = require("child_process");
const path = require("path");
const { pythonOrExit } = require("./python");

const python = pythonOrExit();
const script = path.join(__dirname, "..", "convert.py");
const result = spawnSync(python, [script, ...process.argv.slice(2)], {
  stdio: "inherit",
});

if (result.error) {
  console.error(result.error.message);
  process.exit(1);
}

process.exit(result.status === null ? 1 : result.status);
