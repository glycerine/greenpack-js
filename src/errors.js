// Decoding errors. The kinds are named as greenpack-rs's ErrorKind and Go's
// msgp.StrictKind, so the three implementations can be compared exactly.

/** @typedef {"Short"|"Type"|"Overflow"|"ArrayLength"|"InvalidPrefix"|"Ext"|"Nil"|"NonCanonical"|"BadKey"|"KeyMismatch"|"Utf8"|"Depth"|"TooLarge"|"Trailing"|"Version"} ErrorKind */

export class GreenpackError extends Error {
  /**
   * @param {ErrorKind} kind what failed
   * @param {number} offset where in the input the failing item starts
   */
  constructor(kind, offset) {
    super(`greenpack: ${kind} at offset ${offset}`);
    this.name = "GreenpackError";
    this.kind = kind;
    this.offset = offset;
  }
}
