/**
 * What a package needs to make a kind of key of its own, such as `mhkv-schema`. An app has no use for
 * it: `Key` and `createValueKey` make keys.
 */
export {
  codedWriter,
  encodeFor,
  keyNamesOf,
  prepareWrite,
  KEY_ACCEPTS,
  KEY_FIELDS,
  KEY_READ,
  KEY_WRITE,
  type KeyFields,
  type KeyReader,
  type KeyValueWriter,
} from './keys.js';
export { coding } from './coding.js';
export { stringifyJson } from './json.js';
export { readKey, readKeyResult } from './changes/values.js';
export { readSnapshot, snapshotSource, subscribeSnapshot } from './snapshot.js';
export { DISPOSE } from './changes/subscription.js';
export { warnRejectedWrite } from './logging.js';
