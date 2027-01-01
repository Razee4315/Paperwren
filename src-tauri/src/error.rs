use serde::Serialize;
use std::fmt;

/// Every command failure crosses the IPC boundary as
/// `{ kind, message }` so the frontend can branch on `kind`
/// instead of pattern-matching English error strings.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorKind {
    InvalidKey,
    InvalidName,
    NotFound,
    Io,
    Corrupt,
    Path,
    /// Another file already has the name asked for.
    Exists,
    /// A copy would go over a file the reader has open.
    IsOpen,
    /// A kind of file Paperwren does not open (a program).
    Unsupported,
}

#[derive(Debug, Serialize)]
pub struct AppError {
    pub kind: ErrorKind,
    pub message: String,
}

impl AppError {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}: {}", self.kind, self.message)
    }
}

impl std::error::Error for AppError {}

/// Windows' codes for a server, a share or a drive that does not answer.
/// Some of them count as "not found" in Rust, and a file on a server that
/// is switched off has not been moved or deleted. The same list is in
/// `classifyError` (src/lib/errors.ts).
#[cfg(windows)]
const OUT_OF_REACH: &[i32] = &[15, 21, 51, 53, 55, 59, 64, 67, 121, 1231, 1232];

fn out_of_reach(err: &std::io::Error) -> bool {
    #[cfg(windows)]
    {
        err.raw_os_error()
            .is_some_and(|code| OUT_OF_REACH.contains(&code))
    }
    #[cfg(not(windows))]
    {
        let _ = err;
        false
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        let kind = if err.kind() == std::io::ErrorKind::NotFound && !out_of_reach(&err) {
            ErrorKind::NotFound
        } else {
            ErrorKind::Io
        };
        Self::new(kind, err.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(err: serde_json::Error) -> Self {
        Self::new(ErrorKind::Corrupt, err.to_string())
    }
}

impl From<tauri::Error> for AppError {
    fn from(err: tauri::Error) -> Self {
        Self::new(ErrorKind::Path, err.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_missing_file_is_told_from_a_server_that_does_not_answer() {
        let gone = AppError::from(std::io::Error::from(std::io::ErrorKind::NotFound));
        assert_eq!(gone.kind, ErrorKind::NotFound);
        #[cfg(windows)]
        {
            for code in [2, 3] {
                let err = AppError::from(std::io::Error::from_raw_os_error(code));
                assert_eq!(err.kind, ErrorKind::NotFound, "{code}");
            }
            for code in OUT_OF_REACH {
                let err = AppError::from(std::io::Error::from_raw_os_error(*code));
                assert_eq!(err.kind, ErrorKind::Io, "{code}");
                // The page tells them by the code, in any language.
                assert!(err.message.contains(&format!("(os error {code})")));
            }
        }
    }
}
