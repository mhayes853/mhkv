use std::fmt;
use std::path::{Path, PathBuf};
use std::ptr;
use std::time::Duration;

use mhkv_sys as raw;

use crate::error::Result;
use crate::expiry::Expiry;
use crate::ffi_util::{
    assert_abi_version, bytes_ptr, path_to_cstring, read_string_buffer, to_cstring,
};

/// Whether anything other than this copy of MMKV may have a store's files open.
///
/// Every opener of a store's files must agree on the mode; choosing the wrong mode loses writes.
/// Because of this, `Mode` intentionally has no `Default`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Mode {
    /// Nothing else has the store's files open, so reads and writes take no file lock.
    SingleProcess,
    /// Another process or another copy of MMKV in this process may have the files open.
    MultiProcess,
}

impl Mode {
    pub(crate) const fn to_raw(self) -> raw::mhkv_mode {
        match self {
            Self::SingleProcess => raw::MHKV_MODE_SINGLE_PROCESS,
            Self::MultiProcess => raw::MHKV_MODE_MULTI_PROCESS,
        }
    }
}

/// The cipher and key used to encrypt a store's contents.
#[derive(Clone, PartialEq, Eq)]
pub enum Encryption {
    /// Unencrypted store.
    None,
    /// AES-128 in CFB mode, with a key of 1 to 16 bytes.
    Aes128(Vec<u8>),
    /// AES-256 in CFB mode, with a key of 1 to 32 bytes.
    Aes256(Vec<u8>),
}

impl Encryption {
    /// Constructs an AES-128 encryption setting from any byte slice or UTF-8 string.
    pub fn aes128(key: impl AsRef<[u8]>) -> Self {
        Self::Aes128(key.as_ref().to_vec())
    }

    /// Constructs an AES-256 encryption setting from any byte slice or UTF-8 string.
    pub fn aes256(key: impl AsRef<[u8]>) -> Self {
        Self::Aes256(key.as_ref().to_vec())
    }

    pub(crate) fn to_raw_parts(&self) -> (raw::mhkv_encryption, *const std::ffi::c_void, usize) {
        match self {
            Self::None => (raw::MHKV_ENCRYPTION_NONE, ptr::null(), 0),
            Self::Aes128(key) => (raw::MHKV_ENCRYPTION_AES128, bytes_ptr(key), key.len()),
            Self::Aes256(key) => (raw::MHKV_ENCRYPTION_AES256, bytes_ptr(key), key.len()),
        }
    }
}

impl fmt::Debug for Encryption {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::None => f.write_str("Encryption::None"),
            Self::Aes128(k) => write!(f, "Encryption::Aes128(<{} bytes redacted>)", k.len()),
            Self::Aes256(k) => write!(f, "Encryption::Aes256(<{} bytes redacted>)", k.len()),
        }
    }
}

/// What to do when a store's file fails its integrity check while loading.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum Recovery {
    /// Discard the file's contents and start empty.
    #[default]
    Discard,
    /// Keep whatever key-value pairs can still be read.
    Recover,
}

impl Recovery {
    pub(crate) const fn to_raw(self) -> raw::mhkv_recovery {
        match self {
            Self::Discard => raw::MHKV_RECOVERY_DISCARD,
            Self::Recover => raw::MHKV_RECOVERY_RECOVER,
        }
    }
}

/// The data protection class applied to a store's files on Apple platforms.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum FileProtection {
    /// Readable once the device has been unlocked for the first time after boot.
    #[default]
    CompleteUntilFirstUserAuthentication,
    /// Always readable, even before first unlock.
    None,
    /// Leave the files' existing protection class unchanged.
    Unchanged,
}

impl FileProtection {
    pub(crate) const fn to_raw(self) -> raw::mhkv_file_protection {
        match self {
            Self::CompleteUntilFirstUserAuthentication => {
                raw::MHKV_FILE_PROTECTION_COMPLETE_UNTIL_FIRST_USER_AUTHENTICATION
            }
            Self::None => raw::MHKV_FILE_PROTECTION_NONE,
            Self::Unchanged => raw::MHKV_FILE_PROTECTION_UNCHANGED,
        }
    }
}

/// When a store reclaims the space left by overwritten or removed records.
///
/// Every store also compacts synchronously when a write runs out of room. The first open of a
/// store selects its policy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum Compaction {
    /// Compact as needed by store operations, without scheduling background work.
    #[default]
    OnDemand,
    /// Also try to reclaim space between bursts of activity, without shrinking the file.
    /// [`Compaction::opportunistic`] waits for the usual 500 ms.
    ///
    /// Reads and writes arriving during a rewrite wait for it to finish. This can move stalls out
    /// of a burst at the cost of more disk writes. Read-only and multi-process stores ignore this
    /// option.
    Opportunistic {
        /// How long the store must have been idle. Shorter than 1 ms counts as 1 ms, and
        /// [`Duration::ZERO`] fails the open with
        /// [`Error::InvalidArgument`](crate::Error::InvalidArgument).
        after: Duration,
    },
}

