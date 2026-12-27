import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

/** The directory of `mhkv.h`, which every raw layer wraps. */
export const headerDirectory = fileURLToPath(
  new URL('../../swift/Sources/CMHKV/include', import.meta.url),
);

const header = fs.readFileSync(`${headerDirectory}/mhkv.h`, 'utf8').replace(/\/\/.*/g, '');

/** The name of every function the header declares, sorted. The type of a callback is not one. */
export const declaredFunctions = [
  ...new Set([...header.matchAll(/(?<!\(\*)\b(mhkv_[a-z0-9_]+)\s*\(/g)].map((match) => match[1]!)),
].sort();

/** The value of every constant the header defines, as the raw layers give it. */
export const definedConstants = Object.fromEntries(
  [...header.matchAll(/^#define (MHKV_\w+) \(?(-?\w+)/gm)].map(([, name, value]) => [
    name!,
    value!.endsWith('ULL') ? BigInt(value!.slice(0, -3)) : Number(value),
  ]),
);
