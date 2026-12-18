import { test } from "node:test";
import assert from "node:assert/strict";
import { RULES, findPatterns, newPatterns } from "./ratchet.mjs";

const counted = (name, text) => {
  const counts = Object.fromEntries(Object.keys(RULES).map((rule) => [rule, 0]));
  for (const { rule } of findPatterns(name, text)) counts[rule] += 1;
  return counts;
};

const file = (path, beforeText, afterText) => ({ path, basePath: path, beforeText, afterText });
const reported = (files, elsewhere) => newPatterns(files, elsewhere).map(({ path, rule, rise }) => `${path} ${rule} +${rise}`);

test("line, block and trailing comments are each counted", () => {
  const text = ["// one", "const a = 1; // two", "/* three */", "const b = 2;"].join("\n");
  assert.equal(counted("a.ts", text).comment, 3);
});

test("a doc comment counts once", () => {
  assert.equal(counted("a.ts", "/**\n * Adds.\n */\nexport function add() {}\n").comment, 1);
});

test("a comment inside JSX braces is counted", () => {
  assert.equal(counted("a.tsx", "export const A = () => <div>{/* note */}</div>;\n").comment, 1);
});

test("slashes inside strings, templates, regexes and JSX text are not comments", () => {
  const text = [
    'const url = "https://example.com/a";',
    "const t = `https://example.com/${url}`;",
    "const r = /\\/\\//;",
    "export const A = () => <a>https://example.com // not a comment</a>;",
  ].join("\n");
  assert.equal(counted("a.tsx", text).comment, 0);
});

test("a comment at the very end of the file is counted", () => {
  assert.equal(counted("a.ts", "const a = 1;\n// end\n").comment, 1);
});

test("a shebang is not a comment", () => {
  assert.equal(counted("a.mjs", "#!/usr/bin/env node\nconst a = 1;\n").comment, 0);
});

test("console.log and console.debug are counted, console.error is not", () => {
  const text = "console.log(1); console.debug(2); console.error(3);";
  assert.equal(counted("a.ts", text).console_log, 2);
});

test("a non-null assertion is counted, a negation is not", () => {
  const text = "const a = m.get(1)!.x; const b = !a; const c = a !== b;";
  assert.equal(counted("a.ts", text).non_null, 1);
});

test("an eslint-disable comment counts as a comment and as a disable", () => {
  const found = counted("a.ts", "const a = 1; // eslint-disable-line no-console\n");
  assert.deepEqual([found.comment, found.eslint_disable], [1, 1]);
});

test("css comments are counted", () => {
  assert.equal(counted("a.css", "/* one */\n.a { color: red; } /* two */\n").comment, 2);
});

test("other file types are ignored", () => {
  assert.equal(counted("a.md", "// not code\n").comment, 0);
});

const withNote = "// joins both directions\nexport const join = (a: number) => a;\n";
const withoutNote = "export const join = (a: number) => a;\n";

test("a new comment is reported with its text", () => {
  const found = newPatterns([file("a.ts", withoutNote, withNote)]);
  assert.deepEqual(found, [{ path: "a.ts", rule: "comment", rise: 1, texts: ["// joins both directions"] }]);
});

test("a comment kept in place is not reported", () => {
  assert.deepEqual(reported([file("a.ts", withNote, `${withNote}export const b = 1;\n`)]), []);
});

test("a comment moved into a new file is not reported", () => {
  assert.deepEqual(reported([file("a.ts", withNote, withoutNote), file("b.ts", null, withNote)]), []);
});

test("a comment copied into a new file while the original stays is reported", () => {
  assert.deepEqual(reported([file("a.ts", withNote, withNote), file("b.ts", null, withNote)]), ["b.ts comment +1"]);
});

test("a comment moved out of a deleted file is not reported", () => {
  assert.deepEqual(reported([file("a.ts", withNote, null), file("b.ts", null, withNote)]), []);
});

test("a comment reworded in place is not reported", () => {
  assert.deepEqual(reported([file("a.ts", withNote, `// joins both ways\n${withoutNote}`)]), []);
});

test("a non-null assertion renamed in place is not reported", () => {
  assert.deepEqual(reported([file("a.ts", "const a = m.get(1)!;\n", "const a = map.get(1)!;\n")]), []);
});

test("moving a comment out does not make room for a new one in the same file", () => {
  const files = [file("a.ts", withNote, `// something new\n${withoutNote}`), file("b.ts", null, withNote)];
  assert.deepEqual(reported(files), ["a.ts comment +1"]);
});

test("on save, a comment still present in another file is not reported", () => {
  const elsewhere = findPatterns("a.ts", withNote);
  assert.deepEqual(reported([file("b.ts", null, withNote)], elsewhere), []);
});
