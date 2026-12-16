pub mod agent;

// MockRuntime links TaskDialogIndirect too. Unit-test executables need Tauri's
// Common Controls v6 resource, but normal binaries already receive it once.
#[cfg(all(test, windows, target_env = "msvc"))]
#[link(name = "vela_test_manifest", kind = "static", modifiers = "-bundle")]
extern "C" {}
mod diagnostics;
mod files;
pub mod git;
pub mod models;
pub mod process;
#[cfg(windows)]
mod process_job;
pub mod pty;
mod watcher;

use agent::supervisor::AgentSupervisor;
use git::worktree::GitManager;
use models::{
    AgentType, FileDiff, GitBranch, GitWorktree, PushToRepoResult, ShellProfile, TerminalSession,
    WorktreeChanges,
};
use models::{DirectoryListing, FileDiffSides, TextFile, WatchTarget};
use pty::manager::PtyManager;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager, State, Window};
use watcher::FileWatcher;

const GIT_WRITE_CLOSE_MESSAGE: &str =
    "A Git write is still running. Wait for it to finish before closing Vela.";

/// Window-close gate owned by the backend. The frontend reports unsaved editor
/// files here instead of registering a JS `onCloseRequested` listener: that
/// listener makes Tauri defer every close to `window.destroy()` from JS, which
/// needs an extra ACL permission and would bypass the Git-write guard below.
/// Closes without a confirmed quit (see `CloseBlock::NeedsConfirmation`) emit
/// `app-close-requested` so the UI can show the quit-confirmation modal.
#[derive(Default)]
struct CloseGuard {
    unsaved_editor_changes: AtomicBool,
    /// One-shot pass for the next close request after the user saved or
    /// discarded their files in the unsaved-changes dialog.
    unsaved_changes_confirmed: AtomicBool,
    /// One-shot pass for the next close request after the user confirmed the
    /// quit-confirmation modal.
    close_confirmed: AtomicBool,
}

#[derive(Debug, PartialEq, Eq)]
enum CloseBlock {
    GitWrite,
    UnsavedFiles,
    /// No user confirmation for quitting the app yet; the frontend shows the
    /// quit-confirmation modal and retries with `close_window(closeConfirmed: true)`.
    NeedsConfirmation,
}

fn close_block(
    git_writing: bool,
    unsaved: bool,
    confirmed: bool,
    close_confirmed: bool,
) -> Option<CloseBlock> {
    if git_writing {
        Some(CloseBlock::GitWrite)
    } else if unsaved && !confirmed {
        Some(CloseBlock::UnsavedFiles)
    } else if !close_confirmed {
        Some(CloseBlock::NeedsConfirmation)
    } else {
        None
    }
}

// The parameter list mirrors the IPC wire contract; the frontend sends each field.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn spawn_terminal(
    app: AppHandle,
    pty_manager: State<'_, PtyManager>,
    id: String,
    title: String,
    shell: String,
    args: Vec<String>,
    cwd: String,
    cols: u16,
    rows: u16,
    worktree_id: Option<String>,
    is_agent: bool,
    agent_type: Option<AgentType>,
) -> Result<TerminalSession, String> {
    let manager = pty_manager.inner().clone();
    tokio::task::spawn_blocking(move || {
        let resolved_cwd = if cwd.trim().is_empty() {
            std::env::current_dir()
                .map(|p| p.to_string_lossy().to_string())
                .map_err(|error| format!("Cannot read the default directory: {error}"))?
        } else {
            cwd
        };
        let clean_cwd = GitManager::normalize_path(&resolved_cwd);

        let pid = manager.spawn(
            app,
            id.clone(),
            shell.clone(),
            args,
            clean_cwd.clone(),
            cols,
            rows,
        )?;

        Ok(TerminalSession {
            id,
            title,
            shell,
            cwd: clean_cwd,
            worktree_id,
            cols,
            rows,
            pid,
            is_agent,
            agent_type,
        })
    })
    .await
    .map_err(|error| format!("Terminal startup worker failed: {error}"))?
}

#[tauri::command]
async fn write_terminal(
    pty_manager: State<'_, PtyManager>,
    id: String,
    data: String,
) -> Result<(), String> {
    let manager = pty_manager.inner().clone();
    tokio::task::spawn_blocking(move || manager.write(&id, data.as_bytes()))
        .await
        .map_err(|error| format!("Terminal input worker failed: {error}"))?
}

#[tauri::command]
async fn resize_terminal(
    pty_manager: State<'_, PtyManager>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let manager = pty_manager.inner().clone();
    tokio::task::spawn_blocking(move || manager.resize(&id, cols, rows))
        .await
        .map_err(|error| format!("Resize worker failed: {error}"))?
}

