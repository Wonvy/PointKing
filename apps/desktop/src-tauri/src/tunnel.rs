//! Cloudflare quick tunnel: finds an installed `cloudflared` or downloads a
//! pinned release (checked against its SHA-256), then runs
//! `cloudflared tunnel --url http://127.0.0.1:<port>` and reports the public
//! https://….trycloudflare.com address once the tunnel is connected.
//!
//! Errors are short codes; the web app turns them into text.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use sha2::{Digest, Sha256};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::watch;

pub const VERSION: &str = "2026.11.2";

struct Release {
    file: &'static str,
    sha256: &'static str,
    size: u64,
    archive: bool,
}

/// The pinned cloudflared build for this platform (digests from the GitHub release).
fn release() -> Option<Release> {
    let (file, sha256, size, archive) = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => ("cloudflared-darwin-arm64.tgz", "f6d58eeec91ad1ec5fd1f7e4a587303772929b2625be5d24068033851c36ff55", 19_889_939, true),
        ("macos", "x86_64") => ("cloudflared-darwin-amd64.tgz", "6153d9ec629174882a3adbff2f7dc5a24b4f3bdd7ccc38eaa84fba26eb890311", 21_885_875, true),
        ("windows", "x86_64") => ("cloudflared-windows-amd64.exe", "555b46c85582461d189cac30d14ad05480d612613801be9f110b8ce08c5b2113", 55_470_800, false),
        ("windows", "x86") => ("cloudflared-windows-386.exe", "272154d4b8a83a2a9bd55502ab27e721838c42772396751eb5a5fc4739c9f23a", 38_150_792, false),
        ("linux", "x86_64") => ("cloudflared-linux-amd64", "56f13335143ec0e22772963290683a84a04114a35ec64cbc794a4d39ff9bb8cf", 40_334_417, false),
        ("linux", "aarch64") => ("cloudflared-linux-arm64", "04a7b7f08bce85d56b26ffe1fdbfbb21a074495a363d16f0783c40e25b5c5281", 37_820_665, false),
        _ => return None,
    };
    Some(Release { file, sha256, size, archive })
}

/// Approximate download size, so the app can say how much it will fetch.
pub fn download_size() -> Option<u64> {
    release().map(|release| release.size)
}

fn binary_name() -> &'static str {
    if cfg!(windows) {
        "cloudflared.exe"
    } else {
        "cloudflared"
    }
}

/// No console window flashing up on Windows.
fn hide_window(command: &mut Command) {
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    #[cfg(not(windows))]
    let _ = command;
}

/// An installed cloudflared (PATH or the usual install folders), else ours.
pub fn find(bin_dir: &Path) -> Option<PathBuf> {
    let name = binary_name();
    let mut candidates: Vec<PathBuf> = std::env::var_os("PATH").map(|path| std::env::split_paths(&path).map(|dir| dir.join(name)).collect()).unwrap_or_default();
    // GUI apps on macOS get a minimal PATH, so look where Homebrew and the installers put it.
    for dir in ["/opt/homebrew/bin", "/usr/local/bin", "C:\\Program Files (x86)\\cloudflared", "C:\\Program Files\\cloudflared"] {
        candidates.push(Path::new(dir).join(name));
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        candidates.push(Path::new(&local).join("Microsoft").join("WinGet").join("Links").join(name));
    }
    let ours = bin_dir.join(name);
    if ours.is_file() && bin_dir.join(".verified").is_file() {
        candidates.push(ours);
    }
    candidates.into_iter().find(|candidate| candidate.is_file())
}

fn sha256_file(path: &Path) -> std::io::Result<String> {
    let mut file = std::fs::File::open(path)?;
    let mut hasher = Sha256::new();
    std::io::copy(&mut file, &mut hasher)?;
    Ok(hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect())
}

fn extract_binary(archive: &Path, target: &Path) -> std::io::Result<()> {
    let gzip = flate2::read::GzDecoder::new(std::fs::File::open(archive)?);
    let mut tar = tar::Archive::new(gzip);
    for entry in tar.entries()? {
        let mut entry = entry?;
        if entry.path()?.file_name().and_then(|name| name.to_str()) == Some("cloudflared") {
            let mut out = std::fs::File::create(target)?;
            std::io::copy(&mut entry, &mut out)?;
            return Ok(());
        }
    }
    Err(std::io::Error::other("cloudflared not found in archive"))
}

async fn fetch(url: &str, target: &Path) -> Result<std::process::ExitStatus, std::io::Error> {
    let mut curl = Command::new(if cfg!(windows) { "curl.exe" } else { "curl" });
    curl.args(["-fL", "--retry", "2", "--connect-timeout", "20", "-sS", "-o"]).arg(target).arg(url).stdout(Stdio::null()).stderr(Stdio::null()).kill_on_drop(true);
    hide_window(&mut curl);
    match curl.status().await {
        Ok(status) => Ok(status),
        // Windows before 10 (1803) has no curl.exe; PowerShell can download too.
        Err(_) if cfg!(windows) => {
            let mut shell = Command::new("powershell");
            shell
                .args(["-NoProfile", "-NonInteractive", "-Command"])
                .arg(format!("$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -UseBasicParsing -Uri '{url}' -OutFile '{}'", target.display()))
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .kill_on_drop(true);
            hide_window(&mut shell);
            shell.status().await
        }
        Err(error) => Err(error),
    }
}

