use super::shell_integration::configure_shell;
use crate::agent::supervisor::AgentSupervisor;
use crate::process::{hidden_command, output};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const OUTPUT_WINDOW: usize = 64 * 1024;
const STREAM_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_SESSIONS: usize = 32;

#[derive(Default)]
struct FlowState {
    ready: bool,
    stopped: bool,
    pending: usize,
}

#[derive(Default)]
struct OutputFlow {
    state: Mutex<FlowState>,
    changed: Condvar,
}

impl OutputFlow {
    fn reserve(&self, bytes: usize) -> Result<(), String> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| "Terminal stream state is unavailable")?;
        let deadline = Instant::now() + STREAM_TIMEOUT;
        while !state.stopped && (!state.ready || state.pending + bytes > OUTPUT_WINDOW) {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(
                    "Terminal renderer stopped responding. Close this tab and open a new terminal."
                        .into(),
                );
            }
            state = self
                .changed
                .wait_timeout(state, remaining)
                .map_err(|_| "Terminal stream state is unavailable")?
                .0;
        }
        if state.stopped {
            return Err("Terminal closed".into());
        }
        state.pending += bytes;
        Ok(())
    }
    fn acknowledge(&self, bytes: usize) -> Result<(), String> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| "Terminal stream state is unavailable")?;
        if bytes > state.pending {
            return Err("Invalid terminal output acknowledgement".into());
        }
        state.pending -= bytes;
        self.changed.notify_all();
        Ok(())
    }
    fn stop(&self) {
        let mut state = self.state.lock().unwrap_or_else(|error| error.into_inner());
        state.stopped = true;
        self.changed.notify_all();
    }
    fn stopped(&self) -> bool {
        self.state.lock().map(|state| state.stopped).unwrap_or(true)
    }
}

struct InputChunk {
    data: Vec<u8>,
    completed: mpsc::SyncSender<Result<(), String>>,
}

struct ActiveSession {
    input: mpsc::SyncSender<Option<InputChunk>>,
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    pid: Option<u32>,
    flow: Arc<OutputFlow>,
}

#[derive(Clone, Default)]
pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, Arc<ActiveSession>>>>,
    spawning: Arc<Mutex<()>>,
    closing: Arc<AtomicBool>,
}

impl PtyManager {
    pub fn new() -> Self {
        Self::default()
    }

    fn session(&self, id: &str) -> Result<Arc<ActiveSession>, String> {
        self.sessions
            .lock()
            .map_err(|_| "Terminal registry is unavailable")?
            .get(id)
            .cloned()
            .ok_or_else(|| format!("Terminal {id} has already exited"))
    }

