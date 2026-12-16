// Writes the JavaScript → Go/Rust vectors into greenpack-rs:
// test_vectors/greenpack/js_golden.txt, js_lenient.txt, js_strict.txt.

import { writeFileSync } from "node:fs";
import { jsVectors } from "./lib.js";
import { resolve } from "./io.js";

const v = jsVectors();
for (const [f, body] of [
  ["js_golden.txt", v.golden],
  ["js_lenient.txt", v.lenient],
  ["js_strict.txt", v.strict],
]) {
  const p = resolve(`rs:test_vectors/greenpack/${f}`);
  writeFileSync(p, body);
  console.log(`${p}: ${body.split("\n").length - 1} lines`);
}
