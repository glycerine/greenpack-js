// greenpack for JavaScript: zid-keyed msgpack2, compatible with Go
// greenpack (github.com/glycerine/greenpack) and greenpack-rs.
//
//   import { encode, decodeStrict, decodeLenient, zero } from "greenpack-js";
//   import { Hello } from "./wire_gen.js"; // made by greenpack-js -file wire.go
//
//   const bytes = encode(Hello, { ...zero(Hello), Name: "x" });
//   const h = decodeStrict(Hello, bytes);

export { t, struct, zero, isEmpty, encode, encodeStrict, decodeStrict, decodeLenient } from "./types.js";
export { GreenpackError } from "./errors.js";
export { GoTime, isDuration } from "./time.js";
export { Reader, parseKey, STRICT_MAX_DEPTH, LENIENT_MAX_DEPTH } from "./read.js";
export {
  Writer,
  writeMapHeader,
  writeArrayHeader,
  writeUint,
  writeBool,
  writeStr,
  writeStrBytes,
  writeBin,
  writeTime,
  writeDuration,
  TIME_EXT,
  DURATION_EXT,
} from "./write.js";
