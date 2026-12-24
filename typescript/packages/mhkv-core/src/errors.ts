import {
  MHKV_APP_GROUP_CONTAINER_UNAVAILABLE,
  MHKV_BACKUP_FAILED,
  MHKV_BACKUP_INVALID,
  MHKV_BACKUP_IS_STORE_DIRECTORY,
  MHKV_DIRECTORY_UNREADABLE,
  MHKV_DISABLE_EXPIRY_FAILED,
  MHKV_INVALID_ARGUMENT,
  MHKV_INVALID_ENCRYPTION_KEY,
  MHKV_OK,
  MHKV_OPEN_FAILED,
  MHKV_REKEY_FAILED,
  MHKV_RESTORE_FAILED,
  MHKV_STORES_ARE_OPEN,
  MHKV_STORES_NOT_BACKED_UP,
  MHKV_STORES_NOT_RESTORED,
  MHKV_STORE_IS_CLOSED,
  MHKV_STORE_IS_OPEN,
  MHKV_STORE_IS_SUSPENDED,
  MHKV_SYNC_FAILED,
  MHKV_UNKNOWN_ERROR,
  MHKV_WRITE_FAILED,
  MHKV_WRONG_ENCRYPTION_KEY,
  type MHKVRaw,
} from './raw.js';

const STATUS_TO_RAW = {
  'open-failed': MHKV_OPEN_FAILED,
  'invalid-encryption-key': MHKV_INVALID_ENCRYPTION_KEY,
  'rekey-failed': MHKV_REKEY_FAILED,
  'store-is-open': MHKV_STORE_IS_OPEN,
  'stores-are-open': MHKV_STORES_ARE_OPEN,
  'directory-unreadable': MHKV_DIRECTORY_UNREADABLE,
  'store-is-suspended': MHKV_STORE_IS_SUSPENDED,
  'invalid-argument': MHKV_INVALID_ARGUMENT,
  'backup-failed': MHKV_BACKUP_FAILED,
  'restore-failed': MHKV_RESTORE_FAILED,
  'stores-not-backed-up': MHKV_STORES_NOT_BACKED_UP,
  'stores-not-restored': MHKV_STORES_NOT_RESTORED,
  'backup-invalid': MHKV_BACKUP_INVALID,
  'backup-is-store-directory': MHKV_BACKUP_IS_STORE_DIRECTORY,
  'write-failed': MHKV_WRITE_FAILED,
  'app-group-container-unavailable': MHKV_APP_GROUP_CONTAINER_UNAVAILABLE,
  'disable-expiry-failed': MHKV_DISABLE_EXPIRY_FAILED,
  'unknown-error': MHKV_UNKNOWN_ERROR,
  'store-is-closed': MHKV_STORE_IS_CLOSED,
  'wrong-encryption-key': MHKV_WRONG_ENCRYPTION_KEY,
  'sync-failed': MHKV_SYNC_FAILED,
} as const;

export type MMKVStatus = keyof typeof STATUS_TO_RAW;

const RAW_TO_STATUS = new Map<number, MMKVStatus>(
  (Object.entries(STATUS_TO_RAW) as [MMKVStatus, number][]).map(([status, code]) => [code, status]),
);

export function statusFromRaw(rawStatus: number): MMKVStatus {
  return RAW_TO_STATUS.get(rawStatus) ?? 'unknown-error';
}

export function rawFromStatus(status: MMKVStatus): number {
  return STATUS_TO_RAW[status];
}

/** Error thrown for any non-`MHKV_OK` status returned by the native library. */
export class MMKVError extends Error {
  readonly code: MMKVStatus;
  readonly rawStatus: number;

  constructor(code: MMKVStatus, message: string, rawStatus = rawFromStatus(code)) {
    super(message);
    this.name = 'MMKVError';
    this.code = code;
    this.rawStatus = rawStatus;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function throwIfNotOk(raw: MHKVRaw, status: number): void {
  if (status === MHKV_OK) return;
  const code = statusFromRaw(status);
  throw new MMKVError(code, raw.mhkv_status_message(status) || `MHKV error (${status})`, status);
}
