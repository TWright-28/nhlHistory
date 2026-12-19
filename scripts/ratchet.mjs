import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { extname, relative, resolve, sep } from "node:path";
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

function normalize(text) {
  return text.replace(/\s+/g, " ").trim();
}

function isConsoleCall(node) {
  if (!ts.isCallExpression(node) || !ts.isPropertyAccessExpression(node.expression)) return false;
  const { expression, name } = node.expression;
  return ts.isIdentifier(expression) && expression.text === "console" && ["log", "debug"].includes(name.text);
}

function findInScript(fileName, text) {
  const found = [];
  const source = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, SCRIPT_KINDS[extname(fileName)]);
  const comments = new Map();
  const collect = (ranges) => {
    for (const range of ranges ?? []) comments.set(range.pos, text.slice(range.pos, range.end));
  };
  const visit = (node) => {
    if (node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode) return;
    if (ts.isNonNullExpression(node)) found.push({ rule: "non_null", text: node.getText(source) });
    if (isConsoleCall(node)) found.push({ rule: "console_log", text: node.getText(source) });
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
    found.push({ rule: "comment", text: body });
    if (body.includes("eslint-disable")) found.push({ rule: "eslint_disable", text: body });
  }
  return found.map((item) => ({ rule: item.rule, text: normalize(item.text) }));
}

export function findPatterns(fileName, text) {
  const ext = extname(fileName);
  if (ext === ".css") {
    return (text.match(/\/\*[\s\S]*?\*\//g) ?? []).map((body) => ({ rule: "comment", text: normalize(body) }));
  }
  if (ext in SCRIPT_KINDS) return findInScript(fileName, text);
  return [];
}

const keyOf = ({ rule, text }) => `${rule} ${text}`;

function minus(items, others) {
  const left = new Map();
  for (const item of others) left.set(keyOf(item), (left.get(keyOf(item)) ?? 0) + 1);
  return items.filter((item) => {
    const count = left.get(keyOf(item)) ?? 0;
    left.set(keyOf(item), count - 1);
    return count <= 0;
  });
}

export function newPatterns(files, elsewhere = []) {
  const diffs = files.map(({ path, basePath, beforeText, afterText }) => {
    const before = beforeText === null ? [] : findPatterns(basePath, beforeText);
    const after = afterText === null ? [] : findPatterns(path, afterText);
    return { path, kept: afterText !== null, added: minus(after, before), removed: minus(before, after) };
  });
  const movedFrom = new Map();
  for (const diff of diffs) {
    for (const item of diff.removed) movedFrom.set(keyOf(item), [...(movedFrom.get(keyOf(item)) ?? []), { diff, item }]);
  }
  const known = new Set(elsewhere.map(keyOf));
  return diffs
    .map((diff) => {
      const fresh = diff.added.filter((item) => {
        const source = movedFrom.get(keyOf(item))?.shift();
        if (!source) return !known.has(keyOf(item));
        source.diff.removed.splice(source.diff.removed.indexOf(source.item), 1);
        return false;
      });
      return { diff, fresh };
    })
    .filter(({ diff }) => diff.kept)
    .flatMap(({ diff, fresh }) =>
      Object.keys(RULES).flatMap((rule) => {
        const added = fresh.filter((item) => item.rule === rule).map((item) => item.text);
        const rise = added.length - diff.removed.filter((item) => item.rule === rule).length;
        return rise > 0 ? [{ path: diff.path, rule, rise, texts: added }] : [];
      }),
    );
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
  for (const { path, rule, rise, texts } of problems) {
    process.stderr.write(`${path}: ${rise} new ${rule}. ${RULES[rule]}\n`);
    for (const text of texts) process.stderr.write(`  ${text.length > 100 ? `${text.slice(0, 97)}...` : text}\n`);
  }
}

function lines(text) {
  return text.split("\n").filter(Boolean);
}

function changedFiles(baseRef) {
  const current = (path) => (isChecked(path) && existsSync(path) ? readFileSync(path, "utf8") : null);
  const atBase = (path) => (isChecked(path) ? tryGit(["show", `${baseRef}:${path}`]) : null);
  const files = lines(git(["diff", "--name-status", "-M", baseRef])).map((line) => {
    const [status, first, second] = line.split("\t");
    const path = status.startsWith("R") ? second : first;
    return {
      path,
      basePath: first,
      beforeText: status.startsWith("A") ? null : atBase(first),
      afterText: status.startsWith("D") ? null : current(path),
    };
  });
  for (const path of lines(git(["ls-files", "--others", "--exclude-standard"]))) {
    files.push({ path, basePath: path, beforeText: null, afterText: current(path) });
  }
  return files;
}

function checkFile(path) {
  const top = tryGit(["rev-parse", "--show-toplevel"])?.trim();
  if (!top) return [];
  const target = relative(top, resolve(path)).split(sep).join("/");
  if (!isChecked(target)) return [];
  process.chdir(top);
  const files = changedFiles("HEAD");
  const onTarget = (problems) => problems.filter((found) => found.path === target);
  if (onTarget(newPatterns(files)).length === 0) return [];
  const elsewhere = lines(git(["ls-files", "--cached", "--others", "--exclude-standard"]))
    .filter((other) => other !== target && isChecked(other) && existsSync(other))
    .flatMap((other) => findPatterns(other, readFileSync(other, "utf8")));
  return onTarget(newPatterns(files, elsewhere));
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
  process.chdir(git(["rev-parse", "--show-toplevel"]).trim());
  return newPatterns(changedFiles(base));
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