#[tauri::command]
async fn kill_terminal(pty_manager: State<'_, PtyManager>, id: String) -> Result<(), String> {
    let manager = pty_manager.inner().clone();
    tokio::task::spawn_blocking(move || manager.kill(&id))
        .await
        .map_err(|error| format!("Termination worker failed: {error}"))?
}

#[tauri::command]
fn acknowledge_terminal_output(
    pty_manager: State<'_, PtyManager>,
    id: String,
    bytes: usize,
) -> Result<(), String> {
    pty_manager.acknowledge(&id, bytes)
}

#[tauri::command]
async fn report_frontend_error(message: String) -> Result<(), String> {
    if message.len() > 32768 {
        return Err("Diagnostic message is too long".into());
    }
    tokio::task::spawn_blocking(move || diagnostics::record(&message))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn start_terminal_output(pty_manager: State<'_, PtyManager>, id: String) -> Result<(), String> {
    pty_manager.start_output(&id)
}

#[tauri::command]
async fn find_git_repo(path: Option<String>) -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(move || GitManager::find_repo_root(path.as_deref()))
        .await
        .map_err(|e| format!("Task execution error: {}", e))?
}

#[tauri::command]
async fn list_directory(root: String, path: String) -> Result<DirectoryListing, String> {
    tokio::task::spawn_blocking(move || files::list(&root, &path))
        .await
        .map_err(|e| format!("File listing worker failed: {e}"))?
}

#[tauri::command]
async fn read_text_file(root: String, path: String) -> Result<TextFile, String> {
    tokio::task::spawn_blocking(move || files::read(&root, &path))
        .await
        .map_err(|e| format!("File reading worker failed: {e}"))?
}

#[tauri::command]
async fn save_text_file(
    root: String,
    path: String,
    content: String,
    expected_revision: String,
) -> Result<TextFile, String> {
    tokio::task::spawn_blocking(move || files::save(&root, &path, &content, &expected_revision))
        .await
        .map_err(|e| format!("File saving worker failed: {e}"))?
}

/// Replaces the set of editor files watched for on-disk changes (emits `file-changed`).
#[tauri::command]
async fn set_watched_files(
    app: AppHandle,
    file_watcher: State<'_, FileWatcher>,
    files: Vec<WatchTarget>,
) -> Result<(), String> {
    if files.len() > 256 {
        return Err("Too many files to watch at once.".into());
    }
    let file_watcher = file_watcher.inner().clone();
    tokio::task::spawn_blocking(move || {
        file_watcher.set_targets(files, move |event| {
            use tauri::Emitter;
            let _ = app.emit("file-changed", event);
        })
    })
    .await
    .map_err(|e| format!("File watcher worker failed: {e}"))?
}

#[tauri::command]
async fn get_file_diff_sides(
    worktree_path: String,
    file_path: String,
    original_path: Option<String>,
) -> Result<FileDiffSides, String> {
    tokio::task::spawn_blocking(move || {
        GitManager::get_file_diff_sides(&worktree_path, &file_path, original_path.as_deref())
    })
    .await
    .map_err(|e| format!("Task execution error: {}", e))?
}

#[tauri::command]
async fn list_worktrees(
    repo_path: String,
    check_status: Option<bool>,
) -> Result<Vec<GitWorktree>, String> {
    let check = check_status.unwrap_or(true);
    tokio::task::spawn_blocking(move || GitManager::list_worktrees(&repo_path, check))
        .await
        .map_err(|e| format!("Task execution error: {}", e))?
}

/// Branch labels follow `git switch`/`git checkout`: this reads each worktree's HEAD file
/// instead of running Git, so the UI can poll it without competing with its own Git writes.
#[tauri::command]
async fn read_worktree_branches(paths: Vec<String>) -> Result<Vec<Option<String>>, String> {
    if paths.len() > 256 {
        return Err("Too many worktrees to inspect at once.".into());
    }
    tokio::task::spawn_blocking(move || GitManager::read_head_branches(&paths))
        .await
        .map_err(|e| format!("Task execution error: {}", e))
}

#[tauri::command]
async fn create_worktree(
    repo_path: String,
    branch: String,
    base_branch: Option<String>,
) -> Result<GitWorktree, String> {
    tokio::task::spawn_blocking(move || {
        GitManager::create_worktree(&repo_path, &branch, base_branch.as_deref())
    })
    .await
    .map_err(|e| format!("Task execution error: {}", e))?
}

