// Type descriptors and the codec that walks them. Generated code declares
// each struct's field table with struct(); everything else is here.

import { GreenpackError } from "./errors.js";
import { GoTime, isDuration } from "./time.js";
import {
  Writer,
  writeMapHeader,
  writeArrayHeader,
  writeUint,
  writeBool,
  writeStrBytes,
  writeBin,
  writeTime,
  writeDuration,
} from "./write.js";
import { mapType, writeMap, readMap } from "./maps.js";
import { Reader, FIELD, DONE, checkCritical, STRICT_MAX_DEPTH, LENIENT_MAX_DEPTH } from "./read.js";

const encoder = new TextEncoder();

/** Field types. Named Go types use their underlying type's descriptor. */
export const t = Object.freeze({
  u8: Object.freeze({ kind: "uint", bits: 8 }),
  u16: Object.freeze({ kind: "uint", bits: 16 }),
  u32: Object.freeze({ kind: "uint", bits: 32 }),
  u64: Object.freeze({ kind: "uint", bits: 64 }),
  bool: Object.freeze({ kind: "bool" }),
  str: Object.freeze({ kind: "str" }),
  /** []byte */
  bin: Object.freeze({ kind: "bin" }),
  /** [n]byte */
  bytes: (n) => Object.freeze({ kind: "bytes", n }),
  time: Object.freeze({ kind: "time" }),
  dur: Object.freeze({ kind: "dur" }),
  map: mapType,
  slice: (elem) => Object.freeze({ kind: "slice", elem }),
  /** struct{}, msg:"-" and negative zids: a slot in the field table, never written. */
  skip: Object.freeze({ kind: "skip" }),
});

/**
 * A struct type. fields() returns Go's field table, in its order: zid
 * fields at index = zid, then placeholders ([goName, "", t.skip]); without
 * zids, source order. It is a function so that structs may refer to
 * structs declared later.
 * @param {string} name the Go type name
 * @param {{hasZids: boolean, numZids: number}} info
 * @param {() => [string, string, object][]} fields [Go field name, key, type]
 */
export function struct(name, info, fields) {
  let table = null;
  const d = {
    kind: "struct",
    name,
    hasZids: info.hasZids,
    numZids: info.numZids,
    /** The resolved field table and decoding schema. */
    get table() {
      if (table === null) table = buildTable(d, fields());
      return table;
    },
  };
  return Object.freeze(d);
}

function buildTable(d, rows) {
  const fields = rows.map(([name, key, type]) => {
    const keyBytes = encoder.encode(key);
    const w = new Writer(keyBytes.length + 5);
    writeStrBytes(w, keyBytes);
    return { name, key, type, keyBytes, encodedKey: w.result() };
  });
  const keyIndex = new Map();
  fields.forEach((f, i) => {
    let s = "";
    for (const c of f.keyBytes) s += String.fromCharCode(c);
    if (!keyIndex.has(s)) keyIndex.set(s, i);
  });
  const first = fields[0];
  const critical =
    first !== undefined &&
    d.hasZids &&
    first.name === "Critical" &&
    first.type.kind === "slice" &&
    first.type.elem.kind === "uint" &&
    first.type.elem.bits === 16;
  return {
    fields,
    live: fields.filter((f) => f.type.kind !== "skip"),
    schema: {
      keys: fields.map((f) => f.keyBytes),
      keyIndex,
      skip: fields.map((f) => f.type.kind === "skip"),
      hasZids: d.hasZids,
      numZids: d.numZids,
    },
    critical,
  };
}

// ---- zero values and emptiness ----

/** The zero value of a type: what a missing field decodes to. */
export function zero(d) {
  switch (d.kind) {
    case "map":
      return new Map();
    case "uint":
      return d.bits === 64 ? 0n : 0;
    case "bool":
      return false;
    case "str":
      return "";
    case "bin":
      return new Uint8Array(0);
    case "bytes":
      return new Uint8Array(d.n);
    case "time":
      return GoTime.ZERO;
    case "dur":
      return 0n;
    case "slice":
      return [];
    case "struct": {
      const o = {};
      for (const f of d.table.live) o[f.name] = zero(f.type);
      return o;
    }
  }
  throw new TypeError(`greenpack: no zero value for ${d.kind}`);
}

