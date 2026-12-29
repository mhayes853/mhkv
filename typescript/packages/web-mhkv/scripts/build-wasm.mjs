// Puts mhkv.wasm in wasm/, from MHKV_LIB_DIR if it is set, and from Swift otherwise.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const packageRoot = path.resolve(fileURLToPath(import.meta.url), '../..');
const output = path.join(packageRoot, 'wasm');
const prebuilt = process.env.MHKV_LIB_DIR;

if (prebuilt) {
  fs.mkdirSync(output, { recursive: true });
  fs.copyFileSync(path.join(prebuilt, 'mhkv.wasm'), path.join(output, 'mhkv.wasm'));
} else {
  const script = path.resolve(packageRoot, '../../../Scripts/build-c-library.sh');
  execFileSync('bash', [script, '--wasm', '--output', output], { stdio: 'inherit' });
}
