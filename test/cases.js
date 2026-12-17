// The tests, for test/run.js (node) and test/browser.js (headless Chrome).
// Each takes io: {read(path) → Promise<string>}, where "rs:x" is x in the
// greenpack-rs checkout, "go:x" in the Go greenpack checkout and "js:x" in
// this directory.

import { encode, encodeStrict, decodeStrict, decodeLenient, zero, GoTime, parseKey, GreenpackError } from "../src/index.js";
import { Writer, writeMapHeader, writeStr } from "../src/write.js";
import { generateFromSources } from "../gen/index.js";
import {
  assert,
  bytesEqual,
  hex,
  type,
  registry,
  lines,
  checkGolden,
  checkLenient,
  checkStrict,
  jsVectors,
} from "./lib.js";

const V = "rs:test_vectors/greenpack/";
const Pair = type("gocompat.Pair");
const Times = type("gocompat.Times");
const Every = type("gocompat.Every");
const NoZids = type("gocompat.NoZids");

/** A map of [key, raw value bytes] entries. */
function m(entries) {
  const w = new Writer();
  writeMapHeader(w, entries.length);
  for (const [k, v] of entries) {
    writeStr(w, k);
    w.bytes(v);
  }
  return w.result();
}

const str = (s) => [...new TextEncoder().encode(s)];
const A = "A_zid00_u08";
const S = "S_zid01_str";

function strictErr(T, b) {
  try {
    decodeStrict(T, b);
  } catch (e) {
    if (e instanceof GreenpackError) return e.kind;
    throw e;
  }
  throw new Error(`strict accepted ${hex(b)}`);
}

function lenientOk(T, b) {
  return decodeLenient(T, b).value;
}

function eq(got, want, what = "") {
  assert(got === want, `${what} got ${String(got)}, want ${String(want)}`);
}

function throws(f, kind) {
  try {
    f();
  } catch (e) {
    if (kind === undefined || e instanceof kind) return;
    throw e;
  }
  throw new Error("did not throw");
}

// Concurrent read of several files.
const readAll = (io, names) => Promise.all(names.map((n) => io.read(n)));

let jsCache = null;
const js = () => (jsCache ??= jsVectors());

