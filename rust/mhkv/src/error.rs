use std::ffi::CStr;
use std::fmt;

use mhkv_sys as raw;

/// Convenience result alias using [`Error`].
pub type Result<T, E = Error> = std::result::Result<T, E>;

macro_rules! define_status_and_error {
    (
        $(
            $(#[$doc:meta])*
            $variant:ident => $raw_const:ident
        ),* $(,)?
    ) => {
        /// Status codes returned by the MHKV C interface.
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
        #[non_exhaustive]
        pub enum Status {
            $(
                $(#[$doc])*
                $variant,
            )*
            /// A status code introduced by a newer version of the C library.
            Other(i32),
        }

        impl Status {
            /// Converts a raw `mhkv_status` code into a [`Status`], returning `None` for
            /// `MHKV_OK`.
            pub fn from_raw(code: raw::mhkv_status) -> Option<Self> {
                match code {
                    raw::MHKV_OK => None,
                    $(raw::$raw_const => Some(Self::$variant),)*
                    other => Some(Self::Other(other)),
                }
            }

            /// Returns the raw C `mhkv_status` integer code.
            pub const fn as_raw(self) -> raw::mhkv_status {
                match self {
                    $(Self::$variant => raw::$raw_const,)*
                    Self::Other(code) => code,
                }
            }

            /// Returns the static English description provided by `mhkv_status_message`.
            pub fn message(self) -> &'static str {
                status_message(self.as_raw())
            }
        }

        /// An error returned by an mhkv operation.
        #[derive(Debug, Clone, PartialEq, Eq)]
        #[non_exhaustive]
        pub enum Error {
            $(
                $(#[$doc])*
                $variant,
            )*
            /// A status code introduced by a newer version of the C library.
            OtherStatus {
                /// The raw C status code.
                code: i32,
                /// The message reported by `mhkv_status_message`.
                message: &'static str,
            },
            /// `close()` or `suspend()` was called while this thread holds an exclusive lock on the store.
            Locked,
            /// Exclusive unlock returned `false`, indicating the lock was released from a different thread.
            LockThreadMismatch,
            /// A path or string contained an interior NUL byte or invalid UTF-8.
            InvalidString,
            /// The linked C library's ABI version does not match the header this crate was built against.
            AbiMismatch {
                /// ABI version expected by this crate.
                expected: u32,
                /// ABI version reported by the linked library.
                actual: u32,
            },
        }

        impl Error {
            /// Constructs an [`Error`] from a raw C status code, returning `Ok(())` for `MHKV_OK`.
            pub(crate) fn from_status(code: raw::mhkv_status) -> Result<()> {
                let Some(status) = Status::from_raw(code) else {
                    return Ok(());
                };
                Err(match status {
                    $(Status::$variant => Self::$variant,)*
                    Status::Other(raw_code) => Self::OtherStatus {
                        code: raw_code,
                        message: status_message(raw_code),
                    },
                })
            }

            /// Returns the underlying [`Status`] if this error originated from the C interface.
            pub const fn status(&self) -> Option<Status> {
                match *self {
                    $(Self::$variant => Some(Status::$variant),)*
                    Self::OtherStatus { code, .. } => Some(Status::Other(code)),
                    Self::Locked
                    | Self::LockThreadMismatch
                    | Self::InvalidString
                    | Self::AbiMismatch { .. } => None,
                }
            }

            /// Returns the raw C `mhkv_status` code if this error originated from the C interface.
            pub const fn status_code(&self) -> Option<raw::mhkv_status> {
                match self.status() {
                    Some(status) => Some(status.as_raw()),
                    None => None,
                }
            }
        }
    };
}

define_status_and_error! {
    /// The store could not be opened.
    OpenFailed => MHKV_OPEN_FAILED,
    /// The encryption key is empty or longer than its cipher allows.
    InvalidEncryptionKey => MHKV_INVALID_ENCRYPTION_KEY,
    /// The store could not be re-encrypted.
    RekeyFailed => MHKV_REKEY_FAILED,
    /// The store is open in this process, so its files cannot be removed or replaced.
    StoreIsOpen => MHKV_STORE_IS_OPEN,
    /// Some stores in the directory are open in this process and were left alone while the rest
    /// were removed.
    StoresAreOpen => MHKV_STORES_ARE_OPEN,
    /// The directory exists but its contents cannot be listed.
    DirectoryUnreadable => MHKV_DIRECTORY_UNREADABLE,
    /// The store is suspended and turned the operation away.
    StoreIsSuspended => MHKV_STORE_IS_SUSPENDED,
    /// An argument is invalid or unknown to this version of the interface.
    InvalidArgument => MHKV_INVALID_ARGUMENT,
    /// The store's files could not be copied into the backup directory.
    BackupFailed => MHKV_BACKUP_FAILED,
    /// The store could not be overwritten with its copy in the backup directory.
    RestoreFailed => MHKV_RESTORE_FAILED,
    /// Some stores could not be backed up; the others were.
    StoresNotBackedUp => MHKV_STORES_NOT_BACKED_UP,
    /// Some stores could not be restored; the others were.
    StoresNotRestored => MHKV_STORES_NOT_RESTORED,
    /// The backup copy does not match its checksum.
    BackupInvalid => MHKV_BACKUP_INVALID,
    /// The backup directory is the same as the store directory.
    BackupIsStoreDirectory => MHKV_BACKUP_IS_STORE_DIRECTORY,
    /// The store did not accept a write.
    WriteFailed => MHKV_WRITE_FAILED,
    /// The app group container is unavailable.
    AppGroupContainerUnavailable => MHKV_APP_GROUP_CONTAINER_UNAVAILABLE,
    /// The store's file could not be rewritten without expiries.
    DisableExpiryFailed => MHKV_DISABLE_EXPIRY_FAILED,
    /// The operation failed in a way this version of the interface has no status for.
    UnknownError => MHKV_UNKNOWN_ERROR,
    /// The store is closed and turns every operation away.
    StoreIsClosed => MHKV_STORE_IS_CLOSED,
    /// The store's file is intact but was written with another encryption key. Nothing in the
    /// file is changed.
    WrongEncryptionKey => MHKV_WRONG_ENCRYPTION_KEY,
    /// The store could not confirm that its data and metadata reached disk.
    SyncFailed => MHKV_SYNC_FAILED,
}

pub(crate) fn status_message(code: raw::mhkv_status) -> &'static str {
    // SAFETY: `mhkv_status_message` returns a static, non-null NUL-terminated UTF-8 string.
    let ptr = unsafe { raw::mhkv_status_message(code) };
    if ptr.is_null() {
        return "unknown mhkv status";
    }
    unsafe { CStr::from_ptr(ptr) }
        .to_str()
        .unwrap_or("unknown mhkv status")
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::OtherStatus { code, message } => {
                write!(f, "mhkv error ({code}): {message}")
            }
            Self::Locked => f.write_str(
                "cannot close or suspend a store while this thread holds its exclusive lock",
            ),
            Self::LockThreadMismatch => f.write_str(
                "exclusive lock was unlocked from a different OS thread than the one that acquired it",
            ),
            Self::InvalidString => {
                f.write_str("string or path contains an interior NUL byte or invalid UTF-8")
            }
            Self::AbiMismatch { expected, actual } => write!(
                f,
                "mhkv ABI version mismatch: expected {expected}, linked library reported {actual}"
            ),
            other => f.write_str(
                other
                    .status()
                    .map_or("unknown mhkv error", Status::message),
            ),
        }
    }
}

impl std::error::Error for Error {}
