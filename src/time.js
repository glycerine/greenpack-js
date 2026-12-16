// Go's time.Time and time.Duration, as greenpack carries them.

const GO_ZERO_UNIX = -62135596800n;
const NANOS = 1000000000n;
const I64_MIN = -(1n << 63n);
const I64_MAX = (1n << 63n) - 1n;

/**
 * A Go time.Time instant: whole seconds since 1970-01-01 UTC plus
 * nanoseconds. The zone is not carried. The zero value is Go's zero time,
 * 0001-01-01 UTC, not the Unix epoch: it is what greenpack omits.
 */
export class GoTime {
  /**
   * @param {bigint} unixSecs seconds since the Unix epoch (an int64)
   * @param {number} nanos nanoseconds within the second, 0 <= nanos < 1e9
   */
  constructor(unixSecs, nanos) {
    if (typeof unixSecs !== "bigint" || unixSecs < I64_MIN || unixSecs > I64_MAX) {
      throw new RangeError("GoTime: unixSecs must be an int64 bigint");
    }
    if (!Number.isInteger(nanos) || nanos < 0 || nanos >= 1e9) {
      throw new RangeError("GoTime: nanos must be an integer in [0, 1e9)");
    }
    this.unixSecs = unixSecs;
    this.nanos = nanos;
    Object.freeze(this);
  }

  /**
   * Go's time.Unix(sec, nsec): nanoseconds outside [0, 1e9) fold into the
   * seconds; the seconds wrap on overflow, as in Go.
   * @param {bigint} sec
   * @param {bigint} nsec
   */
  static fromUnixNormalized(sec, nsec) {
    if (nsec < 0n || nsec >= NANOS) {
      const n = nsec / NANOS; // truncates toward zero, as Go and Rust
      sec = BigInt.asIntN(64, sec + n);
      nsec -= n * NANOS;
      if (nsec < 0n) {
        nsec += NANOS;
        sec = BigInt.asIntN(64, sec - 1n);
      }
    }
    return new GoTime(sec, Number(nsec));
  }

  /** Go's t.IsZero(). */
  isZero() {
    return this.unixSecs === GO_ZERO_UNIX && this.nanos === 0;
  }

  /** @param {GoTime} o */
  equals(o) {
    return o instanceof GoTime && o.unixSecs === this.unixSecs && o.nanos === this.nanos;
  }

  /** A Date (millisecond precision). Throws outside Date's range. */
  toDate() {
    const ms = this.unixSecs * 1000n + BigInt(Math.floor(this.nanos / 1e6));
    const d = new Date(Number(ms));
    if (Number.isNaN(d.getTime())) throw new RangeError("GoTime: outside the range of Date");
    return d;
  }

  /** @param {Date} d */
  static fromDate(d) {
    const ms = BigInt(d.getTime());
    let secs = ms / 1000n;
    let rem = ms % 1000n;
    if (rem < 0n) {
      rem += 1000n;
      secs -= 1n;
    }
    return new GoTime(secs, Number(rem) * 1e6);
  }

  toString() {
    return `GoTime(${this.unixSecs}s, ${this.nanos}ns)`;
  }
}

/** Go's zero time, time.Time{}. */
GoTime.ZERO = new GoTime(GO_ZERO_UNIX, 0);
/** 1970-01-01 00:00:00 UTC. */
GoTime.UNIX_EPOCH = new GoTime(0n, 0);

/** Whether d is a valid time.Duration value: an int64 bigint. */
export function isDuration(d) {
  return typeof d === "bigint" && d >= I64_MIN && d <= I64_MAX;
}