/** Whether the writer omits a field of this type holding v. */
export function isEmpty(d, v) {
  switch (d.kind) {
    case "map":
      return v.size === 0;
    case "uint":
      return d.bits === 64 ? v === 0n : v === 0;
    case "bool":
      return !v;
    case "str":
    case "bin":
    case "slice":
      return v.length === 0;
    case "bytes":
      return d.n === 0;
    case "time":
      return v.isZero();
    case "dur":
    case "struct":
      return false;
    case "skip":
      return true;
  }
  return false;
}

// ---- encoding ----

const MAX = { 8: 0xff, 16: 0xffff, 32: 0xffffffff };

function bad(path, want, v) {
  const got = v === null ? "null" : Array.isArray(v) ? "array" : typeof v;
  return new TypeError(`greenpack: ${path}: want ${want}, got ${got}`);
}

function wellFormed(s) {
  if (typeof s.isWellFormed === "function") return s.isWellFormed();
  return !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/.test(s);
}

/** Checks v against d, so the writer never writes a wrong value. */
function check(d, v, path) {
  switch (d.kind) {
    case "map":
      if (!(v instanceof Map)) throw bad(path, "a Map", v);
      return;
    case "uint":
      if (d.bits === 64) {
        if (typeof v !== "bigint") throw bad(path, "a bigint (uint64)", v);
        if (v < 0n || v > 0xffffffffffffffffn) throw new RangeError(`greenpack: ${path}: ${v} is not a uint64`);
      } else {
        if (typeof v !== "number") throw bad(path, `a number (uint${d.bits})`, v);
        if (!Number.isInteger(v) || v < 0 || v > MAX[d.bits]) {
          throw new RangeError(`greenpack: ${path}: ${v} is not a uint${d.bits}`);
        }
      }
      return;
    case "bool":
      if (typeof v !== "boolean") throw bad(path, "a boolean", v);
      return;
    case "str":
      if (typeof v !== "string") throw bad(path, "a string", v);
      if (!wellFormed(v)) throw new RangeError(`greenpack: ${path}: a lone UTF-16 surrogate cannot be encoded`);
      return;
    case "bin":
      if (!(v instanceof Uint8Array)) throw bad(path, "a Uint8Array", v);
      return;
    case "bytes":
      if (!(v instanceof Uint8Array)) throw bad(path, `a Uint8Array of length ${d.n}`, v);
      if (v.length !== d.n) throw new RangeError(`greenpack: ${path}: length ${v.length}, want ${d.n}`);
      return;
    case "time":
      if (!(v instanceof GoTime)) throw bad(path, "a GoTime", v);
      return;
    case "dur":
      if (!isDuration(v)) throw bad(path, "a bigint (int64 nanoseconds)", v);
      return;
    case "slice":
      if (!Array.isArray(v)) throw bad(path, "an array", v);
      return;
    case "struct":
      if (typeof v !== "object" || v === null || Array.isArray(v)) throw bad(path, `an object (${d.name})`, v);
      return;
  }
}

function writeValue(w, d, v, path) {
  check(d, v, path);
  switch (d.kind) {
    case "map":
      return writeMap(w, d, v, (item) => writeValue(w, d.elem, item, path));
    case "uint":
      return writeUint(w, v);
    case "bool":
      return writeBool(w, v);
    case "str":
      return writeStrBytes(w, encoder.encode(v));
    case "bin":
    case "bytes":
      return writeBin(w, v);
    case "time":
      return writeTime(w, v);
    case "dur":
      return writeDuration(w, v);
    case "slice":
      writeArrayHeader(w, v.length);
      for (let i = 0; i < v.length; i++) writeValue(w, d.elem, v[i], `${path}[${i}]`);
      return;
    case "struct":
      return writeStruct(w, d, v, path);
  }
}

function writeStruct(w, d, v, path) {
  const { live } = d.table;
  const present = [];
  for (const f of live) {
    const fv = v[f.name];
    check(f.type, fv, `${path}.${f.name}`);
    if (!isEmpty(f.type, fv)) present.push(f);
  }
  writeMapHeader(w, present.length);
  for (const f of present) {
    w.bytes(f.encodedKey);
    writeValue(w, f.type, v[f.name], `${path}.${f.name}`);
  }
}

