// Generates JavaScript greenpack code from Go schema files, without Go.

import { parse } from "./parser.js";
import { build } from "./model.js";
import { emit } from "./emit.js";

export { parse, build, emit };

/**
 * Generates JavaScript from Go sources of one package.
 * @param {[string, string][]} sources (file name, source text) pairs
 * @param {string} label names the input in the generated header
 * @param {string} [importFrom] the runtime's module specifier
 */
export function generateFromSources(sources, label, importFrom) {
  const files = sources.map(([name, src]) => {
    try {
      return parse(src);
    } catch (e) {
      throw new Error(`${name}: ${e.message}`);
    }
  });
  return emit(build(files), label, importFrom);
}
