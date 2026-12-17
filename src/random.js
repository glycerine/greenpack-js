// Random values for property tests, from the type descriptors. Values lean
// toward encoding boundaries: fixint/uint8/uint16 limits, fixstr/str8 and
// bin8/bin16 lengths, Go's zero time.

import { GoTime } from "./time.js";

const M64 = (1n << 64n) - 1n;

/** A small deterministic generator (SplitMix64). */
export class Rng {
  /** @param {bigint} seed */
  constructor(seed) {
    this.s = BigInt.asUintN(64, seed);
  }

  /** @returns {bigint} */
  nextU64() {
    this.s = (this.s + 0x9e3779b97f4a7c15n) & M64;
    let z = this.s;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & M64;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & M64;
    return z ^ (z >> 31n);
  }

  /** Uniform in [0, n). */
  below(n) {
    return Number(this.nextU64() % BigInt(n));
  }

  pick(xs) {
    return xs[this.below(xs.length)];
  }
}

const UINTS = [0n, 1n, 127n, 128n, 255n, 256n, 65535n, 65536n, 0xffffffffn, 0x100000000n, M64];
const ALPHABET = ["a", "b", "c", "X", "Y", "Z", "0", "1", "9", "_", " ", "-", "é", "€", "😀"];
const utf8 = new TextEncoder();

/**
 * A random value of type d.
 * @param {Rng} rng
 * @param {{depth: number, full: boolean}} shape full: every field non-empty
 */
export function random(d, rng, shape = { depth: 0, full: false }) {
  switch (d.kind) {
    case "uint": {
      const max = (1n << BigInt(d.bits)) - 1n;
      let x = (rng.below(2) === 0 ? rng.pick(UINTS) : rng.nextU64()) & max;
      if (shape.full && x === 0n) x = 1n;
      return d.bits === 64 ? x : Number(x);
    }
    case "bool":
      return shape.full || rng.below(2) === 0;
    case "str": {
      let n = rng.pick([0, 1, 5, 31, 32, 255, 256]);
      if (shape.full && n === 0) n = 3;
      let s = "";
      while (utf8.encode(s).length < n) s += rng.pick(ALPHABET);
      return s;
    }
    case "bin": {
      let n = rng.pick([0, 1, 5, 31, 32, 255, 256, 300]);
      if (shape.full && n === 0) n = 1;
      return bytes(rng, n);
    }
    case "bytes":
      return bytes(rng, d.n);
    case "time": {
      if (!shape.full && rng.below(4) === 0) return GoTime.ZERO;
      const r = BigInt.asIntN(64, rng.nextU64());
      const secs = rng.pick([0n, -1n, 1n, 1n << 40n, GoTime.ZERO.unixSecs, (1n << 63n) - 1n, -(1n << 63n), r]);
      let nanos = rng.below(1e9);
      if (shape.full && secs === GoTime.ZERO.unixSecs && nanos === 0) nanos = 1;
      return new GoTime(secs, nanos);
    }
    case "dur": {
      const r = BigInt.asIntN(64, rng.nextU64());
      return rng.pick([0n, 1n, -1n, (1n << 63n) - 1n, -(1n << 63n), r]);
    }
    case "map": {
      const m = new Map();
      if (shape.depth > 3) return m;
      const n = shape.full ? 3 : rng.below(4);
      for (let i = 0; i < n; i++) {
        const k = d.key === "string" ? String(i) : d.bits === 64 ? BigInt(i) : i;
        m.set(k, random(d.elem, rng, {depth: shape.depth + 1, full: shape.full}));
      }
      return m;
    }
    case "slice": {
      let n = rng.below(4);
      if (shape.depth > 3) n = 0;
      if (shape.full && n === 0) n = 1;
      const inner = { depth: shape.depth + 1, full: shape.full && shape.depth < 2 };
      return Array.from({ length: n }, () => random(d.elem, rng, inner));
    }
    case "struct": {
      const inner = { depth: shape.depth + 1, full: shape.full };
      const { live, critical } = d.table;
      const o = {};
      for (const f of live) {
        if (critical && f === live[0]) {
          // Only zids the struct has, which strict readers accept.
          o[f.name] = [];
          for (let z = 0; z < d.numZids; z++) {
            if (rng.below(4) === 0 || (inner.full && z === 0)) o[f.name].push(z);
          }
        } else {
          o[f.name] = random(f.type, rng, inner);
        }
      }
      return o;
    }
  }
  throw new TypeError(`random: ${d.kind}`);
}

function bytes(rng, n) {
  const b = new Uint8Array(n);
  for (let i = 0; i < n; i++) b[i] = Number(rng.nextU64() & 0xffn);
  return b;
}