    // Startup takes the full terminal descriptor; splitting it would add no clarity.
    #[allow(clippy::too_many_arguments)]
    pub fn spawn<R: tauri::Runtime>(
        &self,
        app: AppHandle<R>,
        id: String,
        shell: String,
        args: Vec<String>,
        cwd: String,
        cols: u16,
        rows: u16,
    ) -> Result<Option<u32>, String> {
        // Serialise startup separately: terminal writes/resize/ack never wait on
        // ConPTY or shell creation while holding the global session registry.
        let _spawn = self
            .spawning
            .lock()
            .map_err(|_| "Terminal startup state is unavailable")?;
        if self.closing.load(Ordering::Acquire) {
            return Err("Vela is shutting down. New terminals cannot be opened.".into());
        }
        if id.is_empty()
            || id.len() > 128
            || !id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
        {
            return Err("Invalid terminal identifier".into());
        }
        if !std::path::Path::new(&cwd).is_dir() {
            return Err(format!(
                "Directory does not exist or is inaccessible: {cwd}"
            ));
        }
        if args.len() > 64
            || args
                .iter()
                .any(|arg| arg.len() > 32768 || arg.contains('\0'))
            || shell.len() > 32768
            || shell.contains('\0')
        {
            return Err("Terminal command arguments exceed the supported limits".into());
        }
        let sessions = self
            .sessions
            .lock()
            .map_err(|_| "Terminal registry is unavailable")?;
        if sessions.contains_key(&id) {
            return Err("This terminal ID is already in use".into());
        }
        if sessions.len() >= MAX_SESSIONS {
            return Err(
                "The 32 terminal limit has been reached. Close an unused tab first.".into(),
            );
        }
        drop(sessions);
        let resolved_shell = if shell.is_empty() || shell == "default" {
            if AgentSupervisor::check_binary_exists("pwsh.exe") {
                "pwsh.exe".into()
            } else {
                "powershell.exe".into()
            }
        } else {
            shell
        };
        let mut command = CommandBuilder::new(&resolved_shell);
        command.cwd(&cwd);
        configure_shell(&mut command, &resolved_shell, &args);
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: rows.clamp(10, 500),
                cols: cols.clamp(20, 1000),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|error| format!("Unable to create terminal: {error}"))?;
        // Acquire I/O before spawning so failures cannot leave an unowned child.
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|error| error.to_string())?;
        let mut writer = pair
            .master
            .take_writer()
            .map_err(|error| error.to_string())?;
        let mut child = pair.slave.spawn_command(command).map_err(|error| format!("Cannot launch '{resolved_shell}': {error}. Check the executable and working directory."))?;
        drop(pair.slave);
        let pid = child.process_id();
        let flow = Arc::new(OutputFlow::default());
        let (input, receiver) = mpsc::sync_channel::<Option<InputChunk>>(32);
        let session = Arc::new(ActiveSession {
            input,
            master: Mutex::new(Some(pair.master)),
            killer: Mutex::new(child.clone_killer()),
            pid,
            flow: flow.clone(),
        });
        self.sessions
            .lock()
            .map_err(|_| "Terminal registry is unavailable")?
            .insert(id.clone(), session.clone());

        let input_flow = flow.clone();
        let input_app = app.clone();
        let input_id = id.clone();
        let writer_thread = std::thread::Builder::new()
            .name(format!("pty-input-{id}"))
            .spawn(move || {
                while !input_flow.stopped() {
                    match receiver.recv_timeout(Duration::from_secs(2)) {
                        Ok(Some(chunk)) => {
                            let result = writer
                                .write_all(&chunk.data)
                                .and_then(|_| writer.flush())
                                .map_err(|error| format!("Terminal input failed: {error}"));
                            let failed = result.is_err();
                            if let Err(error) = &result {
                                if !input_flow.stopped() {
                                    let _ = input_app.emit(&format!("pty-error-{input_id}"), error);
                                }
                            }
                            let _ = chunk.completed.send(result);
                            if failed {
                                input_flow.stop();
                                break;
                            }
                        }
                        Ok(None) | Err(mpsc::RecvTimeoutError::Disconnected) => break,
                        Err(mpsc::RecvTimeoutError::Timeout) => (),
                    }
                }
            });
        if let Err(error) = writer_thread {
            let _ = self.kill(&id);
            return Err(format!("Cannot start terminal input worker: {error}"));
        }

        // ConPTY does not close its output pipe merely because the shell exited.
        // Wait independently and close the pseudoconsole while the reader drains it.
        let (exit_tx, exit_rx) = mpsc::sync_channel(1);
        let monitor_session = session.clone();
        let monitor = std::thread::Builder::new()
            .name(format!("pty-process-{id}"))
            .spawn(move || {
                let code = child.wait().ok().map(|status| status.exit_code());
                let master = monitor_session
                    .master
                    .lock()
                    .unwrap_or_else(|error| error.into_inner())
                    .take();
                drop(master); // ClosePseudoConsole may wait for the concurrent output reader.
                let _ = exit_tx.send(code);
            });
        if let Err(error) = monitor {
            let _ = self.kill(&id);
            return Err(format!("Cannot start process monitor: {error}"));
        }

        let map = self.sessions.clone();
        let reader_session = session.clone();
        let reader_id = id.clone();
        let reader_thread = std::thread::Builder::new()
            .name(format!("pty-output-{id}"))
            .spawn(move || {
                let event = format!("pty-output-{reader_id}");
                let mut buffer = vec![0u8; 16384];
                let mut failure = None;
                // Gate even EOF until the UI has installed its exit listener.
                if let Err(error) = flow.reserve(0) {
                    failure = Some(error);
                }
                while failure.is_none() && !flow.stopped() {
                    match reader.read(&mut buffer) {
                        Ok(0) => break,
                        Ok(size) => {
                            if let Err(error) = flow.reserve(size) {
                                failure = Some(error);
                                break;
                            }
                            if let Err(error) = app.emit(&event, buffer[..size].to_vec()) {
                                failure = Some(error.to_string());
                                break;
                            }
                        }
                        Err(error) => {
                            if !flow.stopped() {
                                failure = Some(format!("Terminal output ended: {error}"));
                            }
                            break;
                        }
                    }
                }
                if failure.is_some() && !flow.stopped() {
                    // taskkill terminates descendants; the owned killer is the fallback.
                    let _ = terminate_tree(&reader_session);
                }
                if failure.is_some() || flow.stopped() {
                    if let Ok(mut killer) = reader_session.killer.lock() {
                        let _ = killer.kill();
                    }
                    // Closing ConPTY can flush final bytes. Drain them on cancellation so
                    // ClosePseudoConsole cannot deadlock behind an abandoned output pipe.
                    let _ = std::io::copy(&mut reader, &mut std::io::sink());
                }
                flow.stop();
                let _ = reader_session.input.try_send(None);
                let code = exit_rx.recv_timeout(Duration::from_secs(5)).ok().flatten();
                if let Some(error) = failure {
                    let _ = app.emit(&format!("pty-error-{reader_id}"), error);
                }
                if let Ok(mut sessions) = map.lock() {
                    if sessions
                        .get(&reader_id)
                        .is_some_and(|current| Arc::ptr_eq(current, &reader_session))
                    {
                        sessions.remove(&reader_id);
                    }
                }
                let _ = app.emit(&format!("pty-exit-{reader_id}"), code);
            });
        if let Err(error) = reader_thread {
            let _ = self.kill(&id);
            return Err(format!("Cannot start terminal output worker: {error}"));
        }
        Ok(pid)
    }

    pub fn start_output(&self, id: &str) -> Result<(), String> {
        let session = self.session(id)?;
        let mut state = session
            .flow
            .state
            .lock()
            .map_err(|_| "Terminal stream is unavailable")?;
        state.ready = true;
        session.flow.changed.notify_all();
        Ok(())
    }
    pub fn acknowledge(&self, id: &str, bytes: usize) -> Result<(), String> {
        // A final write callback may arrive just after natural process exit.
        let session = self
            .sessions
            .lock()
            .map_err(|_| "Terminal registry is unavailable")?
            .get(id)
            .cloned();
        if let Some(session) = session {
            session.flow.acknowledge(bytes)?;
        }
        Ok(())
    }
    pub fn write(&self, id: &str, data: &[u8]) -> Result<(), String> {
        if data.len() > 16 * 1024 {
            return Err("Input is too large. Paste in smaller sections.".into());
        }
        let session = self.session(id)?;
        if session.flow.stopped() {
            return Err("This terminal has exited. Open a new tab.".into());
        }
        let (completed, receiver) = mpsc::sync_channel(1);
        session
            .input
            .try_send(Some(InputChunk {
                data: data.to_vec(),
                completed,
            }))
            .map_err(|error| -> String {
                match error {
                    mpsc::TrySendError::Full(_) => {
                        "Terminal input is busy. Wait for the current paste to finish.".into()
                    }
                    mpsc::TrySendError::Disconnected(_) => {
                        "Terminal input has closed. Open a new tab.".into()
                    }
                }
            })?;
        receiver
            .recv_timeout(Duration::from_secs(10))
            .map_err(|_| {
                "Terminal input stopped responding. Close this tab before retrying the command."
                    .to_string()
            })?
    }
    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let session = self.session(id)?;
        let master = session
            .master
            .lock()
            .map_err(|_| "Terminal resize state is unavailable")?;
        master
            .as_ref()
            .ok_or("Terminal process has exited")?
            .resize(PtySize {
                rows: rows.clamp(10, 500),
                cols: cols.clamp(20, 1000),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|error| error.to_string())
    }
    pub fn kill(&self, id: &str) -> Result<(), String> {
        let session = self
            .sessions
            .lock()
            .map_err(|_| "Terminal registry is unavailable")?
            .get(id)
            .cloned();
        let Some(session) = session else {
            return Ok(());
        };
        // Never mark the tab closed if termination actually failed.
        terminate_tree(&session)?;
        session.flow.stop();
        let _ = session.input.try_send(None);
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|_| "Terminal registry is unavailable")?;
        if sessions
            .get(id)
            .is_some_and(|current| Arc::ptr_eq(current, &session))
        {
            sessions.remove(id);
        }
        Ok(())
    }
    pub fn shutdown(&self) -> Result<(), String> {
        self.closing.store(true, Ordering::Release);
        let _spawn = self
            .spawning
            .lock()
            .map_err(|_| "Terminal startup state is unavailable")?;
        let ids: Vec<String> = self
            .sessions
            .lock()
            .map_err(|_| "Terminal registry is unavailable")?
            .keys()
            .cloned()
            .collect();
        let mut errors = Vec::new();
        for id in ids {
            if let Err(error) = self.kill(&id) {
                errors.push(error);
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors.join("\n"))
        }
    }

    pub fn cancel_shutdown(&self) {
        self.closing.store(false, Ordering::Release);
    }
}

