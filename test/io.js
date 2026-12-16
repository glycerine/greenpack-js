// File access for node: "rs:x" in the greenpack-rs checkout ($GREENPACK_RS,
// default ~/go/src/github.com/glycerine/greenpack-rs), "go:x" in the Go
// greenpack checkout ($GREENPACK, default .../glycerine/greenpack), "js:x"
// here.

import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const HERE = join(dirname(fileURLToPath(import.meta.url)), "..");
export const GO = process.env.GREENPACK ?? join(homedir(), "go/src/github.com/glycerine/greenpack");
export const RS = process.env.GREENPACK_RS ?? join(homedir(), "go/src/github.com/glycerine/greenpack-rs");

export function resolve(p) {
  if (p.startsWith("rs:")) return join(RS, p.slice(3));
  if (p.startsWith("js:")) return join(HERE, p.slice(3));
  if (p.startsWith("go:")) return join(GO, p.slice(3));
  throw new Error(`bad path ${p}`);
}

export const io = {
  read: (p) =>
    readFile(resolve(p), "utf8").catch((e) => {
      if (e.code === "ENOENT" && p.startsWith("rs:")) {
        throw new Error(`${resolve(p)} not found: set GREENPACK_RS to a greenpack-rs checkout`);
      }
      if (e.code === "ENOENT" && p.startsWith("go:")) {
        throw new Error(`${resolve(p)} not found: set GREENPACK to a greenpack checkout`);
      }
      throw e;
    }),
};