#[tauri::command]
async fn remove_worktree(
    repo_path: String,
    worktree_path: String,
    force: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        GitManager::remove_worktree(&repo_path, &worktree_path, force)
    })
    .await
    .map_err(|e| format!("Task execution error: {}", e))?
}

#[tauri::command]
async fn list_branches(worktree_path: String) -> Result<Vec<GitBranch>, String> {
    tokio::task::spawn_blocking(move || GitManager::list_branches(&worktree_path))
        .await
        .map_err(|e| format!("Task execution error: {}", e))?
}

#[tauri::command]
async fn switch_branch(
    worktree_path: String,
    branch: String,
    stash_changes: bool,
) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        GitManager::switch_branch(&worktree_path, &branch, stash_changes)
    })
    .await
    .map_err(|e| format!("Task execution error: {}", e))?
}

#[tauri::command]
async fn get_worktree_diff(worktree_path: String) -> Result<Vec<FileDiff>, String> {
    tokio::task::spawn_blocking(move || GitManager::get_worktree_diff(&worktree_path))
        .await
        .map_err(|e| format!("Task execution error: {}", e))?
}

#[tauri::command]
async fn get_worktree_changes(worktree_path: String) -> Result<WorktreeChanges, String> {
    tokio::task::spawn_blocking(move || GitManager::get_worktree_changes(&worktree_path))
        .await
        .map_err(|e| format!("Task execution error: {}", e))?
}

#[tauri::command]
async fn commit_worktree(worktree_path: String, message: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || GitManager::commit_worktree(&worktree_path, &message))
        .await
        .map_err(|e| format!("Task execution error: {}", e))?
}

#[tauri::command]
async fn push_to_repo(app: AppHandle, worktree_path: String) -> Result<PushToRepoResult, String> {
    let event_path = worktree_path.clone();
    tokio::task::spawn_blocking(move || {
        use tauri::Emitter;
        git::push::push_to_repo(&worktree_path, |stage| {
            let _ = app.emit(
                "push-to-repo-status",
                serde_json::json!({
                    "worktreePath": event_path,
                    "stage": stage,
                }),
            );
        })
    })
    .await
    .map_err(|e| format!("Task execution error: {}", e))?
}

#[tauri::command]
async fn rollback_worktree_file(worktree_path: String, file_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || GitManager::rollback_file(&worktree_path, &file_path))
        .await
        .map_err(|e| format!("Task execution error: {}", e))?
}

#[tauri::command]
async fn reset_worktree(worktree_path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || GitManager::reset_worktree(&worktree_path))
        .await
        .map_err(|e| format!("Task execution error: {}", e))?
}

#[tauri::command]
async fn get_shell_profiles() -> Result<Vec<ShellProfile>, String> {
    tokio::task::spawn_blocking(AgentSupervisor::cached_shell_profiles)
        .await
        .map_err(|error| format!("Shell discovery worker failed: {error}"))
}

#[tauri::command]
fn toggle_maximize(window: Window) -> Result<bool, String> {
    let is_max = window.is_maximized().map_err(|e| e.to_string())?;
    if is_max {
        window.unmaximize().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        window.maximize().map_err(|e| e.to_string())?;
        Ok(true)
    }
}

#[tauri::command]
fn minimize_window(window: Window) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}

#[tauri::command]
fn set_unsaved_editor_changes(guard: State<'_, CloseGuard>, unsaved: bool) {
    guard
        .unsaved_editor_changes
        .store(unsaved, Ordering::Release);
}

#[tauri::command]
fn close_window(
    window: Window,
    guard: State<'_, CloseGuard>,
    unsaved_changes_confirmed: Option<bool>,
    close_confirmed: Option<bool>,
) -> Result<(), String> {
    if GitManager::has_active_writes() {
        return Err(GIT_WRITE_CLOSE_MESSAGE.into());
    }
    let confirmed = unsaved_changes_confirmed.unwrap_or(false);
    guard
        .unsaved_changes_confirmed
        .store(confirmed, Ordering::Release);
    guard
        .close_confirmed
        .store(close_confirmed.unwrap_or(false), Ordering::Release);
    window.close().map_err(|e| {
        guard
            .unsaved_changes_confirmed
            .store(false, Ordering::Release);
        guard.close_confirmed.store(false, Ordering::Release);
        e.to_string()
    })
}

#[tauri::command]
fn is_window_maximized(window: Window) -> Result<bool, String> {
    window.is_maximized().map_err(|e| e.to_string())
}

#[tauri::command]
fn show_window(window: Window) -> Result<(), String> {
    window.show().map_err(|e| e.to_string())
}

