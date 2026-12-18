import { test } from "node:test";
import assert from "node:assert/strict";
import { countPatterns, increases } from "./ratchet.mjs";

const counted = (name, text) => countPatterns(name, text);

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

test("only a count that rose is reported", () => {
  const before = { comment: 5, console_log: 1, non_null: 2, eslint_disable: 0 };
  const after = { comment: 4, console_log: 2, non_null: 2, eslint_disable: 0 };
  assert.deepEqual(increases(before, after), [{ rule: "console_log", before: 1, after: 2 }]);
});
