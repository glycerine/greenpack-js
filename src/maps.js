import { writeMapHeader, writeStrBytes, writeUint } from "./write.js";

const encoder = new TextEncoder();

export function mapType(key, elem) {
  if (!/^(string|byte|u?int(8|16|32|64)?)$/.test(key)) throw new TypeError("invalid map key type");
  const bits = key === "byte" ? 8 : Number(key.match(/\d+$/)?.[0] ?? 64);
  return Object.freeze({kind: "map", key, elem, bits, signed: key.startsWith("int")});
}

function signedWidth(v) {
  if (v >= -32n && v <= 127n) return 0;
  for (const n of [1, 2, 4]) if (BigInt.asIntN(n * 8, v) === v) return n;
  return 8;
}

export function readSigned(r, bits) {
  if (r.nil()) return 0n;
  const at = r.pos, lead = r.peek();
  if (lead < 128 || lead >= 224) {
    r.pos++;
    return BigInt(lead < 128 ? lead : lead - 256);
  }
  if (lead < 208 || lead > 211) throw r.err("Type");
  const width = 1 << (lead - 208);
  const start = r.leadAnd(width);
  let n = 0n;
  for (let i = start; i < r.pos; i++) n = (n << 8n) | BigInt(r.buf[i]);
  const v = BigInt.asIntN(8 * width, n);
  r.noncanonical(signedWidth(v) === width, at);
  if (BigInt.asIntN(bits, v) !== v) throw r.errAt("Overflow", at);
  return v;
}

export function compareBytes(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return a.length - b.length;
}

export function writeMap(w, d, map, value) {
  const text = d.key === "string";
  writeMapHeader(w, map.size);
  function emit(k, item) {
    if (text) writeStrBytes(w, k);
    else if (!d.signed) writeUint(w, k);
    else {
      const width = signedWidth(k);
      if (!width) w.byte(Number(k));
      else {
        w.byte(208 + Math.log2(width));
        if (width === 8) w.be64(k);
        else w.be(Number(BigInt.asUintN(8 * width, k)), width);
      }
    }
    value(item);
  }
  const entries = w.strict ? [] : null;
  function add(k, item) {
    if (entries) entries.push([k, item]);
    else emit(k, item);
  }
  for (const [k, item] of map) {
    if (text) {
      if (typeof k !== "string" || /[\ud800-\udfff]/u.test(k)) throw new TypeError("invalid string map key");
      add(encoder.encode(k), item);
    } else {
      if (d.bits === 64 ? typeof k !== "bigint" : !Number.isInteger(k)) throw new TypeError("invalid integer map key");
      const n = BigInt(k);
      if ((d.signed ? BigInt.asIntN : BigInt.asUintN)(d.bits, n) !== n) throw new RangeError("map key overflow");
      add(n, item);
    }
  }
  if (!entries) return;
  entries.sort(([a], [b]) => text ? compareBytes(a, b) : a < b ? -1 : a > b ? 1 : 0);
  for (const [k, item] of entries) emit(k, item);
}

export function readMap(r, d, cost, value) {
  const start = r.pos;
  const n = r.readMapHeader();
  const text = d.key === "string";
  const charge = n * (16 + (text ? 16 : d.bits / 8) + cost);
  if (charge > r.budget) throw r.errAt("TooLarge", start);
  r.budget -= charge;
  const result = new Map();
  let last;
  r.depth++;
  for (let i = 0; i < n; i++) {
    const at = r.pos;
    let key;
    if (text) {
      key = r.readString();
      if (typeof key !== "string") throw r.errAt("Utf8", at);
      if (r.strict) {
        const bytes = encoder.encode(key);
        if (i && compareBytes(last, bytes) >= 0) throw r.errAt("NonCanonical", at);
        last = bytes;
      }
    } else {
      key = d.signed ? readSigned(r, d.bits) : r.readU64();
      if (!d.signed && BigInt.asUintN(d.bits, key) !== key) throw r.errAt("Overflow", at);
      if (d.bits < 64) key = Number(key);
      r.noncanonical(!i || key > last, at);
      last = key;
    }
    result.set(key, value());
  }
  r.depth--;
  return result;
}