impl Compaction {
    /// Also tries to compact a nearly full store after at least 500 ms of inactivity.
    pub const fn opportunistic() -> Self {
        Self::Opportunistic {
            after: Duration::from_millis(500),
        }
    }
}

/// How a multi-process store watches for changes made by another process or another copy of MMKV.
///
/// Watching runs only while the store has at least one active listener, pauses while the store is
/// suspended, and stops when the store is closed. Single-process stores ignore this option.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default)]
pub enum ExternalChanges {
    /// Cross-process notifications between `mhkv` instances, plus polling every 250 ms for other
    /// writers.
    #[default]
    Default,
    /// Cross-process notifications between `mhkv` instances, with no polling timer.
    NotificationsOnly,
    /// Polls the store's mapped metadata. [`ExternalChanges::polling`] also uses notifications.
    Polling {
        /// How long to wait between checks. Shorter than 1 ms counts as 1 ms, and
        /// [`Duration::ZERO`] fails the open with
        /// [`Error::InvalidArgument`](crate::Error::InvalidArgument).
        every: Duration,
        /// Whether to also post and listen for cross-process notifications.
        notifications: bool,
    },
    /// Checks only on reads, writes, and
    /// [`Store::check_for_external_changes`](crate::Store::check_for_external_changes).
    Manual,
}

impl ExternalChanges {
    /// Polls every `every`, and also posts and listens for cross-process notifications.
    pub const fn polling(every: Duration) -> Self {
        Self::Polling {
            every,
            notifications: true,
        }
    }

    pub(crate) fn to_raw(self) -> raw::mhkv_external_changes {
        // SAFETY: these functions only build a plain value.
        unsafe {
            match self {
                Self::Default => raw::MHKV_EXTERNAL_CHANGES_DEFAULT,
                Self::NotificationsOnly => raw::mhkv_external_changes_notifications_only(),
                Self::Polling {
                    every,
                    notifications,
                } => raw::mhkv_external_changes_polling(every.as_secs_f64(), notifications),
                Self::Manual => raw::mhkv_external_changes_manual(),
            }
        }
    }
}

/// Configuration for opening a [`Store`](crate::Store).
///
/// Pass a `&Config` to [`Store::open`](crate::Store::open). Configuration is never global.
#[derive(Debug, Clone, PartialEq)]
pub struct Config {
    directory: PathBuf,
    mode: Mode,
    id: String,
    read_only: bool,
    encryption: Encryption,
    expected_capacity: usize,
    compaction: Compaction,
    recovery: Recovery,
    file_protection: FileProtection,
    compare_before_set: bool,
    item_size_limit: usize,
    default_expiry: Option<Expiry>,
    external_changes: ExternalChanges,
}

impl Config {
    /// The default store identifier (`"mmkv.default"`).
    pub const DEFAULT_ID: &'static str = "mmkv.default";

    /// Creates a configuration for `"mmkv.default"` in `directory` with the given [`Mode`].
    pub fn new(directory: impl Into<PathBuf>, mode: Mode) -> Self {
        Self {
            directory: directory.into(),
            mode,
            id: Self::DEFAULT_ID.to_string(),
            read_only: false,
            encryption: Encryption::None,
            expected_capacity: 0,
            compaction: Compaction::OnDemand,
            recovery: Recovery::Discard,
            file_protection: FileProtection::CompleteUntilFirstUserAuthentication,
            compare_before_set: false,
            item_size_limit: 0,
            default_expiry: None,
            external_changes: ExternalChanges::Default,
        }
    }

    /// Creates a configuration for a single-process store in a fresh temporary directory.
    ///
    /// Useful for tests and short-lived stores. Customize any option before passing to
    /// [`Store::open`](crate::Store::open).
    pub fn temporary() -> Self {
        assert_abi_version();
        // SAFETY: `mhkv_configuration_create_temporary` returns a newly allocated config.
        let raw_cfg = unsafe { raw::mhkv_configuration_create_temporary() };
        assert!(
            !raw_cfg.is_null(),
            "mhkv_configuration_create_temporary returned NULL"
        );
        let dir = read_string_buffer(|buf, cap, out_len| {
            // SAFETY: `raw_cfg` is valid and `out_len` is non-null.
            unsafe { raw::mhkv_configuration_directory(raw_cfg, buf, cap, out_len) };
            true
        })
        .unwrap_or_default();
        // SAFETY: `raw_cfg` is uniquely owned here.
        unsafe { raw::mhkv_configuration_destroy(raw_cfg) };
        Self::new(dir, Mode::SingleProcess)
    }

    /// Returns the store's directory path.
    pub fn directory(&self) -> &Path {
        &self.directory
    }

    /// Returns the store's identifier.
    pub fn id_str(&self) -> &str {
        &self.id
    }

