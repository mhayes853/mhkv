import type { MMKVKey } from 'mhkv-core';
import type { MMKVFieldsKey } from 'mhkv-schema';

interface Inner {
  a: number;
}

/** An object with a field of each kind that a schema library has to tell apart. */
export interface SettingsValue {
  theme?: 'light' | 'dark';
  /** Is above 0, and is 16 when it is missing. */
  fontSize: number;
  /** A date is stored as a string in the format of ISO 8601. */
  sync: { isEnabled: boolean; at: Date | null };
  openedAt: Date;
  tags: string[];
  launches: bigint;
  icon?: Uint8Array<any>;
  nickname: string | null;
  note?: string | null;
  maybe?: Inner;
  nothing: Inner | null;
  either?: Inner | null;
}

/** The key of each field, whose types say whether it has a value when it is missing. */
export interface SettingsFields {
  readonly theme: MMKVKey<'light' | 'dark', false, true>;
  readonly fontSize: MMKVKey<number, true, true>;
  readonly sync: {
    readonly isEnabled: MMKVKey<boolean, false, true>;
    readonly at: MMKVKey<Date | null, true, true>;
  };
  readonly openedAt: MMKVKey<Date, false, true>;
  readonly tags: MMKVKey<string[], false, true>;
  readonly launches: MMKVKey<bigint, false, true>;
  readonly icon: MMKVKey<Uint8Array<any>, false, true>;
  readonly nickname: MMKVKey<string | null, true, true>;
  readonly note: MMKVKey<string | null, false, true>;
  readonly maybe: { readonly a: MMKVKey<number, false, true> };
  readonly nothing: { readonly a: MMKVKey<number, false, true> };
  readonly either: MMKVKey<Inner | null, false, true>;
}

export type SettingsKey = MMKVFieldsKey<SettingsValue, false, SettingsFields>;
