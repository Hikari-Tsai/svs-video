#!/usr/bin/env node
// Start the svs-video web UI on this Mac and open it in the browser.
//   svs-video-ui [--port 5178] [--no-open]
import { execFile } from "node:child_process";
import { startServer } from "../ui/server.mjs";

const args = process.argv.slice(2);
const pi = args.indexOf("--port");
const port = pi >= 0 ? +args[pi + 1] : 5178;
const { url } = await startServer({ port });
console.log(`svs-video 介面：${url}`);
console.log("關閉這個視窗（或按 Ctrl+C）就會停止。");
if (!args.includes("--no-open")) {
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer" : "xdg-open";
  execFile(opener, [url], () => {});
}
