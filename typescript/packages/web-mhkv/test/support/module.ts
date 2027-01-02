import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/** mhkv.wasm, compiled once for the tests of a file. */
export const module = new WebAssembly.Module(
  fs.readFileSync(fileURLToPath(new URL('../../wasm/mhkv.wasm', import.meta.url))),
);
