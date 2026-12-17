// Shared by the node and browser test runners: no node APIs here.

import { encodeStrict as encode, decodeStrict, decodeLenient, zero, GreenpackError } from "../src/index.js";
import { Rng, random } from "../src/random.js";
import * as gocompat from "../generated/gocompat_gen.js";
import * as deleg3 from "../generated/deleg3_gen.js";

/** Every generated struct by the vectors' name ("gocompat.Every"). */
export const registry = new Map();
for (const [pkg, mod] of [
  ["gocompat", gocompat],
  ["deleg3", deleg3],
]) {
  for (const [name, v] of Object.entries(mod)) {
    if (v && typeof v === "object" && v.kind === "struct") registry.set(`${pkg}.${name}`, v);
  }
}

export function type(name) {
  const T = registry.get(name);
  if (T === undefined) throw new Error(`no type ${name}`);
  return T;
}

export function hex(b) {
  let s = "";
  for (const x of b) s += x.toString(16).padStart(2, "0");
  return s;
}

export function unhex(s) {
  const b = new Uint8Array(s.length / 2);
  for (let i = 0; i < b.length; i++) b[i] = parseInt(s.substr(2 * i, 2), 16);
  return b;
}

export function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Lines of a vector file, split on spaces. */
export function lines(body) {
  return body
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => l.split(" "));
}

/** The strict verdict, formatted as strict.txt records it. */
export function strictVerdict(name, input) {
  const T = type(name);
  try {
    const re = encode(T, decodeStrict(T, input));
    return bytesEqual(re, input) ? "ok =" : `ok ${hex(re)}`;
  } catch (e) {
    if (!(e instanceof GreenpackError)) throw e;
    return `err ${e.kind} ${e.offset}`;
  }
}

/** Lenient decode: {rest, re} or a GreenpackError. */
export function lenient(name, input) {
  const T = type(name);
  try {
    const { value, rest } = decodeLenient(T, input);
    return { rest: rest.length, re: encode(T, value) };
  } catch (e) {
    if (!(e instanceof GreenpackError)) throw e;
    return { err: e };
  }
}

/** The inputs of golden/lenient-format files, in order. */
export function vectorInputs(bodies) {
  return bodies.flatMap((b) => lines(b).map((l) => [l[0], unhex(l[1])]));
}

/** Checks a golden file: strict and lenient decode, re-encode identically. */
export function checkGolden(body) {
  let n = 0;
  for (const [name, h] of lines(body)) {
    const b = unhex(h);
    const T = type(name);
    const re = encode(T, decodeStrict(T, b));
    assert(bytesEqual(re, b), `${name}: strict re-encoding differs\n want ${h}\n got  ${hex(re)}`);
    const l = lenient(name, b);
    assert(!l.err && l.rest === 0 && bytesEqual(l.re, b), `${name} ${h}: lenient ${l.err ?? hex(l.re)}`);
    n++;
  }
  return n;
}

/** Checks a lenient file: the same verdict, trailing count and value. */
export function checkLenient(body) {
  let ok = 0;
  let err = 0;
  for (const l of lines(body)) {
    const [name, h, verdict] = l;
    const got = lenient(name, unhex(h));
    if (verdict === "ok") {
      assert(!got.err, `${name} ${h}: accepted there, rejected here: ${got.err}`);
      assert(got.rest === Number(l[3]), `${name} ${h}: trailing ${got.rest}, want ${l[3]}`);
      assert(hex(got.re) === (l[4] ?? ""), `${name} ${h}: value differs\n want ${l[4]}\n got  ${hex(got.re)}`);
      ok++;
    } else if (verdict === "err") {
      assert(got.err, `${name} ${h}: rejected there, accepted here`);
      err++;
    } else if (verdict === "utf8") {
      assert(got.err && got.err.kind === "Utf8", `${name} ${h}: want Utf8, got ${got.err ?? "ok"}`);
    } else {
      throw new Error(`bad verdict ${verdict}`);
    }
  }
  return { ok, err };
}

