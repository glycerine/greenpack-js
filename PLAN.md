# greenpack-js: plan for a JavaScript port of greenpack

Status, 2026-12-16: milestones 1–5 done; Go `greenpack -js` in progress.

[greenpack](https://github.com/glycerine/greenpack) for JavaScript, with
the lenient and strict decoders of Go greenpack v0.545.0 and of
[greenpack-rs](https://github.com/glycerine/greenpack-rs). It runs in
browsers (the employee web client of rpc_hybrid's deleg3 protocol) and in
node.js. Any difference
between the three decoders is a security bug: a parser differential.

## 1. Goals

- **Same bytes:** the writer produces Go's and Rust's bytes for every
  value.
- **Lenient:** accepts what Go's `UnmarshalMsg` accepts, with the same
  values; differences are those greenpack-rs documents (its PLAN.md §4.5),
  for the same reasons.
- **Strict:** the profile of greenpack-rs PLAN.md §4.2 (Go:
  `UnmarshalMsgStrict`, `greenpack -strict`). Verdicts, values, error kinds
  and error offsets equal Go's and Rust's on every input.
- **Stand-alone:** no dependencies at run time or test time. Plain ES
  modules (ES2022, `BigInt`), no build step: the same files load in a
  browser and in node 18+. Generating code needs only node.

## 2. Scope

The same field types as greenpack-rs: `uint8`..`uint64`, `byte`, `bool`,
`string`, `[]byte`, `[N]byte`, `time.Time`, `time.Duration`, structs,
named types of these, slices of any of them, and `struct{}` placeholders.
Others are refused by the generator, naming the field.

## 3. Values

| Go | JavaScript |
|---|---|
| `uint8`, `uint16`, `uint32`, `byte` | `number` (an integer in range) |
| `uint64` | `bigint` |
| `bool` | `boolean` |
| `string` | `string` (well-formed UTF-16; lone surrogates are refused when encoding) |
| `[]byte`, `[N]byte` | `Uint8Array` (length N for arrays) |
| `time.Time` | `GoTime` (`unixSecs: bigint`, `nanos: number`), with Go's zero time as the zero value |
| `time.Duration` | `bigint` nanoseconds (an int64) |
| slice | `Array` |
| struct | a plain object whose properties are the **Go field names** |

Go names keep the mapping exact and collision-free (no case conversion).
`zero(T)` makes a zero value; `encode` checks types and ranges and throws
`TypeError` or `RangeError` rather than write a wrong value.

## 4. Runtime (`src/`)

Data-driven: generated code declares each struct's field table, and the
runtime encodes and decodes from it.

- `types.js`: descriptors `t.u8`, `t.u16`, `t.u32`, `t.u64`, `t.bool`,
  `t.str`, `t.bin`, `t.bytes(n)`, `t.time`, `t.dur`, `t.slice(e)`,
  `t.skip`, and `struct(name, info, fieldsThunk)`. A struct's field table
  is Go's (zid fields at index = zid, then placeholders, key `""`).
- `write.js`: shortest forms, as Go's `msgp.Append*`.
- `read.js`: a port of greenpack-rs's `Reader` and `StructDecoder`, check
  for check, so verdicts, kinds and offsets match: nil mode for missing
  fields with Go's `uint32` counting, slice reuse within a decode, lenient
  and strict skipping, key parsing from the right, the allocation budget,
  depth limits (64 strict, 512 lenient), deferred lenient UTF-8 errors.
- `time.js`: `GoTime` with `fromUnixNormalized` (Go's `time.Unix`), `ZERO`,
  `isZero`, and `Date` conversions.
- `index.js`: `encode(T, v)`, `decodeStrict(T, bytes)`,
  `decodeLenient(T, bytes)` → `{value, rest}`, `zero(T)`, `GreenpackError`
  (`kind`, `offset`, kinds named as Rust's `ErrorKind`).
- `random.js`: random values for tests, from the descriptors.

The allocation budget is the same formula (64 bytes per input byte plus
1 MiB) with JavaScript element costs; like Go's and Rust's, it only stops
inputs far larger than any in the vectors.

## 5. Code generation

Three generators emit the **same bytes**, which the tests check:

- **`gen/` (JavaScript, node):** a port of greenpack-rs's generator (Go
  lexer with semicolon insertion, parser, model with `iota` constants, zid
  and key rules). `node gen/cli.js -file schema.go [-o out.js] [-import
  specifier]`, or the `greenpack-js` bin.
- **`greenpack-rs -js`:** the Rust generator's JavaScript emitter.
- **`greenpack -js`:** Go greenpack's, from its own parse of the schema
  (field tables and keys) and `go/types` (constants, array lengths).

Output: exported constants (`number`, or `bigint` for 64-bit types),
exported named types as descriptors, and one `struct(...)` per struct.
The runtime is imported from `greenpack-js`, or from `-import`.

## 6. Tests

`node test/run.js` runs everything in node; `node test/browser.js` runs the
same tests in headless Chrome (a local server, results posted back).

**Vectors** live in a greenpack-rs checkout (`$GREENPACK_RS`, default
`~/go/src/github.com/glycerine/greenpack-rs`), read in place: its
`test_vectors/greenpack/` holds Go's and Rust's vectors (`golden`,
`lenient`, `strict`, `rust_*`) and the JavaScript ones made here
(`js_golden`, `js_lenient`, `js_strict`, written there by
`node test/js_vectors.js`). The schemas in `_schemas/` (a directory Go
ignores) are copies of greenpack-rs's, and a test keeps them equal.

**Go and Rust → JavaScript:** on every golden vector, decoding (both
modes) and re-encoding gives the same bytes; on every lenient vector, the
same verdict, trailing count and value; on every input, the strict
verdict (value, or kind and offset) of `strict.txt` and `rust_strict.txt`.

**JavaScript → Go and Rust:** JavaScript encodes its own random values and
records its lenient and strict verdicts on byte and structural mutations
of them. greenpack-rs's Go test (`gocompat/registry`) and Rust tests check
those files as they check the Rust ones. A JavaScript test fails if the
committed `js_*` files are stale.

**Generators:** the committed generated code is current, and greenpack-rs
checks that `greenpack-rs -js` emits the same bytes as the JavaScript
generator (`test_vectors/js/` there; a test here regenerates those files
and requires the same bytes). Go greenpack does the same for `-js`.

**Hand-written:** one test or more per strict rule, as greenpack-rs's
`strict_rules.rs`, and writer, time and key-parsing unit tests.


## 7. Milestones

1. Runtime and hand-written tests.
2. JavaScript generator; generated gocompat and deleg3 code.
3. Go/Rust → JavaScript vector tests; browser runner.
4. JavaScript → Go/Rust vectors and their Go and Rust tests.
5. `greenpack-rs -js`, checked byte for byte against the JS generator.
6. Go `greenpack -js`, checked the same way.
7. The deleg3 web client uses the generated deleg3 code.
