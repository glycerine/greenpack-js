// The writer: the shortest msgpack form of everything, as Go greenpack's
// msgp.Append* functions write it.

import { GoTime } from "./time.js";

export const TIME_EXT = 5;
export const DURATION_EXT = 7;

const encoder = new TextEncoder();

/** A growable byte buffer. */
export class Writer {
  constructor(size = 256) {
    this.buf = new Uint8Array(size);
    this.len = 0;
  }

  /** @param {number} n bytes about to be written */
  reserve(n) {
    if (this.len + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.len + n) size *= 2;
    const b = new Uint8Array(size);
    b.set(this.buf.subarray(0, this.len));
    this.buf = b;
  }

  byte(b) {
    this.reserve(1);
    this.buf[this.len++] = b;
  }

  /** @param {Uint8Array | number[]} bs */
  bytes(bs) {
    this.reserve(bs.length);
    this.buf.set(bs, this.len);
    this.len += bs.length;
  }

  /** big-endian, n bytes, of a number below 2^32 */
  be(v, n) {
    this.reserve(n);
    for (let i = n - 1; i >= 0; i--) {
      this.buf[this.len + i] = v & 0xff;
      v = Math.floor(v / 256);
    }
    this.len += n;
  }

  /** big-endian 8 bytes of a bigint, as two's complement */
  be64(v) {
    this.reserve(8);
    new DataView(this.buf.buffer, this.buf.byteOffset).setBigUint64(this.len, BigInt.asUintN(64, v));
    this.len += 8;
  }

  /** The bytes written, copied. */
  result() {
    return this.buf.slice(0, this.len);
  }
}

function header(w, n, fix, fixMax, b8, b16, b32) {
  if (n <= fixMax) {
    w.byte(fix | n);
  } else if (b8 !== null && n <= 0xff) {
    w.byte(b8);
    w.byte(n);
  } else if (n <= 0xffff) {
    w.byte(b16);
    w.be(n, 2);
  } else {
    w.byte(b32);
    w.be(n, 4);
  }
}

export function writeMapHeader(w, n) {
  header(w, n, 0x80, 15, null, 0xde, 0xdf);
}

export function writeArrayHeader(w, n) {
  header(w, n, 0x90, 15, null, 0xdc, 0xdd);
}

/** @param {Writer} w @param {number | bigint} v an unsigned integer */
export function writeUint(w, v) {
  if (typeof v === "bigint") {
    if (v > 0xffffffffn) {
      w.byte(0xcf);
      w.be64(v);
      return;
    }
    v = Number(v);
  }
  if (v <= 0x7f) {
    w.byte(v);
  } else if (v <= 0xff) {
    w.byte(0xcc);
    w.byte(v);
  } else if (v <= 0xffff) {
    w.byte(0xcd);
    w.be(v, 2);
  } else if (v <= 0xffffffff) {
    w.byte(0xce);
    w.be(v, 4);
  } else {
    w.byte(0xcf);
    w.be64(BigInt(v));
  }
}

export function writeBool(w, v) {
  w.byte(v ? 0xc3 : 0xc2);
}

/** @param {Writer} w @param {Uint8Array} b the UTF-8 bytes of a str */
export function writeStrBytes(w, b) {
  header(w, b.length, 0xa0, 31, 0xd9, 0xda, 0xdb);
  w.bytes(b);
}

export function writeStr(w, s) {
  writeStrBytes(w, encoder.encode(s));
}

/** @param {Writer} w @param {Uint8Array} b */
export function writeBin(w, b) {
  const n = b.length;
  if (n <= 0xff) {
    w.byte(0xc4);
    w.byte(n);
  } else if (n <= 0xffff) {
    w.byte(0xc5);
    w.be(n, 2);
  } else {
    w.byte(0xc6);
    w.be(n, 4);
  }
  w.bytes(b);
}

/** @param {Writer} w @param {GoTime} t */
export function writeTime(w, t) {
  w.bytes([0xc7, 12, TIME_EXT]);
  w.be64(t.unixSecs);
  w.be(t.nanos, 4);
}

/** @param {Writer} w @param {bigint} d nanoseconds */
export function writeDuration(w, d) {
  w.bytes([0xc7, 9, DURATION_EXT, 0xd3]);
  w.be64(d);
}