/** Checks a strict file against the inputs of its golden and lenient files. */
export function checkStrict(golden, lenientBody, strictBody) {
  const inputs = vectorInputs([golden, lenientBody]);
  const want = strictBody.split("\n").filter((l) => l !== "");
  assert(inputs.length === want.length, `strict file has ${want.length} lines for ${inputs.length} inputs`);
  let ok = 0;
  inputs.forEach(([name, input], i) => {
    const got = strictVerdict(name, input);
    assert(got === want[i], `${name} ${hex(input)}\n want ${want[i]}\n got  ${got}`);
    if (got.startsWith("ok")) ok++;
  });
  return { ok, err: inputs.length - ok };
}

export function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

// ---- the JavaScript → Go/Rust vectors ----

const INTERESTING = [
  0x00, 0x01, 0x7f, 0x80, 0x81, 0x8f, 0x90, 0x9f, 0xa0, 0xbf, 0xc0, 0xc1, 0xc2, 0xc3, 0xc4, 0xc5, 0xc7, 0xca,
  0xcc, 0xcd, 0xcf, 0xd0, 0xd3, 0xd7, 0xd9, 0xdc, 0xde, 0xdf, 0xe0, 0xff,
];

/** Byte mutations, as greenpack-rs's rust_vectors.rs and Go's genvectors. */
export function mutate(input, rng) {
  const b = [...input];
  if (b.length === 0) return Uint8Array.of(rng.pick(INTERESTING));
  switch (rng.below(7)) {
    case 0:
      b[rng.below(b.length)] ^= 1 << rng.below(8);
      break;
    case 1:
      b[rng.below(b.length)] = rng.pick(INTERESTING);
      break;
    case 2:
      b.length = rng.below(b.length);
      break;
    case 3: {
      const i = rng.below(b.length);
      const j = i + 1 + rng.below(Math.min(8, b.length - i));
      b.splice(i, j - i);
      break;
    }
    case 4: {
      const i = rng.below(b.length + 1);
      const n = 1 + rng.below(4);
      const ins = Array.from({ length: n }, () => rng.pick(INTERESTING));
      b.splice(i, 0, ...ins);
      break;
    }
    case 5: {
      const i = rng.below(b.length);
      const j = i + 1 + rng.below(Math.min(32, b.length - i));
      const at = rng.below(b.length + 1);
      b.splice(at, 0, ...b.slice(i, j));
      break;
    }
    default:
      b.push(rng.pick(INTERESTING));
  }
  return Uint8Array.from(b);
}

/**
 * Whether every array16/array32 header claims no more elements than bytes
 * remain (Go allocates before reading; see greenpack-rs genvectors).
 */
export function sane(b) {
  for (let i = 0; i < b.length; i++) {
    let n;
    if (b[i] === 0xdc) {
      if (i + 3 > b.length) return true;
      n = (b[i + 1] << 8) | b[i + 2];
    } else if (b[i] === 0xdd) {
      if (i + 5 > b.length) return true;
      n = ((b[i + 1] << 24) | (b[i + 2] << 16) | (b[i + 3] << 8) | b[i + 4]) >>> 0;
    } else continue;
    if (n > b.length - i) return false;
  }
  return true;
}

// Structural mutations: parse a valid encoding as a msgpack tree, change one
// thing, write it back (greenpack-rs compat/src/structmut.rs).

const leaf = (kind, v = null) => ({ kind, v, kids: [], wide: 0 });
const be = (b, i, n) => {
  let v = 0;
  for (let k = 0; k < n; k++) v = v * 256 + b[i + k];
  return v;
};