/// Downloads the pinned cloudflared into `bin_dir`, reporting progress 0..1.
pub async fn download(bin_dir: &Path, progress: impl Fn(f64) + Send) -> Result<PathBuf, String> {
    let release = release().ok_or("tunnel_unsupported")?;
    std::fs::create_dir_all(bin_dir).map_err(|_| "tunnel_download_failed")?;
    let url = format!("https://github.com/cloudflare/cloudflared/releases/download/{VERSION}/{}", release.file);
    let part = bin_dir.join(format!("{}.part", release.file));
    let _ = std::fs::remove_file(&part);

    let download = fetch(&url, &part);
    tokio::pin!(download);
    let status = loop {
        tokio::select! {
            status = &mut download => break status,
            _ = tokio::time::sleep(Duration::from_millis(250)) => {
                let size = std::fs::metadata(&part).map(|meta| meta.len()).unwrap_or(0);
                progress((size as f64 / release.size as f64).min(0.99));
            }
        }
    };
    if !status.is_ok_and(|status| status.success()) {
        let _ = std::fs::remove_file(&part);
        return Err("tunnel_download_failed".into());
    }

    let check = part.clone();
    let digest = tokio::task::spawn_blocking(move || sha256_file(&check)).await.map_err(|_| "tunnel_download_failed")?.map_err(|_| "tunnel_download_failed")?;
    if digest != release.sha256 {
        let _ = std::fs::remove_file(&part);
        return Err("tunnel_checksum_mismatch".into());
    }

    let binary = bin_dir.join(binary_name());
    if release.archive {
        let (archive, target) = (part.clone(), binary.clone());
        tokio::task::spawn_blocking(move || extract_binary(&archive, &target)).await.map_err(|_| "tunnel_download_failed")?.map_err(|_| "tunnel_download_failed")?;
        let _ = std::fs::remove_file(&part);
    } else {
        std::fs::rename(&part, &binary).map_err(|_| "tunnel_download_failed")?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&binary, std::fs::Permissions::from_mode(0o755)).map_err(|_| "tunnel_download_failed")?;
    }
    std::fs::write(bin_dir.join(".verified"), VERSION).map_err(|_| "tunnel_download_failed")?;
    progress(1.0);
    Ok(binary)
}

/// The quick-tunnel address in a cloudflared log line, if there is one.
pub fn parse_url(line: &str) -> Option<String> {
    let start = line.find("https://")?;
    let url: String = line[start..].chars().take_while(|c| !c.is_whitespace() && *c != '|').collect();
    url.trim_end_matches('/').ends_with(".trycloudflare.com").then_some(url)
}

pub enum Event {
    /// Connected: clients can use this address now.
    Online(String),
}

/// Runs one tunnel until cloudflared exits or `stop` turns true. Returns the
/// last error line cloudflared printed, if any.
pub async fn run(binary: &Path, port: u16, config: &Path, mut stop: watch::Receiver<bool>, mut on_event: impl FnMut(Event)) -> Result<(), String> {
    let mut command = Command::new(binary);
    command
        .arg("tunnel")
        .arg("--no-autoupdate")
        .arg("--config")
        .arg(config)
        .arg("--url")
        .arg(format!("http://127.0.0.1:{port}"))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    hide_window(&mut command);
    let mut child = command.spawn().map_err(|_| "tunnel_start_failed".to_owned())?;

    let (lines_tx, mut lines) = tokio::sync::mpsc::unbounded_channel::<String>();
    for stream in [child.stderr.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>), child.stdout.take().map(|s| Box::new(s) as Box<dyn tokio::io::AsyncRead + Unpin + Send>)].into_iter().flatten() {
        let tx = lines_tx.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(stream).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
    }
    drop(lines_tx);

    let mut url: Option<String> = None;
    let mut online = false;
    let mut last_error: Option<String> = None;
    loop {
        tokio::select! {
            changed = stop.changed() => {
                if changed.is_err() || *stop.borrow() {
                    let _ = child.kill().await;
                    return Ok(());
                }
            }
            line = lines.recv() => {
                let Some(line) = line else {
                    // Output closed: cloudflared is exiting.
                    let _ = child.wait().await;
                    break;
                };
                if url.is_none() {
                    url = parse_url(&line);
                }
                if line.contains(" ERR ") {
                    last_error = Some(line.clone());
                }
                if !online && url.is_some() && line.contains("Registered tunnel connection") {
                    online = true;
                    on_event(Event::Online(url.clone().unwrap_or_default()));
                }
            }
        }
    }
    match last_error {
        Some(error) if !online => Err(format!("tunnel_failed: {}", error.chars().take(300).collect::<String>())),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_quick_tunnel_url() {
        let line = "2026-11-30T10:00:00Z INF |  https://bright-river-sample.trycloudflare.com                          |";
        assert_eq!(parse_url(line).as_deref(), Some("https://bright-river-sample.trycloudflare.com"));
        assert_eq!(parse_url("INF Visit https://www.cloudflare.com/website-terms/"), None);
        assert_eq!(parse_url("no url here"), None);
    }

    #[test]
    fn every_desktop_platform_has_a_pinned_build() {
        assert!(release().is_some(), "no pinned cloudflared for {} {}", std::env::consts::OS, std::env::consts::ARCH);
    }
}
