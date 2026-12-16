# greenpack-js

[greenpack](https://github.com/glycerine/greenpack) (zid-keyed msgpack2)
for JavaScript, in browsers and node.js: the same bytes as Go greenpack and
[greenpack-rs](https://github.com/glycerine/greenpack-rs), with both decoders:

- **lenient** (`decodeLenient`): what Go's `UnmarshalMsg` accepts, with the
  same values;
- **strict** (`decodeStrict`): the security profile of Go's
  `UnmarshalMsgStrict` (`greenpack -strict`) and greenpack-rs's
  `decode_strict`, with exactly one accepted encoding per value. Error kinds
  and offsets equal Go's and Rust's.

No dependencies and no build step: plain ES modules (ES2022, `BigInt`).

```js
import { encode, decodeStrict, zero } from "greenpack-js";
import { Hello } from "./wire_gen.js";

const bytes = encode(Hello, { ...zero(Hello), Name: "x" });
const h = decodeStrict(Hello, bytes); // throws GreenpackError {kind, offset}
```

## Generating code

From a Go schema, with any of three generators that emit the same bytes:

    node gen/cli.js -file wire.go -o wire_gen.js     # this package (bin: greenpack-js)
    greenpack-rs -js -file wire.go -o wire_gen.js     # greenpack-rs
    greenpack -js -file wire.go -o wire_gen.js        # Go greenpack

`-import` (Go greenpack: `-js-import`) sets the runtime's module specifier
(default `greenpack-js`).

## Values

`uint8`–`uint32` are numbers, `uint64` and `time.Duration` are `bigint`,
`[]byte` and `[N]byte` are `Uint8Array`, `time.Time` is `GoTime`, slices are
arrays, and structs are plain objects keyed by the Go field names.

## Tests

    node test/run.js        # node
    node test/browser.js    # headless Chrome
    node test/js_vectors.js # rewrite the js_* vectors in greenpack-rs

The tests need a greenpack-rs checkout (`$GREENPACK_RS`, default
`~/go/src/github.com/glycerine/greenpack-rs`) for the Go and Rust vectors,
and a greenpack checkout (`$GREENPACK`, default
`~/go/src/github.com/glycerine/greenpack`) for its `-js` test files.
See PLAN.md.

----------
Copyright (C) 2026 Jason E. Aten, Ph.D.

License: MIT (see the LICENSE file).