function sparse(b, p) {
  const lead = b[p];
  if (lead <= 0x7f) return [leaf("uint", BigInt(lead)), p + 1];
  if (lead >= 0xcc && lead <= 0xcf) {
    const w = 1 << (lead - 0xcc);
    let v = 0n;
    for (let k = 0; k < w; k++) v = (v << 8n) | BigInt(b[p + 1 + k]);
    return [leaf("uint", v), p + 1 + w];
  }
  if ((lead >= 0xa0 && lead <= 0xbf) || (lead >= 0xd9 && lead <= 0xdb) || (lead >= 0xc4 && lead <= 0xc6)) {
    let hdr;
    let n;
    if (lead >= 0xa0 && lead <= 0xbf) [hdr, n] = [1, lead & 0x1f];
    else {
      const w = 1 << (lead - (lead >= 0xc4 && lead <= 0xc6 ? 0xc4 : 0xd9));
      [hdr, n] = [1 + w, be(b, p + 1, w)];
    }
    const data = b.slice(p + hdr, p + hdr + n);
    return [leaf(lead >= 0xc4 && lead <= 0xc6 ? "bin" : "str", data), p + hdr + n];
  }
  if ((lead >= 0x80 && lead <= 0x9f) || (lead >= 0xdc && lead <= 0xdf)) {
    const isMap = lead <= 0x8f || lead === 0xde || lead === 0xdf;
    let hdr;
    let n;
    if (lead <= 0x9f) [hdr, n] = [1, lead & 0x0f];
    else if (lead === 0xdc || lead === 0xde) [hdr, n] = [3, be(b, p + 1, 2)];
    else [hdr, n] = [5, be(b, p + 1, 4)];
    const node = leaf(isMap ? "map" : "array");
    let q = p + hdr;
    for (let k = 0; k < (isMap ? 2 * n : n); k++) {
      const [kid, r] = sparse(b, q);
      node.kids.push(kid);
      q = r;
    }
    return [node, q];
  }
  if (lead === 0xc0 || lead === 0xc2 || lead === 0xc3) return [leaf("raw", b.slice(p, p + 1)), p + 1];
  if (lead === 0xc7) {
    const n = 3 + b[p + 1];
    return [leaf("raw", b.slice(p, p + n)), p + n];
  }
  throw new Error(`structmut: unexpected lead byte 0x${lead.toString(16)}`);
}

function lenHeader(out, n, forms, limits, fix, wide) {
  let i = limits.findIndex((l) => n <= l);
  i = Math.min(i + wide, forms.length - 1);
  if (fix && i === 0) {
    out.push(forms[0] | n);
    return;
  }
  out.push(forms[i]);
  const w = limits[i] === 0xff ? 1 : limits[i] === 0xffff ? 2 : 4;
  for (let k = w - 1; k >= 0; k--) out.push(Math.floor(n / 256 ** k) & 0xff);
}

function swrite(node, out) {
  const BIG = 0xffffffff;
  switch (node.kind) {
    case "uint": {
      const v = node.v;
      const limits = [0x7fn, 0xffn, 0xffffn, 0xffffffffn, (1n << 64n) - 1n];
      const i = Math.min(limits.findIndex((l) => v <= l) + node.wide, 4);
      if (i === 0) out.push(Number(v));
      else {
        out.push([0, 0xcc, 0xcd, 0xce, 0xcf][i]);
        const w = [0, 1, 2, 4, 8][i];
        for (let k = w - 1; k >= 0; k--) out.push(Number((v >> BigInt(8 * k)) & 0xffn));
      }
      return;
    }
    case "str":
      lenHeader(out, node.v.length, [0xa0, 0xd9, 0xda, 0xdb], [0x1f, 0xff, 0xffff, BIG], true, node.wide);
      out.push(...node.v);
      return;
    case "bin":
      lenHeader(out, node.v.length, [0xc4, 0xc5, 0xc6], [0xff, 0xffff, BIG], false, node.wide);
      out.push(...node.v);
      return;
    case "array":
    case "map": {
      const arr = node.kind === "array";
      const forms = arr ? [0x90, 0xdc, 0xdd] : [0x80, 0xde, 0xdf];
      const n = arr ? node.kids.length : node.kids.length / 2;
      lenHeader(out, n, forms, [0x0f, 0xffff, BIG], true, node.wide);
      for (const k of node.kids) swrite(k, out);
      return;
    }
    case "raw":
      out.push(...node.v);
  }
}

function paths(node, at, into) {
  into.push([...at]);
  node.kids.forEach((kid, i) => {
    at.push(i);
    paths(kid, at, into);
    at.pop();
  });
}

