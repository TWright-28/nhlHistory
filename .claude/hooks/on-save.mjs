import { readFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", timeout: 60000, windowsHide: true });
  if (result.error || result.status === null) return null;
  return { ok: result.status === 0, output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim() };
}

function sendBack(reason) {
  process.stdout.write(JSON.stringify({ decision: "block", reason }));
  process.exit(0);
}

try {
  const payload = JSON.parse(readFileSync(0, "utf8") || "{}");
  const raw = payload.tool_input?.file_path ?? payload.tool_response?.filePath ?? "";
  const path = raw ? resolve(raw) : "";
  if (!path || !existsSync(path) || !path.startsWith(root)) process.exit(0);

  const ratchet = run(["scripts/ratchet.mjs", "--file", path]);
  if (ratchet && !ratchet.ok) sendBack(ratchet.output.slice(0, 1500));

  const eslintBin = resolve(root, "node_modules/eslint/bin/eslint.js");
  if (existsSync(eslintBin) && /\.(ts|tsx|mjs|js)$/.test(path) && !/[\\/](node_modules|dist|public)[\\/]/.test(path)) {
    const lint = run([eslintBin, "--quiet", path]);
    if (lint && !lint.ok) sendBack(lint.output.slice(0, 1500));
  }
} catch {
  process.exit(0);
}
