import type { MHKVRaw } from 'mhkv-core/raw';

/** A function that the module exports. */
export type Call = (...parameters: (number | bigint)[]) => number | bigint | void;

/** The functions that swift/Wasm adds, each of which returns a pointer to one of its callbacks. */
type CallbackPointer =
  | 'mhkv_wasm_change_callback'
  | 'mhkv_wasm_locked_callback'
  | 'mhkv_wasm_log_callback'
  | 'mhkv_wasm_integrity_failure_callback'
  | 'mhkv_wasm_context_release';

/** What mhkv.wasm exports. A 64-bit integer is a bigint, and everything else is a number. */
export type Exports = Record<keyof MHKVRaw, Call> &
  Record<CallbackPointer, () => number> & {
    readonly memory: WebAssembly.Memory;
    malloc(size: number): number;
    free(pointer: number): void;
    _initialize(): void;
  };