/**
 * The greenpack encoding of v, a value of struct type T.
 * @returns {Uint8Array}
 */
export function encode(T, v) {
  const w = new Writer();
  writeValue(w, T, v, T.name);
  return w.result();
}

/** Sort ordinary maps by wire key order, recursively. */
export function encodeStrict(T, v) {
  const w = new Writer();
  w.strict = true;
  writeValue(w, T, v, T.name);
  return w.result();
}

// ---- decoding ----

/** Rough bytes per element, for the allocation budget. */
function cost(d) {
  switch (d.kind) {
    case "map":
      return 8;
    case "uint":
      return d.bits / 8;
    case "bool":
      return 1;
    case "bytes":
      return d.n;
    case "time":
      return 16;
    case "dur":
      return 8;
    case "struct": {
      let n = 0;
      for (const f of d.table.live) n += cost(f.type);
      return Math.max(8, Math.ceil(n / 8) * 8);
    }
    default:
      return 24; // strings, byte slices, slices
  }
}

/** Decodes a value of type d, given the old value (decoded into, as Go). */
function readValue(r, d, old) {
  switch (d.kind) {
    case "map":
      if (r.depth >= (r.strict ? STRICT_MAX_DEPTH : LENIENT_MAX_DEPTH)) throw r.err("Depth");
      return readMap(r, d, cost(d.elem), () => readValue(r, d.elem, zero(d.elem)));
    case "uint":
      switch (d.bits) {
        case 8:
          return r.readU8();
        case 16:
          return r.readU16();
        case 32:
          return r.readU32();
        default:
          return r.readU64();
      }
    case "bool":
      return r.readBool();
    case "str":
      return r.readString();
    case "bin":
      return r.readBin();
    case "bytes":
      return r.readExact(d.n);
    case "time":
      return r.readTime();
    case "dur":
      return r.readDuration();
    case "slice":
      return r.readSlice(
        old,
        cost(d.elem),
        () => zero(d.elem),
        (e) => readValue(r, d.elem, e),
      );
    case "struct":
      readStruct(r, d, old);
      return old;
  }
  throw new TypeError(`greenpack: cannot decode ${d.kind}`);
}

/** Decodes a struct into the object o, as the generated Rust decode_into. */
function readStruct(r, d, o) {
  const { fields, schema, critical } = d.table;
  const dec = r.beginStruct(schema);
  for (;;) {
    const step = dec.next(r);
    if (step === DONE) break;
    const f = fields[dec.index];
    o[f.name] = readValue(r, f.type, o[f.name]);
    if (step === FIELD) dec.checkPresent(r, isEmpty(f.type, o[f.name]));
  }
  if (critical) checkCritical(r, o.Critical, d.numZids);
}

/**
 * Decodes all of input as one T under the strict profile: exactly one
 * accepted encoding per value, nothing after the object.
 * @param {Uint8Array} input
 */
export function decodeStrict(T, input) {
  const r = new Reader(input, true);
  const v = zero(T);
  readStruct(r, T, v);
  if (r.pos !== input.length) throw new GreenpackError("Trailing", r.pos);
  return v;
}

/**
 * Decodes one T from the front of input as Go greenpack's UnmarshalMsg
 * would; returns it and the bytes after it.
 * @param {Uint8Array} input
 * @returns {{value: object, rest: Uint8Array}}
 */
export function decodeLenient(T, input) {
  const r = new Reader(input, false);
  r.invalidString = invalidString;
  const v = zero(T);
  readStruct(r, T, v);
  // Duplicate keys and shrinking slices may discard malformed strings.
  if (r.badUtf8 >= 0 && hasInvalidString(v)) r.finish();
  return { value: v, rest: input.subarray(r.pos) };
}

const invalidString = Symbol("invalid UTF-8");

function hasInvalidString(value) {
  if (value === invalidString) return true;
  if (typeof value !== "object" || value instanceof Uint8Array || value instanceof GoTime) return false;
  if (value instanceof Map) return Array.from(value.values()).some(hasInvalidString);
  if (Array.isArray(value)) return value.some(hasInvalidString);
  return Object.values(value).some(hasInvalidString);
}