#[tauri::command]
async fn select_directory() -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(select_directory_blocking)
        .await
        .map_err(|error| format!("Directory dialog failed: {error}"))?
}

fn select_directory_blocking() -> Result<Option<String>, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = std::process::Command::new("powershell");
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        let output = cmd.args([
            "-NoProfile",
            "-Command",
            "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description = 'Select directory for terminal'; if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $f.SelectedPath }"
        ])
        .output()
        .map_err(|e| e.to_string())?;

        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
        }
        let path_str = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if path_str.is_empty() {
            Ok(None)
        } else {
            Ok(Some(path_str.replace('\\', "/")))
        }
    }
    #[cfg(not(windows))]
    {
        Ok(None)
    }
}

pub fn format_explorer_path(path: &str) -> Result<String, String> {
    let trimmed = path.trim().trim_matches('"');
    let path_buf = std::path::PathBuf::from(trimmed);
    if !path_buf.is_dir() {
        return Err(format!("Directory does not exist: {}", path_buf.display()));
    }
    let mut win_path = path_buf.to_string_lossy().replace('/', "\\");
    while win_path.len() > 3 && win_path.ends_with('\\') {
        win_path.pop();
    }
    Ok(win_path)
}

#[tauri::command]
async fn open_directory_in_explorer(path: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let win_path = format_explorer_path(&path)?;

        #[cfg(windows)]
        {
            crate::process::hidden_command("explorer.exe")
                .arg(&win_path)
                .spawn()
                .map(|_| ())
                .map_err(|error| format!("Cannot open File Explorer: {error}"))
        }
        #[cfg(not(windows))]
        {
            let _ = win_path;
            Err("Opening File Explorer is only supported on Windows.".into())
        }
    })
    .await
    .map_err(|error| format!("File Explorer worker failed: {error}"))?
}

#[tauri::command]
async fn open_in_ide(path: String, ide: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let win_path = format_explorer_path(&path)?;

        #[cfg(windows)]
        {
            // ponytail: known install locations only; add PATH/PATHEXT scan
            // (AgentSupervisor::check_binary_exists) if a custom install shows up.
            let exe = find_ide_exe(&ide)
                .ok_or_else(|| format!("{ide} is not installed at a known location."))?;
            crate::process::hidden_command(&exe)
                .arg(&win_path)
                .spawn()
                .map(|_| ())
                .map_err(|error| format!("Cannot open {ide}: {error}"))
        }
        #[cfg(not(windows))]
        {
            let _ = win_path;
            Err("Opening an IDE is only supported on Windows.".into())
        }
    })
    .await
    .map_err(|error| format!("IDE launcher worker failed: {error}"))?
}

/// Returns the first existing executable path for a known IDE (Windows only).
#[cfg(windows)]
fn find_ide_exe(ide: &str) -> Option<String> {
    let local = std::env::var("LOCALAPPDATA").unwrap_or_default();
    let program_files =
        std::env::var("ProgramFiles").unwrap_or_else(|_| "C:\\Program Files".into());
    let candidates: Vec<String> = match ide {
        "antigravity" => vec![
            format!(r"{local}\Programs\Antigravity IDE\Antigravity IDE.exe"),
            format!(r"{local}\Programs\antigravity\Antigravity.exe"),
        ],
        "cursor" => vec![
            format!(r"{program_files}\cursor\Cursor.exe"),
            format!(r"{local}\Programs\cursor\Cursor.exe"),
        ],
        _ => return None,
    };
    candidates
        .into_iter()
        .find(|candidate| std::path::Path::new(candidate).is_file())
}

