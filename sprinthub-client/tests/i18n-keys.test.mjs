// Mọi chuỗi đưa vào t("...") hoặc tr("...") phải có bản tiếng Anh trong lib/en/*.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EN_PUBLIC } from "../lib/en/public.ts";
import { EN_ADMIN } from "../lib/en/admin.ts";
import { EN_STAFF } from "../lib/en/staff.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const known = new Set([...Object.keys(EN_PUBLIC), ...Object.keys(EN_ADMIN), ...Object.keys(EN_STAFF)]);

function files(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === "node_modules" || n.startsWith(".") || n === "en" ? [] : files(p);
    return /\.tsx?$/.test(n) ? [p] : [];
  });
}

test("mọi khóa t()/tr() đều có bản tiếng Anh", () => {
  const missing = [];
  for (const dir of ["app", "components", "lib"]) {
    for (const f of files(join(root, dir))) {
      // Bỏ dòng chú thích (ví dụ trong JSDoc).
      const src = readFileSync(f, "utf8").split("\n").filter((l) => !/^\s*(\*|\/\/)/.test(l)).join("\n");
      // Chỉ bắt chuỗi viết sẵn trong nháy kép; khóa ghép động không kiểm tra được.
      for (const m of src.matchAll(/\b(?:t|tr)\(\s*"((?:[^"\\]|\\.)*)"/g)) {
        const key = JSON.parse(`"${m[1]}"`);
        if (!known.has(key)) missing.push(`${f.slice(root.length)}: ${key}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});