const nodeAt = (root, path) => path.reduce((n, i) => n.kids[i], root);
const clone = (n) => ({ ...n, kids: n.kids.map(clone) });

/** b with one structural change. */
export function structMutate(b, rng) {
  const [root] = sparse(b, 0);
  const all = [];
  paths(root, [], all);
  const maps = all.filter((p) => {
    const n = nodeAt(root, p);
    return n.kind === "map" && n.kids.length > 0;
  });
  const op = maps.length === 0 ? 0 : rng.below(8);
  if (op === 0) {
    const cands = all.filter((p) => nodeAt(root, p).kind !== "raw");
    nodeAt(root, cands[rng.below(cands.length)]).wide = 1 + rng.below(2);
  } else {
    const m = nodeAt(root, maps[rng.below(maps.length)]);
    const n = m.kids.length / 2;
    const i = rng.below(n);
    const newKey = () => [leaf("str", [...new TextEncoder().encode("New_zid99_u64")]), leaf("uint", 7n)];
    switch (op) {
      case 1:
        if (n > 1) {
          const j = (i + 1) % n;
          for (const d of [0, 1]) [m.kids[2 * i + d], m.kids[2 * j + d]] = [m.kids[2 * j + d], m.kids[2 * i + d]];
        }
        break;
      case 2:
        m.kids.splice(2 * i + 2, 0, clone(m.kids[2 * i]), clone(m.kids[2 * i + 1]));
        break;
      case 3:
        m.kids.splice(2 * i, 2);
        break;
      case 4: {
        const v = m.kids[2 * i + 1];
        const empty = { str: () => leaf("str", []), bin: () => leaf("bin", []), array: () => leaf("array"), map: () => leaf("map") };
        m.kids[2 * i + 1] = (empty[v.kind] ?? (() => leaf("uint", 0n)))();
        break;
      }
      case 5:
        m.kids[2 * i + 1] = leaf("raw", [0xc0]);
        break;
      case 6:
        m.kids.push(...newKey());
        break;
      default:
        m.kids.unshift(...newKey());
    }
  }
  const out = [];
  swrite(root, out);
  return Uint8Array.from(out);
}

/**
 * The JavaScript → Go/Rust vectors: js_golden.txt, js_lenient.txt and
 * js_strict.txt, in the formats of golden.txt, lenient.txt and strict.txt.
 */
export function jsVectors() {
  const rng = new Rng(0x20261218n);
  const srng = new Rng(0x20261219n); // structural mutations
  const golden = [];
  const len = [];
  for (const [name, T] of registry) {
    const n = name.startsWith("deleg3.") ? 1 : 4;
    const inputs = [encode(T, zero(T)), encode(T, random(T, rng, { depth: 0, full: true }))];
    for (let k = 0; k < n; k++) inputs.push(encode(T, random(T, rng, { depth: 0, full: false })));
    for (const b of inputs) golden.push(`${name} ${hex(b)}`);
    const record = (m) => {
      const got = lenient(name, m);
      if (!got.err) len.push(`${name} ${hex(m)} ok ${got.rest} ${hex(got.re)}`);
      else if (got.err.kind === "Utf8") len.push(`${name} ${hex(m)} utf8`);
      else if (got.err.kind === "TooLarge" || got.err.kind === "Depth") {
        // Resource limits Go does not have.
      } else len.push(`${name} ${hex(m)} err`);
    };
    for (const b of inputs.filter((b) => b.length <= 2048)) {
      for (let k = 0; k < 60; k++) {
        let m = mutate(b, rng);
        if (rng.below(3) === 0) m = mutate(m, rng);
        if (sane(m)) record(m);
      }
      for (let k = 0; k < 30; k++) {
        let m = structMutate(b, srng);
        if (srng.below(3) === 0) m = structMutate(m, srng);
        if (sane(m)) record(m);
      }
    }
  }
  const g = golden.map((l) => l + "\n").join("");
  const l = len.map((x) => x + "\n").join("");
  const s = vectorInputs([g, l])
    .map(([name, input]) => strictVerdict(name, input) + "\n")
    .join("");
  return { golden: g, lenient: l, strict: s };
}
