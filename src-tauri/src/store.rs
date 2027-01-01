//! Small JSON key-value store: one file per key under a directory
//! the app owns. Keys are validated, never sanitized: silently
//! stripping characters would let two different keys share a file.

use std::collections::hash_map::DefaultHasher;
use std::fs;
use std::hash::{Hash, Hasher};
use std::io::{Read as _, Write as _};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use serde_json::Value;

use crate::error::{AppError, AppResult, ErrorKind};

const MAX_KEY_LEN: usize = 64;

/// The most one stored value may hold, written or read. The largest
/// real ones (recents, a thumbnail as a data URL) are well under 1 MiB;
/// the bound means no call can make the app hold, or write, much more.
const MAX_VALUE_BYTES: u64 = 16 * 1024 * 1024;

/// Keys of a cache the app makes again when it is missing: page
/// thumbnails. Their writes are not flushed to disk one by one (an
/// fsync costs 5 to 50 ms each, one per document opened); a crash may
/// lose the newest, which then read as corrupt or missing and are drawn
/// again.
const CACHE_PREFIX: &str = "thumb_";

/// An omitted condition allows a write. A condition with a null value
/// means the key must still be absent.
#[derive(serde::Deserialize)]
pub struct Expected {
    value: Value,
}

/// Windows share a process. Give each key a stable lock without keeping a
/// growing list of keys or making every write wait for an unrelated fsync.
/// Case variants need the same lock on case-insensitive file systems.
fn writer(key: &str) -> &'static Mutex<()> {
    static WRITERS: OnceLock<[Mutex<()>; 64]> = OnceLock::new();
    let locks = WRITERS.get_or_init(|| std::array::from_fn(|_| Mutex::new(())));
    let mut hash = DefaultHasher::new();
    key.to_ascii_lowercase().hash(&mut hash);
    &locks[hash.finish() as usize % locks.len()]
}

pub fn validate_key(key: &str) -> AppResult<()> {
    let ok = !key.is_empty()
        && key.len() <= MAX_KEY_LEN
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if ok {
        Ok(())
    } else {
        Err(AppError::new(
            ErrorKind::InvalidKey,
            format!("invalid store key {key:?}"),
        ))
    }
}

fn path_for(dir: &Path, key: &str) -> AppResult<PathBuf> {
    validate_key(key)?;
    Ok(dir.join(format!("{key}.json")))
}

/// Only document record names are visible. Never return paths, temporary
/// files, preferences or the contents of the records.
pub fn document_keys(dir: &Path, prefix: &str) -> AppResult<Value> {
    if !matches!(prefix, "marks_" | "read_" | "note_" | "sig_" | "stamp_") {
        return Err(AppError::new(ErrorKind::InvalidKey, "invalid record group"));
    }
    let mut keys = Vec::new();
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Value::Array(keys)),
        Err(err) => return Err(err.into()),
    };
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        let Some(id) = name
            .to_str()
            .and_then(|s| s.strip_prefix(prefix))
            .and_then(|s| s.strip_suffix(".json"))
        else {
            continue;
        };
        let valid = if matches!(prefix, "sig_" | "stamp_") {
            (1..=40).contains(&id.len()) && validate_key(id).is_ok()
        } else if prefix == "note_" {
            (1..=40).contains(&id.len())
                && id
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        } else {
            id.len() == 32
                && id
                    .bytes()
                    .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
        };
        if valid && entry.file_type()?.is_file() {
            keys.push(Value::String(id.to_owned()));
        }
    }
    Ok(Value::Array(keys))
}

/// Missing keys read as `null`. A file that exists but is not valid
/// JSON is reported as `Corrupt`, including when checking a write.
pub fn get(dir: &Path, key: &str) -> AppResult<Value> {
    read(&path_for(dir, key)?)
}

/// `get` for the file itself. Also reads the one file in the store that
/// has no key, so the page can neither read nor write it (chosen.rs).
pub fn read(path: &Path) -> AppResult<Value> {
    let file = match fs::File::open(path) {
        Ok(file) => file,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(Value::Null),
        Err(err) => return Err(err.into()),
    };
    // Read one byte past the bound, so a file that grew larger is told
    // from one exactly at it without trusting its stated size.
    let size = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut raw = Vec::with_capacity(size.min(MAX_VALUE_BYTES) as usize);
    file.take(MAX_VALUE_BYTES + 1).read_to_end(&mut raw)?;
    if raw.len() as u64 > MAX_VALUE_BYTES {
        return Err(AppError::new(
            ErrorKind::Corrupt,
            "stored value is too large",
        ));
    }
    Ok(serde_json::from_slice(&raw)?)
}

