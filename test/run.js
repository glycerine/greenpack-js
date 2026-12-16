// Runs the tests in node: node test/run.js [name filter]

import { cases } from "./cases.js";
import { io } from "./io.js";

const filter = process.argv[2] ?? "";
let failed = 0;
let ran = 0;
for (const [name, f] of cases) {
  if (!name.includes(filter)) continue;
  ran++;
  const t0 = performance.now();
  try {
    await f(io);
    console.log(`ok   ${name} (${Math.round(performance.now() - t0)} ms)`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${String(e.stack ?? e).split("\n").join("\n     ")}`);
  }
}
console.log(`${ran - failed} passed, ${failed} failed`);
process.exitCode = failed > 0 || ran === 0 ? 1 : 0;