export const cases = [
  // ---- writer, values, keys ----
  ["canonical input accepted", () => {
    const b = encode(Pair, { A: 5, S: "hi" });
    assert(bytesEqual(b, m([[A, [5]], [S, [0xa2, ...str("hi")]]])), hex(b));
    const p = decodeStrict(Pair, b);
    eq(p.A, 5);
    eq(p.S, "hi");
  }],
  ["encode checks types and ranges", () => {
    throws(() => encode(Pair, { A: 256, S: "" }), RangeError);
    throws(() => encode(Pair, { A: -1, S: "" }), RangeError);
    throws(() => encode(Pair, { A: 1.5, S: "" }), RangeError);
    throws(() => encode(Pair, { A: 1n, S: "" }), TypeError);
    throws(() => encode(Pair, { A: 1, S: "\ud800" }), RangeError);
    throws(() => encode(Pair, { A: 1 }), TypeError);
    throws(() => encode(Every, { ...zero(Every), Fix: new Uint8Array(31) }), RangeError);
    throws(() => encode(Every, { ...zero(Every), U64: 1 }), TypeError);
  }],
  ["writer uses shortest forms", () => {
    const cases = [
      [0x7f, "7f"],
      [0x80, "cc80"],
      [0xff, "ccff"],
      [0x100, "cd0100"],
      [0xffff, "cdffff"],
      [0x10000, "ce00010000"],
      [0xffffffff, "ceffffffff"],
    ];
    const key = (n) => Every.table.fields.find((f) => f.name === n).key;
    for (const [v, h] of cases) {
      const b = encode(Every, { ...zero(Every), U32: v });
      assert(hex(b).includes(hex(str(key("U32"))) + h), `${v}: ${hex(b)}`);
    }
    const b = encode(Every, { ...zero(Every), U64: 0x100000000n });
    assert(hex(b).includes(hex(str(key("U64"))) + "cf0000000100000000"), hex(b));
  }],
  ["time conversions", () => {
    eq(GoTime.ZERO.isZero(), true);
    eq(GoTime.UNIX_EPOCH.isZero(), false);
    const t = GoTime.fromUnixNormalized(1n, 1_500_000_000n);
    eq(t.unixSecs, 2n);
    eq(t.nanos, 500_000_000);
    const u = GoTime.fromUnixNormalized(0n, -1n);
    eq(u.unixSecs, -1n);
    eq(u.nanos, 999_999_999);
    const d = new Date(Date.UTC(2026, 11, 16, 1, 2, 3, 456));
    eq(GoTime.fromDate(d).toDate().getTime(), d.getTime());
    eq(GoTime.fromDate(new Date(-1)).unixSecs, -1n);
  }],
  ["parseKey", () => {
    const k = (s) => parseKey(new TextEncoder().encode(s));
    eq(k("A_zid00_u08").zid, 0n);
    eq(k("Under_score_zid123_str").zid, 123n);
    eq(k("A__u08").zid, null);
    eq(k("A_zid18446744073709551615_u64").zid, 18446744073709551615n);
    for (const bad of ["A_zid0_u08", "A_zid000_u08", "A_zid00_U08", "_zid00_u08", "A-b_zid00_u08", "", "A_zid18446744073709551616_u64"]) {
      eq(k(bad), null, bad);
    }
  }],
  ["zero values round trip", () => {
    for (const [name, T] of registry) {
      const b = encode(T, zero(T));
      const re = encode(T, decodeStrict(T, b));
      assert(bytesEqual(re, b), name);
    }
  }],

  // ---- strict rules (greenpack-rs compat/tests/strict_rules.rs) ----
  ["rule 1: trailing bytes", () => {
    const b = Uint8Array.from([...m([[A, [5]]]), 0]);
    eq(strictErr(Pair, b), "Trailing");
    eq(decodeLenient(Pair, b).rest.length, 1);
  }],
  ["rule 2: malformed keys", () => {
    for (const k of ["A_zid0_u08", "A_zid000_u08", "A_zid00_U08", "_zid00_u08", "A-b_zid00_u08", ""]) {
      eq(strictErr(Pair, m([[k, [5]]])), "BadKey", k);
    }
    const b = Uint8Array.from([0x81, 0xc4, 11, ...str(A), 5]);
    eq(strictErr(Pair, b), "BadKey");
    throws(() => decodeLenient(Pair, b), GreenpackError);
    eq(strictErr(Pair, Uint8Array.of(0x81, 0x01, 0x05)), "BadKey");
  }],
  ["rule 3: zid order", () => {
    const dup = m([[A, [5]], [A, [7]]]);
    eq(strictErr(Pair, dup), "NonCanonical");
    eq(lenientOk(Pair, dup).A, 7, "Go: last wins");
    const swapped = m([[S, [0xa1, 0x78]], [A, [5]]]);
    eq(strictErr(Pair, swapped), "NonCanonical");
    eq(lenientOk(Pair, swapped).A, 5);
    eq(strictErr(Pair, m([[A, [5]], ["B_zid00_u08", [7]]])), "NonCanonical");
  }],
  ["rule 4: known zid, other key", () => {
    for (const k of ["B_zid00_u08", "A_zid00_u16"]) {
      const b = m([[k, [5]]]);
      eq(strictErr(Pair, b), "KeyMismatch", k);
      eq(lenientOk(Pair, b).A, 0, k);
    }
  }],
  ["rule 5: nil", () => {
    eq(strictErr(Pair, Uint8Array.of(0xc0)), "Nil");
    const p = lenientOk(Pair, Uint8Array.of(0xc0));
    eq(p.A, 0);
    eq(p.S, "");
    eq(strictErr(Pair, m([[A, [0xc0]]])), "Nil");
    eq(strictErr(Times, m([["At_zid00_tim", [0xc0]]])), "Nil");
  }],
  ["rule 6: fixed arrays", () => {
    eq(strictErr(Every, m([["Fix_zid10_ary", [0xc4, 31, ...new Array(31).fill(0)]]])), "ArrayLength");
    eq(strictErr(Every, m([["Fix_zid10_ary", [0xc4, 32, ...new Array(20).fill(0)]]])), "Short");
  }],
  ["rule 7: integers", () => {
    eq(strictErr(Pair, m([[A, [0xd0, 5]]])), "Type", "signed form");
    eq(strictErr(Pair, m([[A, [0xff]]])), "Type", "negative fixint");
    eq(strictErr(Pair, m([[A, [0xcd, 1, 0x2c]]])), "Overflow");
  }],
  ["rule 8: UTF-8", () => {
    const b = m([[S, [0xa1, 0xff]]]);
    eq(strictErr(Pair, b), "Utf8");
    let kind = null;
    try {
      decodeLenient(Pair, b);
    } catch (e) {
      kind = e.kind;
    }
    eq(kind, "Utf8", "lenient");
    const overwritten = m([[S, [0xa1, 0xff]], [S, [0xa1, 120]]]);
    eq(decodeLenient(Pair, overwritten).value.S, "x");
    eq(strictErr(Pair, overwritten), "Utf8");
    const key = "Strs_zid19_slc";
    const shrunk = m([[key, [0x91, 0xa1, 0xff]], [key, [0x90]]]);
    eq(decodeLenient(Every, shrunk).value.Strs.length, 0);
  }],
  ["rule 9: types and extensions", () => {
    eq(strictErr(Pair, m([[A, [0xca, 0x40, 0xa0, 0, 0]]])), "Type", "float");
    eq(strictErr(Pair, m([[A, [0xc3]]])), "Type", "bool");
    eq(strictErr(Pair, m([[S, [0xc4, 1, 0x78]]])), "Type", "bin for str");
    eq(strictErr(Pair, m([["X_zid05_f64", [0xcb, 0, 0, 0, 0, 0, 0, 0, 0]]])), "Type");
    eq(strictErr(Pair, m([["X_zid05_i64", [0xd0, 0xff]]])), "Type");
    eq(strictErr(Pair, m([["X_zid05_ext", [0xd4, 9, 0]]])), "Ext");
    eq(strictErr(Times, m([["At_zid00_tim", [0xd6, 0xff, 0, 0, 0, 1]]])), "Short");
  }],
  ["rule 10: limits", () => {
    const v = [...new Array(65).fill(0x91), 1];
    eq(strictErr(Pair, m([["X_zid05_slc", v]])), "Depth");
    eq(lenientOk(Pair, m([["X_zid05_slc", v]])).A, 0);
    const big = new Writer();
    writeMapHeader(big, 1);
    writeStr(big, "X_zid05_bin");
    big.bytes([0xc6, 0, 0x20, 0, 0]);
    big.bytes(new Uint8Array(2 << 20));
    decodeStrict(Pair, big.result()); // no limit on the input's size
    eq(strictErr(Every, m([["Ps_zid16_slc", [0xdd, 0xff, 0xff, 0xff, 0xff]]])), "Short");
  }],
  ["rule 11: shortest forms", () => {
    for (const v of [[0xcc, 5], [0xcd, 0, 5], [0xce, 0, 0, 0, 5], [0xcf, 0, 0, 0, 0, 0, 0, 0, 5]]) {
      eq(strictErr(Pair, m([[A, v]])), "NonCanonical", hex(v));
      eq(lenientOk(Pair, m([[A, v]])).A, 5);
    }
    eq(strictErr(Pair, m([[S, [0xd9, 1, 0x78]]])), "NonCanonical", "str8");
    eq(strictErr(Every, m([["Bin_zid09_bin", [0xc5, 0, 1, 7]]])), "NonCanonical");
    eq(strictErr(Pair, Uint8Array.from([0xde, 0, 1, 0xab, ...str(A), 5])), "NonCanonical", "map16");
    eq(strictErr(Every, m([["U64s_zid21_slc", [0xdc, 0, 1, 5]]])), "NonCanonical");
  }],
  ["rule 12: time and duration", () => {
    const t = (sec, ns) => {
      const w = new Writer();
      w.bytes([0xc7, 12, 5]);
      w.be64(sec);
      w.be(ns, 4);
      return m([["At_zid00_tim", w.result()]]);
    };
    decodeStrict(Times, t(1n, 999_999_999));
    eq(strictErr(Times, t(1n, 1_000_000_000)), "NonCanonical");
    const l = lenientOk(Times, t(1n, 1_000_000_000)).At;
    eq(l.unixSecs, 2n, "Go normalizes");
    eq(l.nanos, 0);
    for (const v of [[0xc7, 1, 7, 5], [0xc7, 2, 7, 0xd0, 5], [0xc7, 9, 7, 5, 1, 2, 3, 4, 5, 6, 7, 8]]) {
      const b = m([["Dur_zid01_dur", v]]);
      eq(strictErr(Times, b), "NonCanonical", hex(v));
      eq(lenientOk(Times, b).Dur, 5n);
    }
  }],
  ["rule 13: present but empty", () => {
    eq(strictErr(Pair, m([[A, [0]]])), "NonCanonical");
    eq(strictErr(Pair, m([[S, [0xa0]]])), "NonCanonical");
    eq(strictErr(Every, m([["Ps_zid16_slc", [0x90]]])), "NonCanonical");
    decodeStrict(Times, m([["Dur_zid01_dur", [0xc7, 9, 7, 0xd3, 0, 0, 0, 0, 0, 0, 0, 0]]]));
    // The error is at the empty field's key, after a skipped placeholder.
    const b = m([["Retired_zid25_rct", [0x80]], ["other_zid26_u32", [0]]]);
    try {
      decodeStrict(Every, b);
      throw new Error("accepted");
    } catch (e) {
      eq(`${e.kind} ${e.offset}`, "NonCanonical 20");
    }
  }],
  ["evolution", () => {
    const p = decodeStrict(Pair, m([[A, [5]], [S, [0xa1, 0x78]], ["New_zid02_u64", [9]]]));
    eq(`${p.A} ${p.S}`, "5 x");
    decodeStrict(Every, encode(Every, { ...zero(Every), Critical: [31] }));
    eq(strictErr(Every, encode(Every, { ...zero(Every), Critical: [32] })), "Version");
    eq(decodeStrict(Pair, m([[S, [0xa1, 0x78]]])).A, 0);
    eq(strictErr(NoZids, m([["Q__u08", [1]]])), "BadKey");
    decodeStrict(NoZids, m([["A__u08", [1]]]));
  }],

  // ---- generators ----
  ["generated code is current", async (io) => {
    const [types, d3, gGen, dGen] = await readAll(io, [
      "js:_schemas/gocompat/types.go",
      "js:_schemas/deleg3/delegate3_schema.go",
      "js:generated/gocompat_gen.js",
      "js:generated/deleg3_gen.js",
    ]);
    eq(generateFromSources([["types.go", types]], "types.go", "../src/index.js"), gGen, "gocompat_gen.js stale: npm run generate");
    eq(generateFromSources([["d", d3]], "delegate3_schema.go", "../src/index.js"), dGen, "deleg3_gen.js stale: npm run generate");
  }],
  ["greenpack-rs -js output is ours", async (io) => {
    // greenpack-rs's tests check its -js output against these files.
    const [types, d3, g, d] = await readAll(io, [
      "rs:gocompat/types.go",
      "rs:gocompat/deleg3/delegate3_schema.go",
      "rs:test_vectors/js/gocompat_gen.js",
      "rs:test_vectors/js/deleg3_gen.js",
    ]);
    eq(generateFromSources([["types.go", types]], "types.go"), g, "greenpack-rs test_vectors/js/gocompat_gen.js");
    eq(generateFromSources([["d", d3]], "delegate3_schema.go"), d, "greenpack-rs test_vectors/js/deleg3_gen.js");
  }],
  ["greenpack -js (Go) output is ours", async (io) => {
    // greenpack's jsgen test checks its -js output against these files.
    const dir = "go:jsgen/test_vectors/";
    const [types, d3, g, d] = await readAll(io, [
      dir + "gocompat_types.go.txt",
      dir + "delegate3_schema.go.txt",
      dir + "gocompat_gen.js",
      dir + "deleg3_gen.js",
    ]);
    const [rsTypes, rsD3] = await readAll(io, ["rs:gocompat/types.go", "rs:gocompat/deleg3/delegate3_schema.go"]);
    eq(types, rsTypes, "greenpack jsgen/test_vectors/gocompat_types.go.txt differs from greenpack-rs gocompat/types.go");
    eq(d3, rsD3, "greenpack jsgen/test_vectors/delegate3_schema.go.txt differs from greenpack-rs's");
    eq(generateFromSources([["types.go", types]], "types.go"), g, "greenpack jsgen/test_vectors/gocompat_gen.js");
    eq(generateFromSources([["d", d3]], "delegate3_schema.go"), d, "greenpack jsgen/test_vectors/deleg3_gen.js");
  }],
  ["test schemas are greenpack-rs's", async (io) => {
    for (const [ours, theirs] of [
      ["_schemas/gocompat/types.go", "gocompat/types.go"],
      ["_schemas/deleg3/delegate3_schema.go", "gocompat/deleg3/delegate3_schema.go"],
    ]) {
      const [a, b] = await readAll(io, [`js:${ours}`, `rs:${theirs}`]);
      eq(a, b, `${ours} differs from greenpack-rs ${theirs}`);
    }
  }],
  ["deprecated tags change nothing, as in Go", () => {
    const plain = `package p
type S struct {
	Name string   \`zid:"0"\`
	GPA  struct{} \`zid:"1"\`
	Old  uint32   \`zid:"2"\`
	X    uint8    \`zid:"3" msg:"x"\`
}
`;
    const tagged = `package p
type S struct {
	Name string   \`zid:"0"\`
	GPA  struct{} \`zid:"1" msg:",deprecated"\`
	Old  uint32   \`zid:"2" deprecated:"true"\`
	X    uint8    \`zid:"3" msg:"x,omitempty,deprecated"\`
}
`;
    const out = generateFromSources([["s.go", tagged]], "s.go");
    eq(out, generateFromSources([["s.go", plain]], "s.go"));
    assert(out.includes('["GPA", "", t.skip]') && out.includes('["Old", "Old_zid02_u32", t.u32]'), out);
  }],
  ["generator rejects what greenpack-rs rejects", () => {
    const bad = [
      ["type X struct { A int `zid:\"0\"` }", "type int"],
      ["type X struct { A uint8 `zid:\"1\"` }", "zids must start at 0"],
      ["type X struct { A uint8 `zid:\"0\"`\n B uint8 }", "has no zid"],
      ["type X struct { A map[bool]uint8 }", "a map"],
      ["type X struct { A *uint8 }", "a pointer"],
    ];
    for (const [src, want] of bad) {
      let msg = "accepted";
      try {
        generateFromSources([["x.go", `package p\n${src}\n`]], "x.go");
      } catch (e) {
        msg = e.message;
      }
      assert(msg.includes(want), `${src}: ${msg}`);
    }
  }],

  ["native map schemas and Go vectors", async (io) => {
    const src = await io.read("js:_schemas/mapcases/types.go");
    const generated = generateFromSources([["types.go", src]], "types.go", "../src/index.js");
    eq(generated, await io.read("js:generated/mapcases_gen.js"));
    const {Table} = await import("../generated/mapcases_gen.js");
    const rows = (await io.read("js:test/maps.txt")).trim().split("\n");
    const v = zero(Table);
    v.Counts = new Map([["b",1n],["a",2n]]);
    eq(strictErr(Table, encode(Table, v)), "NonCanonical");
    eq(decodeStrict(Table, encodeStrict(Table, v)).Counts.get("b"), 1n);
    registry.set("mapcases.Table", Table);
    try {
      const inputs = rows.map(row => row.split("|")[0]).join("\n");
      const strict = rows.map(row => row.split("|")[1]).join("\n");
      checkLenient(inputs);
      checkStrict("", inputs, strict);
    } finally { registry.delete("mapcases.Table"); }
  }],

  // ---- Go and Rust → JavaScript ----
  ["Go golden vectors", async (io) => {
    assert(checkGolden(await io.read(V + "golden.txt")) > 200, "too few");
  }],
  ["Rust golden vectors", async (io) => {
    assert(checkGolden(await io.read(V + "rust_golden.txt")) > 200, "too few");
  }],
  ["vector types are the registry's", async (io) => {
    const names = new Set(lines(await io.read(V + "golden.txt")).map((l) => l[0]));
    eq([...names].sort().join(","), [...registry.keys()].sort().join(","));
  }],
  ["Go lenient verdicts", async (io) => {
    const { ok, err } = checkLenient(await io.read(V + "lenient.txt"));
    assert(ok > 1000 && err > 1000, `corpus too small: ${ok} ok, ${err} err`);
  }],
  ["Rust lenient verdicts", async (io) => {
    const { ok, err } = checkLenient(await io.read(V + "rust_lenient.txt"));
    assert(ok > 1000 && err > 1000, `corpus too small: ${ok} ok, ${err} err`);
  }],
  ["Go strict verdicts", async (io) => {
    const [g, l, s] = await readAll(io, [V + "golden.txt", V + "lenient.txt", V + "strict.txt"]);
    const { ok, err } = checkStrict(g, l, s);
    assert(ok > 1000 && err > 5000, "corpus too small");
  }],
  ["Rust strict verdicts", async (io) => {
    const [g, l, s] = await readAll(io, [V + "rust_golden.txt", V + "rust_lenient.txt", V + "rust_strict.txt"]);
    const { ok, err } = checkStrict(g, l, s);
    assert(ok > 1000 && err > 5000, "corpus too small");
  }],

  // ---- JavaScript → Go and Rust ----
  ["JavaScript vectors are current", async (io) => {
    const v = js();
    const [g, l, s] = await readAll(io, [V + "js_golden.txt", V + "js_lenient.txt", V + "js_strict.txt"]);
    eq(g === v.golden && l === v.lenient && s === v.strict, true, "js_* vectors stale: npm run vectors");
  }],
  ["JavaScript vectors are self-consistent", () => {
    const v = js();
    checkGolden(v.golden);
    const { ok, err } = checkLenient(v.lenient);
    assert(ok > 1000 && err > 1000, `corpus too small: ${ok} ok, ${err} err`);
    checkStrict(v.golden, v.lenient, v.strict);
  }],
];