#[cfg(windows)]
fn process_exited(pid: u32, timeout: Duration) -> bool {
    use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, ERROR_INVALID_PARAMETER, WAIT_OBJECT_0,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    const SYNCHRONIZE: u32 = 0x0010_0000;
    // SAFETY: OpenProcess returns either null or an owned handle closed below.
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE, 0, pid) };
    if handle.is_null() {
        // Invalid PID means the process is gone; access denied means it still
        // exists but termination cannot be verified.
        // SAFETY: GetLastError requires no preconditions.
        return unsafe { GetLastError() } == ERROR_INVALID_PARAMETER;
    }
    let wait_ms = timeout.as_millis().min(u32::MAX as u128) as u32;
    // SAFETY: handle is a valid process handle with SYNCHRONIZE access.
    let waited = unsafe { WaitForSingleObject(handle, wait_ms) };
    // SAFETY: handle was returned by OpenProcess and is not used again.
    unsafe { CloseHandle(handle) };
    waited == WAIT_OBJECT_0
}

fn terminate_tree(session: &ActiveSession) -> Result<(), String> {
    if let Some(pid) = session.pid {
        #[cfg(windows)]
        {
            let result = output(
                hidden_command("taskkill").args(["/F", "/T", "/PID", &pid.to_string()]),
                Duration::from_secs(5),
                64 * 1024,
            );
            if result.is_ok_and(|result| result.status.success()) {
                return Ok(());
            }
            // taskkill and TerminateProcess both fail with access denied when
            // the process has already exited on its own.
            if process_exited(pid, Duration::ZERO) {
                return Ok(());
            }
            let kill_error = match session.killer.lock() {
                Ok(mut killer) => killer
                    .kill()
                    .err()
                    .map(|error| format!("Cannot terminate terminal: {error}")),
                Err(_) => Some("Terminal process handle is unavailable".into()),
            };
            // portable-pty's Windows killer can report an error even when it
            // terminated the process, so confirm the outcome with the OS.
            if process_exited(pid, Duration::from_secs(2)) {
                return Ok(());
            }
            return Err(kill_error
                .unwrap_or_else(|| "Cannot terminate terminal: process is still running".into()));
        }
        #[cfg(not(windows))]
        {
            let _ = output(
                hidden_command("kill").args(["-9", &pid.to_string()]),
                Duration::from_secs(5),
                64 * 1024,
            );
        }
    }
    // Uses the owned OS process handle, not a potentially recycled PID.
    session
        .killer
        .lock()
        .map_err(|_| "Terminal process handle is unavailable")?
        .kill()
        .map_err(|error| format!("Cannot terminate terminal: {error}"))
}

#[cfg(test)]
#[path = "manager_tests.rs"]
mod tests;