/// JavaScript sends 1.0 back as 1. Compare JSON by value, allowing that
/// change only for integers JavaScript can represent safely.
fn same_value(stored: &Value, expected: &Value) -> bool {
    match (stored, expected) {
        (Value::Object(a), Value::Object(b)) => {
            a.len() == b.len()
                && a.iter()
                    .all(|(k, v)| b.get(k).is_some_and(|other| same_value(v, other)))
        }
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(x, y)| same_value(x, y))
        }
        (Value::Number(a), Value::Number(b)) if a.is_f64() != b.is_f64() => {
            let (integer, float) = if a.is_f64() { (b, a) } else { (a, b) };
            integer.as_i64().is_some_and(|n| {
                n.unsigned_abs() <= 9_007_199_254_740_991 && float.as_f64() == Some(n as f64)
            })
        }
        _ => stored == expected,
    }
}

/// Every writer, including an unconditional write or deletion, holds the
/// lock from the optional read through the replacement of the same key.
pub fn set_if(
    dir: &Path,
    key: &str,
    value: &Value,
    expected: Option<&Expected>,
) -> AppResult<bool> {
    let path = path_for(dir, key)?;
    let _guard = writer(key).lock().unwrap_or_else(|e| e.into_inner());
    if let Some(expected) = expected {
        if !same_value(&get(dir, key)?, &expected.value) {
            return Ok(false);
        }
    }
    replace(dir, key, &path, value)?;
    Ok(true)
}

#[cfg(test)]
pub fn set(dir: &Path, key: &str, value: &Value) -> AppResult<()> {
    set_if(dir, key, value, None).map(|_| ())
}

/// Atomic write: temp file in the same directory, fsync, rename.
/// A crash mid-write leaves the previous value intact. A thumbnail is
/// not flushed first (CACHE_PREFIX). A value larger than
/// MAX_VALUE_BYTES is refused, and the one stored stays.
///
/// `null` removes the key's file instead: a missing key already reads
/// as `null`, and a 4-byte `null` file per forgotten key (a thumbnail
/// of every recent ever removed) would stay forever.
pub fn replace(dir: &Path, key: &str, path: &Path, value: &Value) -> AppResult<()> {
    if value.is_null() {
        return match fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(err) => Err(err.into()),
        };
    }
    let payload = serde_json::to_vec(value)?;
    if payload.len() as u64 > MAX_VALUE_BYTES {
        return Err(AppError::new(ErrorKind::Io, "value is too large to store"));
    }
    fs::create_dir_all(dir)?;
    let mut tmp = tempfile_in(dir, key)?;
    let written = tmp.1.write_all(&payload).and_then(|()| {
        if key.starts_with(CACHE_PREFIX) {
            Ok(())
        } else {
            tmp.1.sync_all()
        }
    });
    drop(tmp.1);
    if let Err(err) = written {
        let _ = fs::remove_file(&tmp.0);
        return Err(err.into());
    }
    rename_replacing(&tmp.0, path).map_err(|err| {
        let _ = fs::remove_file(&tmp.0);
        AppError::from(err)
    })
}

/// On Windows, antivirus or a concurrent reader can briefly hold a handle
/// on the target file, causing `fs::rename` to fail with `PermissionDenied`
/// or `ERROR_ACCESS_DENIED` (5) / `ERROR_SHARING_VIOLATION` (32). Retry a
/// few times with short backoff before failing.
fn rename_replacing(from: &Path, to: &Path) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        const BACKOFF_MS: [u64; 3] = [15, 30, 60];
        let mut attempt = 0;
        loop {
            match fs::rename(from, to) {
                Ok(()) => return Ok(()),
                Err(err) if attempt < BACKOFF_MS.len() && is_transient_windows_lock(&err) => {
                    std::thread::sleep(std::time::Duration::from_millis(BACKOFF_MS[attempt]));
                    attempt += 1;
                }
                Err(err) => return Err(err),
            }
        }
    }
    #[cfg(not(windows))]
    {
        fs::rename(from, to)
    }
}

