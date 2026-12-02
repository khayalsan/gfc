use serde::Serialize;
use std::{
    env, io,
    path::{Path, PathBuf},
    process::Stdio,
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    process::Command,
    time::timeout,
};

const STREAM_LIMIT: usize = 64 * 1024;

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Output {
    pub program: String,
    pub stdout: String,
    pub stderr: String,
    pub status: Option<i32>,
    pub timed_out: bool,
    pub truncated: bool,
    pub elapsed_ms: u128,
}

fn executable(path: &Path) -> bool {
    let Ok(meta) = path.metadata() else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(windows)]
    {
        path.extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
    }
}

pub fn resolve(name: &str) -> Result<PathBuf, String> {
    if name.is_empty() || name.len() > 4096 || name.contains('\0') {
        return Err("Enter an executable name or an absolute path.".into());
    }
    let input = Path::new(name);
    if input.is_absolute() && executable(input) {
        return Ok(input.into());
    }
    if input.is_absolute() || input.components().count() != 1 || name.contains(['/', '\\']) {
        return Err("Choose an executable file using its full path.".into());
    }
    for dir in
        env::split_paths(&env::var_os("PATH").unwrap_or_default()).filter(|p| p.is_absolute())
    {
        let path = dir.join(input);
        if executable(&path) {
            return Ok(path);
        }
        #[cfg(windows)]
        if path.extension().is_none() && executable(&path.with_extension("exe")) {
            return Ok(path.with_extension("exe"));
        }
    }
    Err(format!("Could not find {name} on PATH. Try its full path."))
}

async fn capture(mut pipe: impl AsyncRead + Unpin, bytes: &mut Vec<u8>) -> io::Result<bool> {
    let mut buffer = [0; 8192];
    let mut clipped = false;
    loop {
        let n = pipe.read(&mut buffer).await?;
        if n == 0 {
            return Ok(clipped);
        }
        let keep = n.min(STREAM_LIMIT - bytes.len());
        bytes.extend_from_slice(&buffer[..keep]);
        clipped |= keep != n;
    }
}

pub async fn execute(path: &Path, argv: &[String], limit: Duration) -> Result<Output, String> {
    if argv.len() > 256
        || argv.iter().any(|s| s.contains('\0'))
        || argv.iter().map(String::len).sum::<usize>() > 64 * 1024
    {
        return Err("Arguments exceed the limit or contain a null character.".into());
    }
    let start = Instant::now();
    let mut command = Command::new(path);
    command
        .args(argv)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(unix)]
    command.process_group(0);
    #[cfg(windows)]
    command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    let mut child = command
        .spawn()
        .map_err(|e| format!("Could not start the executable: {e}"))?;
    #[cfg(unix)]
    let group = child.id();
    let stdout = child.stdout.take().unwrap();
    let stderr = child.stderr.take().unwrap();
    let (mut out, mut err) = (Vec::new(), Vec::new());
    // A deadline covers both the child and inherited pipe handles held by descendants.
    let result = timeout(limit, async {
        tokio::try_join!(
            child.wait(),
            capture(stdout, &mut out),
            capture(stderr, &mut err)
        )
    })
    .await;
    let (status, timed_out, truncated) = match result {
        Ok(Ok((status, a, b))) => (status.code(), false, a || b),
        other => {
            #[cfg(unix)]
            if let Some(pid) = group {
                // The child starts in its own process group, scoped to this invocation.
                unsafe {
                    libc::kill(-(pid as i32), libc::SIGKILL);
                }
            }
            let _ = child.start_kill();
            let _ = timeout(Duration::from_secs(1), child.wait()).await;
            if let Ok(Err(error)) = other {
                return Err(error.to_string());
            }
            (
                None,
                true,
                out.len() == STREAM_LIMIT || err.len() == STREAM_LIMIT,
            )
        }
    };
    Ok(Output {
        program: path.to_string_lossy().into_owned(),
        stdout: String::from_utf8_lossy(&out).into_owned(),
        stderr: String::from_utf8_lossy(&err).into_owned(),
        status,
        timed_out,
        truncated,
        elapsed_ms: start.elapsed().as_millis(),
    })
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    #[tokio::test]
    async fn passes_values_literally_and_collects_both_streams() {
        let path = resolve("printf").unwrap();
        let literal = "a b; * $(date)";
        let output = execute(
            &path,
            &["%s".into(), literal.into()],
            Duration::from_secs(2),
        )
        .await
        .unwrap();
        assert_eq!((output.status, output.stdout.as_str()), (Some(0), literal));
        let output = execute(
            &resolve("wc").unwrap(),
            &["--unknown-gfc-option".into()],
            Duration::from_secs(2),
        )
        .await
        .unwrap();
        assert_ne!(output.status, Some(0));
        assert!(!output.stderr.is_empty());
    }
    #[tokio::test]
    async fn bounds_time_and_retained_bytes() {
        let output = execute(
            &resolve("sleep").unwrap(),
            &["10".into()],
            Duration::from_millis(75),
        )
        .await
        .unwrap();
        assert!(output.timed_out);
        let output = execute(
            &resolve("head").unwrap(),
            &["-c".into(), "100000".into(), "/dev/zero".into()],
            Duration::from_secs(2),
        )
        .await
        .unwrap();
        assert!(output.truncated);
        assert_eq!(output.stdout.len(), STREAM_LIMIT);
    }
}
