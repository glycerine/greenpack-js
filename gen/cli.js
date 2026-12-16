#!/usr/bin/env node
// greenpack-js: generate JavaScript greenpack code from a Go schema.
//
//     greenpack-js -file <schema.go | dir> [-o out.js] [-import specifier]

import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { generateFromSources } from "./index.js";

function main(argv) {
  let file = null;
  let out = null;
  let importFrom = "greenpack-js";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i].replace(/^-+/, "");
    if (a === "file") file = argv[++i];
    else if (a === "o") out = argv[++i];
    else if (a === "import") importFrom = argv[++i];
    else if (a === "h" || a === "help") {
      console.log("usage: greenpack-js -file <schema.go | dir> [-o out.js] [-import specifier]");
      return 0;
    } else {
      console.error(`greenpack-js: unknown argument ${JSON.stringify(argv[i])}; try -help`);
      return 2;
    }
  }
  file ??= process.env.GOFILE ?? null;
  if (file === null || file === undefined) {
    console.error("greenpack-js: -file is required");
    return 2;
  }
  let names;
  if (statSync(file).isDirectory()) {
    names = readdirSync(file)
      .filter((n) => n.endsWith(".go") && !n.endsWith("_test.go") && !n.endsWith("_gen.go"))
      .sort()
      .map((n) => join(file, n));
  } else {
    names = [file];
  }
  let code;
  try {
    const sources = names.map((n) => [n, readFileSync(n, "utf8")]);
    code = generateFromSources(sources, basename(file), importFrom);
  } catch (e) {
    console.error(`greenpack-js: ${e.message}`);
    return 1;
  }
  if (out === null) process.stdout.write(code);
  else writeFileSync(out, code);
  return 0;
}

process.exitCode = main(process.argv.slice(2));