/// IDEs installed on this machine; drives launcher button visibility.
#[tauri::command]
fn detect_ides() -> Vec<String> {
    #[cfg(windows)]
    {
        ["antigravity", "cursor"]
            .into_iter()
            .filter(|ide| find_ide_exe(ide).is_some())
            .map(str::to_string)
            .collect()
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    diagnostics::install_panic_hook();
    let pty_manager = PtyManager::new();

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(pty_manager)
        .manage(CloseGuard::default())
        .manage(FileWatcher::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                use tauri::Emitter;
                let guard = window.state::<CloseGuard>();
                let block = close_block(
                    GitManager::has_active_writes(),
                    guard.unsaved_editor_changes.load(Ordering::Acquire),
                    guard.unsaved_changes_confirmed.swap(false, Ordering::AcqRel),
                    guard.close_confirmed.swap(false, Ordering::AcqRel),
                );
                match block {
                    Some(CloseBlock::GitWrite) => {
                        api.prevent_close();
                        let _ = window.emit("app-error", GIT_WRITE_CLOSE_MESSAGE);
                    }
                    Some(CloseBlock::UnsavedFiles) => {
                        api.prevent_close();
                        let _ = window.emit("close-blocked-unsaved-files", ());
                    }
                    Some(CloseBlock::NeedsConfirmation) => {
                        api.prevent_close();
                        let _ = window.emit("app-close-requested", ());
                    }
                    None => {}
                }
            }
        })
        .setup(|app| {
            // The frontend reveals the window as soon as React mounts. This is a
            // safety net for a failed frontend load, not a startup delay.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(3));
                if let Some(window) = handle.get_webview_window("main") {
                    if !window.is_visible().unwrap_or(false) {
                        let _ = window.show();
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            spawn_terminal,
            acknowledge_terminal_output,
            report_frontend_error,
            write_terminal,
            resize_terminal,
            kill_terminal,
            start_terminal_output,
            find_git_repo,
            list_directory,
            read_text_file,
            save_text_file,
            set_watched_files,
            get_file_diff_sides,
            list_worktrees,
            read_worktree_branches,
            create_worktree,
            remove_worktree,
            list_branches,
            switch_branch,
            get_worktree_diff,
            get_worktree_changes,
            commit_worktree,
            push_to_repo,
            rollback_worktree_file,
            reset_worktree,
            get_shell_profiles,
            toggle_maximize,
            minimize_window,
            set_unsaved_editor_changes,
            close_window,
            is_window_maximized,
            show_window,
            select_directory,
            open_directory_in_explorer,
            open_in_ide,
            detect_ides,
        ])
        .build(tauri::generate_context!())
        .map(|app| {
            let shutting_down = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
            app.run(move |handle, event| {
                if let tauri::RunEvent::ExitRequested { api, .. } = event {
                    if !shutting_down.swap(true, std::sync::atomic::Ordering::AcqRel) {
                        api.prevent_exit();
                        let handle = handle.clone();
                        let shutting_down = shutting_down.clone();
                        std::thread::spawn(move || {
                            let manager = handle.state::<PtyManager>().inner().clone();
                            let mut shutdown_error = None;
                            for attempt in 0..3 {
                                match manager.shutdown() {
                                    Ok(()) => {
                                        handle.exit(0);
                                        return;
                                    }
                                    Err(error) => shutdown_error = Some(error),
                                }
                                if attempt < 2 {
                                    std::thread::sleep(std::time::Duration::from_millis(300));
                                }
                            }
                            let error = shutdown_error.unwrap_or_else(|| "Terminal shutdown failed.".into());
                            diagnostics::record(&format!("Terminal shutdown: {error}"));
                            manager.cancel_shutdown();
                            shutting_down.store(false, std::sync::atomic::Ordering::Release);
                            if let Some(window) = handle.get_webview_window("main") {
                                let _ = window.show();
                                use tauri::Emitter;
                                let _ = window.emit(
                                    "app-error",
                                    format!("Vela could not stop every terminal process, so it stayed open. Close the terminal tabs and try again. {error}"),
                                );
                            }
                        });
                    }
                }
            })
        })
        .unwrap_or_else(|error| diagnostics::record(&format!("Unable to start Vela: {error}")));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_explorer_path_normalizes_to_windows_backslashes() {
        let current = std::env::current_dir().unwrap();
        let forward_str = current.to_string_lossy().replace('\\', "/");
        let formatted = format_explorer_path(&forward_str).expect("Valid dir should format");
        assert!(
            !formatted.contains('/'),
            "Formatted path should not have forward slashes: {formatted}"
        );
        assert!(formatted.contains('\\') || formatted.len() <= 3);
        assert!(
            !formatted.ends_with('\\') || formatted.len() <= 3,
            "Non-root path should not end with backslash: {formatted}"
        );
    }

    #[test]
    fn close_block_prefers_git_writes_and_honors_confirmed_unsaved_files() {
        assert_eq!(
            close_block(false, false, false, false),
            Some(CloseBlock::NeedsConfirmation)
        );
        assert_eq!(close_block(false, false, false, true), None);
        assert_eq!(
            close_block(false, true, false, true),
            Some(CloseBlock::UnsavedFiles)
        );
        assert_eq!(close_block(false, true, true, true), None);
        assert_eq!(
            close_block(true, false, false, true),
            Some(CloseBlock::GitWrite)
        );
        assert_eq!(
            close_block(true, true, true, true),
            Some(CloseBlock::GitWrite)
        );
    }

    #[test]
    fn format_explorer_path_rejects_missing_directory() {
        let result = format_explorer_path("C:/non_existent_folder_xyz_12345");
        assert!(result.is_err());
    }
}
