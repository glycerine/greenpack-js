// The reader, in two modes. A port of greenpack-rs's read.rs, check for
// check, so that verdicts, error kinds and error offsets are the same.
//
// - Lenient reproduces what Go greenpack's generated UnmarshalMsg accepts,
//   and the values it produces (greenpack-rs PLAN.md §4.1, §4.5).
// - Strict is the security profile (PLAN.md §4.2): exactly one accepted
//   encoding per value.

import { compareBytes, readSigned } from "./maps.js";
import { GreenpackError } from "./errors.js";
import { GoTime } from "./time.js";
import { TIME_EXT, DURATION_EXT } from "./write.js";

/** Strict nesting limit. */
export const STRICT_MAX_DEPTH = 64;
/** Lenient nesting limit (Go has none; only absurd inputs reach it). */
export const LENIENT_MAX_DEPTH = 512;

const NIL = 0xc0;
const strictUtf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * Parses a key exactly as Go's fmt "%s_zid%02d_%s" (or "%s__%s") formats
 * it, from the right: the name may contain underscores.
 * @param {Uint8Array} key
 * @returns {{name: Uint8Array, zid: bigint | null, clue: Uint8Array} | null}
 */
export function parseKey(key) {
  const p = key.lastIndexOf(0x5f);
  if (p < 0) return null;
  const head = key.subarray(0, p);
  const clue = key.subarray(p + 1);
  if (clue.length !== 3) return null;
  for (const c of clue) if (!((c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39))) return null;
  let name;
  let zid = null;
  if (head.length > 0 && head[head.length - 1] === 0x5f) {
    name = head.subarray(0, head.length - 1);
  } else {
    const q = head.lastIndexOf(0x5f);
    if (q < 0) return null;
    const d = head.subarray(q + 1);
    if (d.length < 3 || d[0] !== 0x7a || d[1] !== 0x69 || d[2] !== 0x64) return null; // "zid"
    const digits = d.subarray(3);
    if (digits.length < 2 || (digits.length > 2 && digits[0] === 0x30)) return null;
    let z = 0n;
    for (const c of digits) {
      if (c < 0x30 || c > 0x39) return null;
      z = z * 10n + BigInt(c - 0x30);
      if (z > 0xffffffffffffffffn) return null; // overflows u64
    }
    zid = z;
    name = head.subarray(0, q);
  }
  if (name.length === 0) return null;
  for (const c of name) {
    const ok = (c >= 0x30 && c <= 0x39) || (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || c === 0x5f;
    if (!ok) return null;
  }
  return { name, zid, clue };
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** A cursor over the input, plus the decoding mode. */
export class Reader {
  /**
   * @param {Uint8Array} buf
   * @param {boolean} strict
   */
  constructor(buf, strict) {
    this.buf = buf;
    this.view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    this.pos = 0;
    this.strict = strict;
    /** Go's AlwaysNil: while above zero, every read returns the zero value. */
    this.nilDepth = 0;
    this.depth = 0;
    /** Bytes of element storage slices may still allocate. */
    this.budget = buf.length * 64 + (1 << 20);
    /** Lenient: where the first invalid UTF-8 string was (reported last). */
    this.badUtf8 = -1;
    this.invalidString = "";
  }

  remaining() {
    return this.buf.length - this.pos;
  }

  errAt(kind, at) {
    return new GreenpackError(kind, at);
  }

  err(kind) {
    return new GreenpackError(kind, this.pos);
  }

  peek() {
    if (this.pos >= this.buf.length) throw this.err("Short");
    return this.buf[this.pos];
  }

  /** Consumes the lead byte and the n bytes after it; returns their offset. */
  leadAnd(n) {
    if (this.remaining() < 1 + n) throw this.err("Short");
    const at = this.pos + 1;
    this.pos += 1 + n;
    return at;
  }

  take(n, start) {
    if (this.remaining() < n) throw this.errAt("Short", start);
    const s = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return s;
  }

  /** True if the value is nil (nil mode, or a consumed 0xc0 when lenient). */
  nil() {
    if (this.nilDepth > 0) return true;
    if (this.pos < this.buf.length && this.buf[this.pos] === NIL) {
      if (this.strict) throw this.err("Nil");
      this.pos += 1;
      return true;
    }
    return false;
  }

  noncanonical(minimal, start) {
    if (this.strict && !minimal) throw this.errAt("NonCanonical", start);
  }

  /**
   * A length header. fix is [base, max] or null; b8 a lead byte or null.
   * A form is shortest when its length exceeds what the next smaller
   * form holds.
   */
  lenHeader(fix, b8, b16, b32) {
    const start = this.pos;
    const lead = this.peek();
    const fixMax = fix ? fix[1] : null;
    let n;
    let below;
    if (fix && lead >= fix[0] && lead <= fix[0] + fix[1]) {
      this.pos += 1;
      n = lead - fix[0];
      below = null;
    } else if (b8 !== null && lead === b8) {
      n = this.buf[this.leadAnd(1)];
      below = fixMax;
    } else if (lead === b16) {
      n = this.view.getUint16(this.leadAnd(2));
      below = b8 !== null ? 0xff : fixMax;
    } else if (lead === b32) {
      n = this.view.getUint32(this.leadAnd(4));
      below = 0xffff;
    } else {
      throw this.errAt("Type", start);
    }
    this.noncanonical(below === null || n > below, start);
    return n;
  }

  // ---- headers ----

  readMapHeader() {
    if (this.nil()) return 0;
    const start = this.pos;
    const n = this.lenHeader([0x80, 0x0f], null, 0xde, 0xdf);
    if (n > Math.floor(this.remaining() / 2)) throw this.errAt("Short", start);
    return n;
  }

  readArrayHeader() {
    if (this.nil()) return 0;
    const start = this.pos;
    const n = this.lenHeader([0x90, 0x0f], null, 0xdc, 0xdd);
    if (n > this.remaining()) throw this.errAt("Short", start);
    return n;
  }

  // ---- scalars ----

  /** An unsigned integer of any width, as a bigint; nil is 0 when lenient. */
  readU64() {
    if (this.nil()) return 0n;
    const start = this.pos;
    const lead = this.peek();
    let v;
    let minimal;
    if (lead <= 0x7f) {
      this.pos += 1;
      return BigInt(lead);
    } else if (lead === 0xcc) {
      v = BigInt(this.buf[this.leadAnd(1)]);
      minimal = v > 0x7fn;
    } else if (lead === 0xcd) {
      v = BigInt(this.view.getUint16(this.leadAnd(2)));
      minimal = v > 0xffn;
    } else if (lead === 0xce) {
      v = BigInt(this.view.getUint32(this.leadAnd(4)));
      minimal = v > 0xffffn;
    } else if (lead === 0xcf) {
      v = this.view.getBigUint64(this.leadAnd(8));
      minimal = v > 0xffffffffn;
    } else {
      throw this.errAt("Type", start);
    }
    this.noncanonical(minimal, start);
    return v;
  }

  readUintMax(max) {
    const start = this.pos;
    const v = this.readU64();
    if (v > max) throw this.errAt("Overflow", start);
    return Number(v);
  }

  readU8() {
    return this.readUintMax(0xffn);
  }

  readU16() {
    return this.readUintMax(0xffffn);
  }

  readU32() {
    return this.readUintMax(0xffffffffn);
  }

  readBool() {
    if (this.nil()) return false;
    const b = this.peek();
    if (b === 0xc3 || b === 0xc2) {
      this.pos += 1;
      return b === 0xc3;
    }
    throw this.err("Type");
  }

  strBytes() {
    const start = this.pos;
    const n = this.lenHeader([0xa0, 0x1f], 0xd9, 0xda, 0xdb);
    return this.take(n, start);
  }

  /**
   * A string; nil is "" when lenient. Invalid UTF-8 is an error in both
   * modes; when lenient it is reported by finish(), after the rest decodes,
   * so that every other verdict is Go's.
   */
  readString() {
    if (this.nil()) return "";
    const start = this.pos;
    const b = this.strBytes();
    try {
      return strictUtf8.decode(b);
    } catch {
      if (this.strict) throw this.errAt("Utf8", start);
      if (this.badUtf8 < 0) this.badUtf8 = start;
      return this.invalidString;
    }
  }

  /** Ends a decode: reports a deferred invalid-UTF-8 error. */
  finish() {
    if (this.badUtf8 >= 0) throw this.errAt("Utf8", this.badUtf8);
  }

  binBytes() {
    const start = this.pos;
    const n = this.lenHeader(null, 0xc4, 0xc5, 0xc6);
    return this.take(n, start);
  }

  /** Binary data, copied; nil is empty when lenient. */
  readBin() {
    if (this.nil()) return new Uint8Array(0);
    return new Uint8Array(this.binBytes());
  }

  /** A [n]byte field: bin of exactly n bytes; nil is zeros when lenient. */
  readExact(n) {
    if (this.nil()) return new Uint8Array(n);
    const start = this.pos;
    const len = this.lenHeader(null, 0xc4, 0xc5, 0xc6);
    if (len !== n) throw this.errAt("ArrayLength", start);
    return new Uint8Array(this.take(n, start));
  }

  /** A time.Time (ext 5); nil is Go's zero time when lenient. */
  readTime() {
    if (this.nil()) return GoTime.ZERO;
    const start = this.pos;
    // Go checks the length before the prefix.
    if (this.remaining() < 15) throw this.err("Short");
    const b = this.buf;
    const p = this.pos;
    if (b[p] !== 0xc7 || b[p + 1] !== 12) throw this.err("Type");
    if (b[p + 2] !== TIME_EXT) throw this.err("Ext");
    const sec = this.view.getBigInt64(p + 3);
    const raw = this.view.getUint32(p + 11);
    this.pos += 15;
    if (this.strict) {
      if (raw >= 1e9) throw this.errAt("NonCanonical", start);
      return new GoTime(sec, raw);
    }
    return GoTime.fromUnixNormalized(sec, BigInt(raw | 0));
  }

  /** A time.Duration (ext 7), as bigint nanoseconds; nil is 0n when lenient. */
  readDuration() {
    if (this.nil()) return 0n;
    const start = this.pos;
    if (this.remaining() < 4) throw this.err("Short");
    const b = this.buf;
    const p = this.pos;
    if (b[p] !== 0xc7) throw this.err("Type");
    const n = b[p + 1];
    if (n > 9) throw this.err("Type");
    if (this.remaining() < n + 3) throw this.err("Short");
    if (b[p + 2] !== DURATION_EXT) throw this.err("Ext");
    if (this.strict && !(n === 9 && b[p + 3] === 0xd3)) throw this.errAt("NonCanonical", start);
    const v = this.readInt64In(p + 3, n, start + 3);
    this.pos += 3 + n;
    return v;
  }

  /** Go's ReadInt64Bytes over a duration's n-byte payload at p (lenient). */
  readInt64In(p, n, errAt) {
    if (n < 1) throw this.errAt("Short", errAt);
    const lead = this.buf[p];
    const need = (k) => {
      if (n < 1 + k) throw this.errAt("Short", errAt);
    };
    if (lead === NIL) return 0n;
    if (lead <= 0x7f) return BigInt(lead);
    if (lead >= 0xe0) return BigInt(lead - 256);
    switch (lead) {
      case 0xd0:
        need(1);
        return BigInt(this.view.getInt8(p + 1));
      case 0xd1:
        need(2);
        return BigInt(this.view.getInt16(p + 1));
      case 0xd2:
        need(4);
        return BigInt(this.view.getInt32(p + 1));
      case 0xd3:
        need(8);
        return this.view.getBigInt64(p + 1);
    }
    throw this.errAt("Type", errAt);
  }

  // ---- composites ----

  /**
   * A slice, decoded in place as Go does: a slice not longer than before
   * keeps (and decodes into) its first elements; a longer one starts from
   * fresh zero values.
   * @param {any[]} v the current slice
   * @param {number} cost bytes charged per element
   * @param {() => any} zero a fresh zero element
   * @param {(old: any) => any} elem decodes one element, given the old one
   */
  readSlice(v, cost, zero, elem) {
    const start = this.pos;
    const n = this.readArrayHeader();
    if (n <= v.length) {
      v.length = n;
    } else {
      const bytes = n * Math.max(cost, 1);
      if (bytes > this.budget) throw this.errAt("TooLarge", start);
      this.budget -= bytes;
      v = new Array(n);
      for (let i = 0; i < n; i++) v[i] = zero();
    }
    for (let i = 0; i < v.length; i++) v[i] = elem(v[i]);
    return v;
  }

  /** Starts decoding a struct (a map); see StructDecoder. */
  beginStruct(schema) {
    const limit = this.strict ? STRICT_MAX_DEPTH : LENIENT_MAX_DEPTH;
    if (this.depth >= limit) throw this.err("Depth");
    this.depth += 1;
    const total = this.readMapHeader();
    return new StructDecoder(schema, total);
  }

  /** A map key's raw bytes. Lenient: nil is the empty key; a bin key fails as in Go. */
  readKey() {
    if (!this.strict && this.pos < this.buf.length && this.buf[this.pos] === NIL) {
      this.pos += 1;
      return new Uint8Array(0);
    }
    const start = this.pos;
    const lead = this.peek();
    if ((lead >= 0xa0 && lead <= 0xbf) || (lead >= 0xd9 && lead <= 0xdb)) return this.strBytes();
    if (lead >= 0xc4 && lead <= 0xc6 && !this.strict) throw this.errAt("Short", start); // Go retries as bin: always short
    if (this.strict) throw this.errAt("BadKey", start);
    throw this.errAt("Type", start);
  }

  // ---- skipping unknown values ----

  /** Skips one value: Go's msgp.Skip when lenient, the strict rules when strict. */
  skip() {
    if (this.strict) this.skipStrict();
    else this.skipLenient();
  }

  skipLenient() {
    let pending = 1;
    while (pending > 0) {
      pending -= 1;
      const start = this.pos;
      const lead = this.peek();
      const b = this.buf;
      const be = (n) => {
        if (b.length - start < 1 + n) throw this.errAt("Short", start);
        let v = 0;
        for (let i = 1; i <= n; i++) v = v * 256 + b[start + i];
        return v;
      };
      let size;
      let children = 0;
      if (lead <= 0x7f || lead >= 0xe0 || lead === 0xc0 || lead === 0xc2 || lead === 0xc3) size = 1;
      else if (lead <= 0x8f) [size, children] = [1, 2 * (lead & 0x0f)];
      else if (lead <= 0x9f) [size, children] = [1, lead & 0x0f];
      else if (lead <= 0xbf) size = 1 + (lead & 0x1f);
      else
        switch (lead) {
          case 0xc1:
            throw this.err("InvalidPrefix");
          case 0xc4:
          case 0xd9:
            size = 2 + be(1);
            break;
          case 0xc5:
          case 0xda:
            size = 3 + be(2);
            break;
          case 0xc6:
          case 0xdb:
            size = 5 + be(4);
            break;
          case 0xc7:
            size = 3 + be(1);
            break;
          case 0xc8:
            size = 4 + be(2);
            break;
          case 0xc9:
            size = 6 + be(4);
            break;
          case 0xca:
            size = 5;
            break;
          case 0xcb:
            size = 9;
            break;
          case 0xcc:
          case 0xd0:
            size = 2;
            break;
          case 0xcd:
          case 0xd1:
            size = 3;
            break;
          case 0xce:
          case 0xd2:
            size = 5;
            break;
          case 0xcf:
          case 0xd3:
            size = 9;
            break;
          case 0xd4:
            size = 3;
            break;
          case 0xd5:
            size = 4;
            break;
          case 0xd6:
            size = 6;
            break;
          case 0xd7:
            size = 10;
            break;
          case 0xd8:
            size = 18;
            break;
          case 0xdc:
            [size, children] = [3, be(2)];
            break;
          case 0xdd:
            [size, children] = [5, be(4)];
            break;
          case 0xde:
            [size, children] = [3, 2 * be(2)];
            break;
          case 0xdf:
            [size, children] = [5, 2 * be(4)];
            break;
        }
      if (this.remaining() < size) throw this.err("Short");
      this.pos += size;
      pending += children;
    }
  }

  skipStrict(ordinary = false) {
    if (this.depth >= STRICT_MAX_DEPTH) throw this.err("Depth");
    const start = this.pos;
    const lead = this.peek();
    if (lead === NIL) throw this.err("Nil");
    if (lead <= 0x7f || (lead >= 0xcc && lead <= 0xcf)) {
      this.readU64();
    } else if (lead === 0xc2 || lead === 0xc3) {
      this.readBool();
    } else if ((lead >= 0xa0 && lead <= 0xbf) || (lead >= 0xd9 && lead <= 0xdb)) {
      const b = this.strBytes();
      try {
        strictUtf8.decode(b);
      } catch {
        throw this.errAt("Utf8", start);
      }
    } else if (lead >= 0xc4 && lead <= 0xc6) {
      this.binBytes();
    } else if ((lead >= 0x90 && lead <= 0x9f) || lead === 0xdc || lead === 0xdd) {
      const n = this.readArrayHeader();
      this.depth += 1;
      for (let i = 0; i < n; i++) this.skipStrict();
      this.depth -= 1;
    } else if ((lead >= 0x80 && lead <= 0x8f) || lead === 0xde || lead === 0xdf) {
      const n = this.readMapHeader();
      this.depth++;
      let family, last;
      for (let i = 0; i < n; i++) {
        const at = this.pos, b = this.peek();
        let clue = false;
        if ((b >= 160 && b <= 191) || (b >= 217 && b <= 219)) {
          const raw = this.strBytes();
          try { strictUtf8.decode(raw); } catch { throw this.errAt("Utf8", at); }
          const id = parseKey(raw)?.zid;
          if (!i) family = !ordinary && id != null ? "record" : "text";
          if (family === "record") {
            if (id == null) throw this.errAt("BadKey", at);
            this.noncanonical(!i || id > last, at);
            last = id;
            clue = mapClue(raw);
          } else {
            if (family !== "text") throw this.errAt("Type", at);
            this.noncanonical(!i || compareBytes(last, raw) < 0, at);
            last = raw;
          }
        } else {
          if (family === "record" || family === "text") throw this.err("Type");
          const signed = b >= 224 || (b >= 208 && b <= 211);
          const unsigned = b >= 204 && b <= 207;
          if ((signed && family === "uint") || (unsigned && family === "int")) throw this.err("Type");
          if (signed || unsigned) family = signed ? "int" : "uint";
          const k = signed ? readSigned(this, 64) : this.readU64();
          this.noncanonical(!i || k > last, at);
          last = k;
        }
        this.skipStrict(clue);
      }
      this.depth--;
    } else if (lead === 0xc7) {
      const b = this.buf;
      const p = this.pos;
      if (b.length - p >= 3 && b[p + 1] === 12 && b[p + 2] === TIME_EXT) this.readTime();
      else if (b.length - p >= 3 && b[p + 1] === 9 && b[p + 2] === DURATION_EXT) this.readDuration();
      else throw this.err("Ext");
    } else if (lead === 0xc1) {
      throw this.err("InvalidPrefix");
    } else if (lead === 0xc8 || lead === 0xc9 || (lead >= 0xd4 && lead <= 0xd8)) {
      throw this.err("Ext");
    } else {
      throw this.err("Type"); // signed ints, floats
    }
  }
}

/** Step kinds returned by StructDecoder.next. */
export const FIELD = 0;
export const MISSING = 1;
export const DONE = 2;

/**
 * The per-struct decoding loop. It follows Go's generated UnmarshalMsg:
 * first the encoded fields, then each missing field read as nil, with the
 * same counting.
 */
export class StructDecoder {
  /**
   * @param {{keys: Uint8Array[], keyIndex: Map<string, number>, skip: boolean[], hasZids: boolean, numZids: number}} schema
   * @param {number} total the map's entry count
   */
  constructor(schema, total) {
    this.schema = schema;
    this.encodedLeft = total;
    // Go: maxFields - totalEncodedFields, in uint32 (it wraps).
    this.missingLeft = (schema.keys.length - total) >>> 0;
    this.nextMiss = -1;
    this.found = new Uint8Array(schema.keys.length);
    this.lastZid = null;
    /** Where the key of the field last returned starts. */
    this.keyAt = 0;
    /** The index of the field last returned. */
    this.index = 0;
  }

  /**
   * The next step: FIELD or MISSING (with this.index set), or DONE.
   * Unknown keys and placeholder fields are skipped here.
   * @param {Reader} r
   */
  next(r) {
    const s = this.schema;
    const n = s.keys.length;
    for (;;) {
      if (this.encodedLeft === 0 && this.missingLeft === 0) return this.done(r);
      if (this.encodedLeft > 0) {
        this.encodedLeft -= 1;
        const kstart = r.pos;
        const key = r.readKey();
        const idx = r.strict ? this.strictKey(r, key, kstart) : lookup(s, key);
        if (idx !== -1 && !s.skip[idx]) {
          this.found[idx] = 1;
          this.keyAt = kstart;
          this.index = idx;
          return FIELD;
        }
        if (r.strict) r.skipStrict(mapClue(key));
        else r.skipLenient();
      } else {
        let m = this.nextMiss;
        if (m === -1) {
          r.nilDepth += 1;
          m = 0;
        }
        while (m < n && (this.found[m] || s.skip[m])) m += 1;
        this.nextMiss = m;
        if (m === n) return this.done(r);
        this.missingLeft -= 1;
        this.found[m] = 1;
        this.index = m;
        return MISSING;
      }
    }
  }

  done(r) {
    if (this.nextMiss !== -1) {
      r.nilDepth -= 1;
      this.nextMiss = -1;
    }
    this.encodedLeft = 0;
    this.missingLeft = 0;
    r.depth -= 1;
    return DONE;
  }

  /** Strict rules 2, 3 and 4: the field index, or -1 for an unknown zid. */
  strictKey(r, key, at) {
    const s = this.schema;
    let zid;
    if (s.hasZids) {
      const k = parseKey(key);
      if (k === null || k.zid === null) throw r.errAt("BadKey", at);
      zid = k.zid;
    } else {
      // Without zids there is no evolution: keys must be known, and their
      // order is the field order.
      if (parseKey(key) === null) throw r.errAt("BadKey", at);
      const i = lookup(s, key);
      if (i === -1) throw r.errAt("BadKey", at);
      zid = BigInt(i);
    }
    if (this.lastZid !== null && zid <= this.lastZid) throw r.errAt("NonCanonical", at);
    this.lastZid = zid;
    const known = s.hasZids ? s.numZids : s.keys.length;
    if (zid >= BigInt(known)) return -1;
    const i = Number(zid);
    if (!s.skip[i] && !bytesEqual(s.keys[i], key)) throw r.errAt("KeyMismatch", at);
    return i;
  }

  /** Strict rule 13: after decoding a present field, whether it is empty. */
  checkPresent(r, empty) {
    if (r.strict && empty) throw r.errAt("NonCanonical", this.keyAt);
  }
}

function lookup(schema, key) {
  let s = "";
  for (const c of key) s += String.fromCharCode(c);
  const i = schema.keyIndex.get(s);
  return i === undefined ? -1 : i;
}

/** The deleg3 Critical rule, strict only: a listed zid at or above numZids. */
export function checkCritical(r, critical, numZids) {
  if (r.strict && critical.some((z) => z >= numZids)) throw r.err("Version");
}

function mapClue(key) {
  return key.at(-4) === 95 && key.at(-3) === 109 && key.at(-2) === 97 && key.at(-1) === 112;
}
