#!/usr/bin/env node
import os from "node:os";
import { main } from "./main.js";

const code = await main(process.argv.slice(2), {
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
  env: process.env,
  platform: process.platform,
  homedir: os.homedir(),
});
process.exitCode = code;
