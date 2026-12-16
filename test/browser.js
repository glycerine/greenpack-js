// Runs the tests in headless Chrome: a local server gives the page this
// directory and the greenpack-rs vectors, and the page posts its results
// back. Set CHROME to the browser's path (default google-chrome).

import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, normalize, extname } from "node:path";
import { HERE, RS, GO } from "./io.js";

const TYPES = { ".js": "text/javascript", ".html": "text/html", ".txt": "text/plain", ".go": "text/plain" };
const ROOTS = { js: HERE, rs: RS, go: GO };

let done;
const finished = new Promise((r) => (done = r));

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (req.method === "POST" && url.pathname === "/results") {
    let body = "";
    for await (const c of req) body += c;
    res.end("ok");
    done(JSON.parse(body));
    return;
  }
  const [, root, ...rest] = url.pathname.split("/");
  const base = ROOTS[root];
  const p = base && normalize(join(base, ...rest.map(decodeURIComponent)));
  if (!p || !(p === base || p.startsWith(normalize(base + "/")))) {
    res.writeHead(404).end();
    return;
  }
  try {
    const data = await readFile(p);
    res.writeHead(200, { "content-type": TYPES[extname(p)] ?? "application/octet-stream" }).end(data);
  } catch {
    res.writeHead(404).end();
  }
});

await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/js/test/browser.html`;
const profile = mkdtempSync(join(tmpdir(), "greenpack-js-chrome-"));
const chrome = spawn(
  process.env.CHROME ?? "google-chrome",
  ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", `--user-data-dir=${profile}`, url],
  { stdio: "ignore" },
);
chrome.on("exit", (code) => done({ error: `the browser exited (${code}) before reporting` }));
const timer = setTimeout(() => done({ error: "timed out after 10 minutes" }), 600_000);

const r = await finished;
clearTimeout(timer);
chrome.kill();
server.close();
setTimeout(() => rmSync(profile, { recursive: true, force: true }), 500);

if (r.error) {
  console.log(`FAIL ${r.error}`);
  process.exitCode = 1;
} else {
  console.log(r.userAgent);
  let failed = 0;
  for (const t of r.results) {
    if (t.ok) console.log(`ok   ${t.name} (${t.ms} ms)`);
    else {
      failed++;
      console.log(`FAIL ${t.name}\n     ${t.error.split("\n").join("\n     ")}`);
    }
  }
  console.log(`${r.results.length - failed} passed, ${failed} failed (in the browser)`);
  process.exitCode = failed > 0 ? 1 : 0;
}