    /// Returns the configured [`Mode`].
    pub const fn get_mode(&self) -> Mode {
        self.mode
    }

    /// Sets the store's identifier, which names its files inside the directory.
    pub fn id(mut self, id: impl Into<String>) -> Self {
        self.id = id.into();
        self
    }

    /// Changes the store's directory path.
    pub fn with_directory(mut self, directory: impl Into<PathBuf>) -> Self {
        self.directory = directory.into();
        self
    }

    /// Changes the store's [`Mode`].
    pub fn mode(mut self, mode: Mode) -> Self {
        self.mode = mode;
        self
    }

    /// Sets whether writes are rejected.
    pub fn read_only(mut self, read_only: bool) -> Self {
        self.read_only = read_only;
        self
    }

    /// Sets the encryption cipher and key.
    pub fn encryption(mut self, encryption: Encryption) -> Self {
        self.encryption = encryption;
        self
    }

    /// Sets the initial file size in bytes. Zero uses one memory page.
    pub fn expected_capacity(mut self, bytes: usize) -> Self {
        self.expected_capacity = bytes;
        self
    }

    /// Sets when the store reclaims the space left by overwritten or removed records.
    ///
    /// Only writable single-process stores compact opportunistically.
    pub fn compaction(mut self, compaction: Compaction) -> Self {
        self.compaction = compaction;
        self
    }

    /// Sets what to do if the store's file fails its integrity check on load.
    pub fn recovery(mut self, recovery: Recovery) -> Self {
        self.recovery = recovery;
        self
    }

    /// Sets the Apple file data protection class applied on open.
    pub fn file_protection(mut self, protection: FileProtection) -> Self {
        self.file_protection = protection;
        self
    }

    /// Sets whether identical writes are skipped to avoid growing the file.
    pub fn compare_before_set(mut self, enabled: bool) -> Self {
        self.compare_before_set = enabled;
        self
    }

    /// Sets the maximum key-value pair size in bytes. Zero means no limit.
    pub fn item_size_limit(mut self, bytes: usize) -> Self {
        self.item_size_limit = bytes;
        self
    }

    /// Sets the default [`Expiry`] used when writes specify [`Expiry::DEFAULT`].
    ///
    /// Passing [`Expiry::DEFAULT`] fails when opening the store with
    /// [`Error::InvalidArgument`](crate::Error::InvalidArgument).
    pub fn default_expiry(mut self, expiry: Expiry) -> Self {
        self.default_expiry = Some(expiry);
        self
    }

    /// Sets how a multi-process store watches for changes made by another process or another copy
    /// of MMKV.
    pub fn external_changes(mut self, external_changes: ExternalChanges) -> Self {
        self.external_changes = external_changes;
        self
    }

    /// Materializes a temporary C `mhkv_configuration` wrapped in an RAII guard.
    pub(crate) fn to_raw(&self) -> Result<RawConfigGuard> {
        let dir_c = path_to_cstring(&self.directory)?;
        let id_c = to_cstring(&self.id).ok_or(crate::Error::InvalidString)?;

        // SAFETY: `dir_c` is a valid NUL-terminated UTF-8 C string.
        let ptr = unsafe { raw::mhkv_configuration_create(dir_c.as_ptr(), self.mode.to_raw()) };
        let guard = RawConfigGuard(ptr);

        unsafe {
            raw::mhkv_configuration_set_id(guard.0, id_c.as_ptr());
            raw::mhkv_configuration_set_read_only(guard.0, self.read_only);
            let (enc_kind, key_ptr, key_len) = self.encryption.to_raw_parts();
            raw::mhkv_configuration_set_encryption(guard.0, enc_kind, key_ptr, key_len);
            raw::mhkv_configuration_set_expected_capacity(guard.0, self.expected_capacity);
            if let Compaction::Opportunistic { after } = self.compaction {
                raw::mhkv_configuration_set_opportunistic_compaction(guard.0, after.as_secs_f64());
            }
            raw::mhkv_configuration_set_recovery(guard.0, self.recovery.to_raw());
            raw::mhkv_configuration_set_file_protection(guard.0, self.file_protection.to_raw());
            raw::mhkv_configuration_set_compare_before_set(guard.0, self.compare_before_set);
            raw::mhkv_configuration_set_item_size_limit(guard.0, self.item_size_limit);
            if let Some(exp) = self.default_expiry {
                raw::mhkv_configuration_set_default_expiry(guard.0, exp.to_raw());
            }
            raw::mhkv_configuration_set_external_changes(guard.0, self.external_changes.to_raw());
        }

        Ok(guard)
    }
}

pub(crate) struct RawConfigGuard(pub(crate) *mut raw::mhkv_configuration);

impl Drop for RawConfigGuard {
    fn drop(&mut self) {
        // SAFETY: `self.0` was created by `mhkv_configuration_create` and is owned here.
        unsafe { raw::mhkv_configuration_destroy(self.0) };
    }
}
