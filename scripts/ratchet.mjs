import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

export const RULES = {
  comment: "Remove the comment. Let a name or a type carry the meaning.",
  console_log: "Remove the console call, or use the logger in scraper/src/log.ts.",
  non_null: "Remove the ! and handle the missing value.",
  eslint_disable: "Fix what the linter reports instead of switching it off.",
};

const SCRIPT_KINDS = {
  ".ts": ts.ScriptKind.TS,
  ".tsx": ts.ScriptKind.TSX,
  ".js": ts.ScriptKind.JS,
  ".jsx": ts.ScriptKind.JSX,
  ".mjs": ts.ScriptKind.JS,
  ".cjs": ts.ScriptKind.JS,
};
const CHECKED = new Set([...Object.keys(SCRIPT_KINDS), ".css"]);
const SKIPPED = /(^|\/)(node_modules|dist|\.vercel)\/|^web\/public\//;

function emptyCounts() {
  return Object.fromEntries(Object.keys(RULES).map((rule) => [rule, 0]));
}

function isConsoleCall(node) {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return false;
  const { expression, name } = node.expression;
  return ts.isIdentifier(expression) && expression.text === "console" && ["log", "debug"].includes(name.text);
}

function countScript(fileName, text) {
  const counts = emptyCounts();
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, SCRIPT_KINDS[extname(fileName)]);
  const comments = new Map();
  const collect = (ranges) => {
    for (const range of ranges ?? []) comments.set(range.pos, text.slice(range.pos, range.end));
  };
  const visit = (node) => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    if (ts.isNonNullExpression(node)) counts.non_null += 1;
    if (isConsoleCall(node)) counts.console_log += 1;
    const children = node.getChildren(source);
    const isJsxText = node.kind === ts.SyntaxKind.JsxText;
    if (children.length === 0 && !isJsxText) {
      collect(ts.getLeadingCommentRanges(text, node.getFullStart()));
      collect(ts.getTrailingCommentRanges(text, node.getEnd()));
    }
    children.forEach(visit);
  };
  visit(source);
  for (const body of comments.values()) {
    if (body.startsWith("#!")) continue;
    counts.comment += 1;
    if (body.includes("eslint-disable")) counts.eslint_disable += 1;
  }
  return counts;
}

export function countPatterns(fileName, text) {
  const ext = extname(fileName);
  if (ext === ".css") {
    const counts = emptyCounts();
    counts.comment = (text.match(/\/\*[\s\S]*?\*\//g) ?? []).length;
    return counts;
  }
  if (ext in SCRIPT_KINDS) return countScript(fileName, text);
  return emptyCounts();
}

export function increases(before, after) {
  return Object.keys(RULES)
    .filter((rule) => after[rule] > before[rule])
    .map((rule) => ({ rule, before: before[rule], after: after[rule] }));
}

function git(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64 * 1024 * 1024 });
}

function tryGit(args) {
  try {
    return git(args);
  } catch {
    return null;
  }
}

function isChecked(path) {
  return CHECKED.has(extname(path)) && !SKIPPED.test(path);
}

function report(problems) {
  for (const { path, rule, before, after } of problems) {
    process.stderr.write(`${path}: ${rule} went from ${before} to ${after}. ${RULES[rule]}\n`);
  }
}

function compare(path, basePath, baseRef) {
  const beforeText = basePath ? tryGit(["show", `${baseRef}:${basePath}`]) : null;
  const before = beforeText === null ? emptyCounts() : countPatterns(basePath, beforeText);
  const after = countPatterns(path, readFileSync(path, "utf8"));
  return increases(before, after).map((found) => ({ path, ...found }));
}

function checkFile(path) {
  const top = tryGit(["rev-parse", "--show-toplevel"]);
  if (top === null) return [];
  const inside = tryGit(["ls-files", "--full-name", "--", path])?.trim() || null;
  const relative = inside ?? tryGit(["ls-files", "--full-name", "--others", "--", path])?.trim();
  if (!relative || !isChecked(relative) || !existsSync(path)) return [];
  return compare(path, inside, "HEAD").map((found) => ({ ...found, path: relative }));
}

function checkBranch() {
  const mainRef = process.env.RATCHET_BASE ?? "origin/main";
  const base = tryGit(["merge-base", "HEAD", mainRef])?.trim();
  if (!base) {
    const message = `ratchet: ${mainRef} is not available, so nothing can be compared. Fetch it with full history.\n`;
    if (process.env.CI) {
      process.stderr.write(message);
      process.exit(1);
    }
    process.stdout.write(`${message}Skipped on this machine.\n`);
    process.exit(0);
  }
  const changed = new Map();
  for (const line of git(["diff", "--name-status", "-M", base]).split("\n").filter(Boolean)) {
    const [status, first, second] = line.split("\t");
    if (status.startsWith("D")) continue;
    if (status.startsWith("R")) changed.set(second, first);
    else changed.set(first, status.startsWith("A") ? null : first);
  }
  for (const path of git(["ls-files", "--others", "--exclude-standard"]).split("\n").filter(Boolean)) {
    changed.set(path, null);
  }
  const top = git(["rev-parse", "--show-toplevel"]).trim();
  return [...changed]
    .filter(([path]) => isChecked(path) && existsSync(`${top}/${path}`))
    .flatMap(([path, basePath]) => compare(`${top}/${path}`, basePath, base).map((found) => ({ ...found, path })));
}

function main() {
  const fileFlag = process.argv.indexOf("--file");
  const problems = fileFlag === -1 ? checkBranch() : checkFile(process.argv[fileFlag + 1]);
  if (problems.length === 0) {
    process.stdout.write("ratchet: nothing new.\n");
    return;
  }
  report(problems);
  process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