#[cfg(any(windows, test))]
fn is_transient_windows_lock(err: &std::io::Error) -> bool {
    err.kind() == std::io::ErrorKind::PermissionDenied || matches!(err.raw_os_error(), Some(5 | 32))
}

/// A temp file whose name is unique per process, key and call.
fn tempfile_in(dir: &Path, key: &str) -> AppResult<(PathBuf, fs::File)> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    let path = dir.join(format!(".{key}.{}.{n}.tmp", std::process::id()));
    let file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)?;
    Ok((path, file))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn scratch(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("paperwren-store-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn missing_key_reads_null() {
        let dir = scratch("missing");
        assert_eq!(get(&dir, "settings").unwrap(), Value::Null);
    }

    #[test]
    fn only_document_ids_are_visible_during_recovery() {
        let dir = scratch("recovery");
        assert_eq!(document_keys(&dir, "note_").unwrap(), json!([]));
        fs::create_dir_all(&dir).unwrap();
        let id = "0123456789abcdef0123456789abcdef";
        for name in [
            "marks_v1.json",
            "marks_short.json",
            "note_abc123.json",
            "note_abc123.json.tmp",
            "notes_lock_v1.json",
            "note_bad-key.json",
            "sig_My-Signature.json",
            "stamp_A_1.json",
            "sig_invalid!.json",
        ] {
            fs::write(dir.join(name), b"unreadable").unwrap();
        }
        fs::write(dir.join(format!("marks_{id}.json")), b"{}").unwrap();
        fs::create_dir(dir.join(format!("read_{id}.json"))).unwrap();
        assert_eq!(document_keys(&dir, "marks_").unwrap(), json!([id]));
        assert_eq!(document_keys(&dir, "read_").unwrap(), json!([]));
        assert_eq!(document_keys(&dir, "note_").unwrap(), json!(["abc123"]));
        assert_eq!(
            document_keys(&dir, "sig_").unwrap(),
            json!(["My-Signature"])
        );
        assert_eq!(document_keys(&dir, "stamp_").unwrap(), json!(["A_1"]));
        assert!(document_keys(&dir, "").is_err());
        assert!(document_keys(&dir, "notes_").is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn conditional_create_update_and_delete_preserve_newer_values() {
        let dir = scratch("conditional");
        let absent: Expected = serde_json::from_value(json!({"value": null})).unwrap();
        assert!(serde_json::from_value::<Expected>(json!({})).is_err());
        let first = json!({"body": "first", "points": [[1.0, 0.5]]});
        let next = json!({"body": "next", "points": [[1, 0.5]]});
        assert!(set_if(&dir, "note", &first, Some(&absent)).unwrap());
        assert!(!set_if(&dir, "note", &next, Some(&absent)).unwrap());
        assert_eq!(get(&dir, "note").unwrap(), first);

        // The page sent the object back with reordered keys and an integral coordinate.
        let seen = Expected {
            value: json!({"points": [[1, 0.5]], "body": "first"}),
        };
        assert!(set_if(&dir, "note", &next, Some(&seen)).unwrap());
        assert!(!set_if(&dir, "note", &Value::Null, Some(&seen)).unwrap());
        assert_eq!(get(&dir, "note").unwrap(), next);
        let seen = Expected { value: next };
        assert!(set_if(&dir, "note", &Value::Null, Some(&seen)).unwrap());
        assert!(!dir.join("note.json").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn conditional_writes_do_not_repair_an_unreadable_key() {
        let dir = scratch("unreadable");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("note.json");
        let damaged = br#"{"body":"unfinished"#;
        fs::write(&path, damaged).unwrap();
        let absent = Expected { value: Value::Null };
        let err = set_if(&dir, "note", &json!("replacement"), Some(&absent)).unwrap_err();
        assert_eq!(err.kind, ErrorKind::Corrupt);
        assert!(!err.message.contains("unfinished"));
        assert_eq!(fs::read(&path).unwrap(), damaged);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn comparisons_preserve_array_order_types_and_large_integer_precision() {
        assert!(!same_value(&json!([1, 2]), &json!([2, 1])));
        assert!(!same_value(&json!({"a": null}), &json!({})));
        assert!(!same_value(&json!(false), &json!(0)));
        assert!(!same_value(
            &json!(9_007_199_254_740_993_u64),
            &json!(9_007_199_254_740_992.0)
        ));
    }

    #[test]
    fn only_one_window_can_create_a_missing_key() {
        let dir = scratch("race");
        let start = std::sync::Barrier::new(8);
        let winner = std::thread::scope(|scope| {
            let mut writers = Vec::new();
            for id in 0..8 {
                let dir = &dir;
                let start = &start;
                writers.push(scope.spawn(move || {
                    let absent = Expected { value: Value::Null };
                    start.wait();
                    let written = set_if(dir, "lock", &json!(id), Some(&absent)).unwrap();
                    written.then_some(id)
                }));
            }
            let mut winners = writers.into_iter().filter_map(|w| w.join().unwrap());
            let winner = winners.next().unwrap();
            assert!(winners.next().is_none());
            winner
        });
        assert_eq!(get(&dir, "lock").unwrap(), json!(winner));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn roundtrip_and_overwrite() {
        let dir = scratch("roundtrip");
        // Exercise both ordinary values and the thumbnail cache, which skips fsync.
        for key in ["recents", "thumb_a1"] {
            set(&dir, key, &json!([1, 2])).unwrap();
            set(&dir, key, &json!({"a": true})).unwrap();
            assert_eq!(get(&dir, key).unwrap(), json!({"a": true}));
        }
        // Only the two final files should remain.
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn null_removes_the_file() {
        let dir = scratch("null");
        set(&dir, "thumb_f1", &json!("data:image/jpeg;base64,AA")).unwrap();
        assert!(dir.join("thumb_f1.json").exists());
        set(&dir, "thumb_f1", &Value::Null).unwrap();
        assert!(!dir.join("thumb_f1.json").exists());
        assert_eq!(get(&dir, "thumb_f1").unwrap(), Value::Null);
        // Again, and for a key never written, in a folder never made:
        // nothing to remove is not a failure, and nothing is created.
        set(&dir, "thumb_f1", &Value::Null).unwrap();
        let none = scratch("null-none");
        set(&none, "thumb_f2", &Value::Null).unwrap();
        assert!(!none.exists());
        // Invalid keys are still refused.
        assert_eq!(
            set(&dir, "../x", &Value::Null).unwrap_err().kind,
            ErrorKind::InvalidKey
        );
    }

    #[test]
    fn rejects_unsafe_keys() {
        let dir = scratch("keys");
        for key in ["", "../x", "a/b", "a.b", "ключ", &"k".repeat(65)] {
            let err = set(&dir, key, &json!(1)).unwrap_err();
            assert_eq!(err.kind, ErrorKind::InvalidKey, "{key}");
        }
    }

    #[test]
    fn a_value_too_large_is_refused_both_ways() {
        let dir = scratch("large");
        set(&dir, "recents", &json!([1])).unwrap();
        let huge = Value::String("a".repeat(MAX_VALUE_BYTES as usize));
        assert_eq!(set(&dir, "recents", &huge).unwrap_err().kind, ErrorKind::Io);
        // The value stored before stays, and no temp file is left.
        assert_eq!(get(&dir, "recents").unwrap(), json!([1]));
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        // A file grown past the bound some other way is not read whole.
        fs::write(
            dir.join("settings.json"),
            vec![b' '; MAX_VALUE_BYTES as usize + 1],
        )
        .unwrap();
        assert_eq!(get(&dir, "settings").unwrap_err().kind, ErrorKind::Corrupt);
        let absent = Expected { value: Value::Null };
        let err = set_if(&dir, "settings", &Value::Null, Some(&absent)).unwrap_err();
        assert_eq!(err.kind, ErrorKind::Corrupt);
        assert!(dir.join("settings.json").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_file_is_reported() {
        let dir = scratch("corrupt");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("settings.json"), b"{not json").unwrap();
        assert_eq!(get(&dir, "settings").unwrap_err().kind, ErrorKind::Corrupt);
    }

    #[test]
    fn recognises_transient_windows_lock_errors() {
        assert!(is_transient_windows_lock(&std::io::Error::new(
            std::io::ErrorKind::PermissionDenied,
            "denied",
        )));
        assert!(is_transient_windows_lock(
            &std::io::Error::from_raw_os_error(5)
        ));
        assert!(is_transient_windows_lock(
            &std::io::Error::from_raw_os_error(32)
        ));
        assert!(!is_transient_windows_lock(&std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "missing",
        )));
    }
}
