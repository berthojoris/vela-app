use crate::git::mutation::Mutation;
use crate::git::worktree::GitManager;
use crate::models::PushToRepoResult;
use crate::process::{hidden_command, output};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

const MAX_DIFF_PROMPT_BYTES: usize = 12 * 1024;
const OPENCODE_RUN_TIMEOUT: Duration = Duration::from_secs(90);
const OPENCODE_ACP_TIMEOUT: Duration = Duration::from_secs(120);
const MAX_RUN_OUTPUT_BYTES: usize = 512 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpenCodeTarget {
    Direct(PathBuf),
    CmdShim(PathBuf),
}

impl OpenCodeTarget {
    fn command(&self, args: &[&str]) -> Command {
        match self {
            Self::Direct(exe) => {
                let mut cmd = hidden_command(&exe.to_string_lossy());
                cmd.args(args);
                cmd
            }
            Self::CmdShim(shim) => {
                let mut cmd = hidden_command("cmd.exe");
                cmd.arg("/C").arg(shim);
                cmd.args(args);
                cmd
            }
        }
    }
}

/// Resolves the `opencode` executable from `PATH`, preferring the native binary
/// inside `node_modules/@opencode/cli/bin/opencode.exe` when an npm shim is found
/// so `stdin`/`stdout` stay free of shell wrapper noise.
pub fn resolve_opencode_executable() -> Result<OpenCodeTarget, String> {
    let Some(path_var) = std::env::var_os("PATH") else {
        return Err("PATH environment variable is not set.".into());
    };

    let mut cmd_fallback: Option<PathBuf> = None;

    for dir in std::env::split_paths(&path_var) {
        #[cfg(windows)]
        {
            let exe = dir.join("opencode.exe");
            if exe.is_file() {
                return Ok(OpenCodeTarget::Direct(exe));
            }

            let cmd = dir.join("opencode.cmd");
            let ps1 = dir.join("opencode.ps1");
            if cmd.is_file() || ps1.is_file() {
                let bundled_exe = dir
                    .join("node_modules")
                    .join("@opencode")
                    .join("cli")
                    .join("bin")
                    .join("opencode.exe");
                if bundled_exe.is_file() {
                    return Ok(OpenCodeTarget::Direct(bundled_exe));
                }
                if cmd.is_file() && cmd_fallback.is_none() {
                    cmd_fallback = Some(cmd);
                }
            }
        }
        #[cfg(not(windows))]
        {
            let bin = dir.join("opencode");
            if bin.is_file() {
                return Ok(OpenCodeTarget::Direct(bin));
            }
        }
    }

    if let Some(shim) = cmd_fallback {
        return Ok(OpenCodeTarget::CmdShim(shim));
    }

    Err(
        "OpenCode CLI (`opencode`) was not found on PATH. Install OpenCode and restart Vela."
            .into(),
    )
}

fn truncate_utf8(input: &str, max_bytes: usize) -> String {
    if input.len() <= max_bytes {
        return input.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n... (diff truncated)", &input[..end])
}

fn run_git_capture(worktree_path: &str, args: &[&str]) -> Result<String, String> {
    let mut cmd = hidden_command("git");
    cmd.arg("-C").arg(worktree_path).args(args);
    let result = output(&mut cmd, Duration::from_secs(15), 256 * 1024)?;
    if !result.status.success() {
        let stderr = String::from_utf8_lossy(&result.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("git {} failed", args.first().copied().unwrap_or("command"))
        } else {
            stderr
        });
    }
    Ok(String::from_utf8_lossy(&result.stdout).to_string())
}

fn collect_commit_context(worktree_path: &str) -> Result<(String, String, String), String> {
    let branch = run_git_capture(worktree_path, &["rev-parse", "--abbrev-ref", "HEAD"])?
        .trim()
        .to_string();
    if branch.is_empty() || branch == "HEAD" {
        return Err("Cannot push from a detached HEAD. Checkout a branch first.".into());
    }

    let status = run_git_capture(worktree_path, &["status", "--short"])?;
    if status.trim().is_empty() {
        return Err("Working tree is clean — there are no changes to commit and push.".into());
    }

    let has_head = hidden_command("git")
        .args(["-C", worktree_path, "rev-parse", "--verify", "HEAD"])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    let diff_args = if has_head {
        vec!["diff", "--no-ext-diff", "--no-textconv", "HEAD"]
    } else {
        vec!["diff", "--no-ext-diff", "--no-textconv", "--cached"]
    };
    let diff = run_git_capture(worktree_path, &diff_args).unwrap_or_default();

    Ok((
        branch,
        truncate_utf8(status.trim(), 4 * 1024),
        truncate_utf8(diff.trim(), MAX_DIFF_PROMPT_BYTES),
    ))
}

/// Strips markdown code fences and surrounding quotes from a generated commit message.
pub fn clean_commit_message(raw: &str) -> String {
    let mut text = raw.trim().to_string();
    if text.starts_with("```") {
        if let Some(first_newline) = text.find('\n') {
            text = text[first_newline + 1..].to_string();
        }
        if let Some(end_fence) = text.rfind("```") {
            text = text[..end_fence].to_string();
        }
        text = text.trim().to_string();
    }
    if (text.starts_with('"') && text.ends_with('"') && text.len() >= 2)
        || (text.starts_with('\'') && text.ends_with('\'') && text.len() >= 2)
    {
        text = text[1..text.len() - 1].trim().to_string();
    }
    text
}

/// Extracts assistant text from `opencode run --format json` NDJSON output,
/// falling back to trimmed plain text if non-JSON output is returned.
pub fn parse_opencode_run_output(stdout: &str) -> Option<String> {
    let mut chunks = Vec::new();
    let mut saw_json = false;

    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(value) = serde_json::from_str::<Value>(trimmed) {
            saw_json = true;
            if value.get("type").and_then(Value::as_str) == Some("text") {
                if let Some(t) = value
                    .get("part")
                    .and_then(|p| p.get("text"))
                    .and_then(Value::as_str)
                {
                    chunks.push(t.to_string());
                    continue;
                }
                if let Some(t) = value.get("text").and_then(Value::as_str) {
                    chunks.push(t.to_string());
                    continue;
                }
            }
            if let Some(t) = value.get("content").and_then(Value::as_str) {
                chunks.push(t.to_string());
            } else if let Some(t) = value
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(Value::as_str)
            {
                chunks.push(t.to_string());
            }
        }
    }

    let raw = if saw_json {
        chunks.concat()
    } else {
        stdout.to_string()
    };

    let cleaned = clean_commit_message(&raw);
    if cleaned.is_empty() {
        None
    } else {
        Some(cleaned)
    }
}

fn generate_commit_message(
    target: &OpenCodeTarget,
    worktree_path: &str,
    status: &str,
    diff: &str,
) -> Result<String, String> {
    let prompt = format!(
        "Generate a concise Conventional Commits message (e.g. feat: ..., fix: ..., chore: ...) for the git changes below.\n\
         Rules:\n\
         - Output ONLY the commit message text (no markdown fences, no quotes, no explanation).\n\
         - Keep the first subject line under 72 characters.\n\n\
         Changed files:\n{status}\n\n\
         Diff:\n{diff}"
    );

    let mut cmd = target.command(&[
        "run",
        "--format",
        "json",
        "--title",
        "Vela Commit Message",
        "--",
        &prompt,
    ]);
    cmd.current_dir(Path::new(worktree_path));

    let result = output(&mut cmd, OPENCODE_RUN_TIMEOUT, MAX_RUN_OUTPUT_BYTES)?;
    let stdout = String::from_utf8_lossy(&result.stdout);
    let stderr = String::from_utf8_lossy(&result.stderr);

    if !result.status.success() {
        let detail = if stderr.trim().is_empty() {
            stdout.trim()
        } else {
            stderr.trim()
        };
        return Err(format!("opencode run failed: {detail}"));
    }

    parse_opencode_run_output(&stdout)
        .ok_or_else(|| "opencode run did not return a commit message.".to_string())
}

/// Picks the best approval option from an ACP `session/request_permission` request.
pub fn pick_permission_option_id(params: &Value) -> Option<String> {
    let options = params.get("options")?.as_array()?;
    for preferred_kind in ["allow_once", "allow_always"] {
        if let Some(opt) = options
            .iter()
            .find(|o| o.get("kind").and_then(Value::as_str) == Some(preferred_kind))
        {
            if let Some(id) = opt.get("optionId").and_then(Value::as_str) {
                return Some(id.to_string());
            }
        }
    }
    options
        .first()
        .and_then(|o| o.get("optionId"))
        .and_then(Value::as_str)
        .map(ToString::to_string)
}

fn send_json_line(stdin: &mut impl Write, payload: &Value) -> Result<(), String> {
    let line = serde_json::to_string(payload).map_err(|e| e.to_string())?;
    stdin
        .write_all(line.as_bytes())
        .and_then(|_| stdin.write_all(b"\n"))
        .and_then(|_| stdin.flush())
        .map_err(|e| format!("Failed to write to opencode acp stdin: {e}"))
}

fn wait_for_acp_response(
    rx: &mpsc::Receiver<Result<String, String>>,
    stdin: &mut impl Write,
    expected_id: u64,
    deadline: Instant,
    collected_text: &mut String,
) -> Result<Value, String> {
    loop {
        let remaining = deadline
            .checked_duration_since(Instant::now())
            .ok_or_else(|| "opencode acp timed out waiting for a response.".to_string())?;
        let line = rx
            .recv_timeout(remaining)
            .map_err(|_| "opencode acp timed out waiting for a response.".to_string())??;

        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(msg) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };

        // Handle agent -> client JSON-RPC requests (such as permission prompts).
        if let (Some(req_id), Some(method)) = (
            msg.get("id").filter(|id| !id.is_null()),
            msg.get("method").and_then(Value::as_str),
        ) {
            if method == "session/request_permission" {
                let params = msg.get("params").unwrap_or(&Value::Null);
                let reply = if let Some(option_id) = pick_permission_option_id(params) {
                    json!({
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "result": {
                            "outcome": {
                                "outcome": "selected",
                                "optionId": option_id
                            }
                        }
                    })
                } else {
                    json!({
                        "jsonrpc": "2.0",
                        "id": req_id,
                        "result": {
                            "outcome": {
                                "outcome": "cancelled"
                            }
                        }
                    })
                };
                send_json_line(stdin, &reply)?;
            } else {
                let reply = json!({
                    "jsonrpc": "2.0",
                    "id": req_id,
                    "error": {
                        "code": -32601,
                        "message": format!("Unsupported ACP client method: {method}")
                    }
                });
                send_json_line(stdin, &reply)?;
            }
            continue;
        }

        // Collect streaming assistant message chunks from `session/update`.
        if msg.get("method").and_then(Value::as_str) == Some("session/update") {
            if let Some(update) = msg.get("params").and_then(|p| p.get("update")) {
                let kind = update.get("sessionUpdate").and_then(Value::as_str);
                if kind == Some("agent_message_chunk") {
                    if let Some(text) = update
                        .get("content")
                        .and_then(|c| c.get("text"))
                        .and_then(Value::as_str)
                    {
                        collected_text.push_str(text);
                    }
                }
            }
            continue;
        }

        if msg.get("id").and_then(Value::as_u64) == Some(expected_id) {
            if let Some(err) = msg.get("error") {
                let err_msg = err
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("Unknown ACP error");
                return Err(format!("opencode acp error: {err_msg}"));
            }
            return Ok(msg.get("result").cloned().unwrap_or(Value::Null));
        }
    }
}

struct ChildGuard(Option<Child>);
impl Drop for ChildGuard {
    fn drop(&mut self) {
        if let Some(mut child) = self.0.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

fn push_via_acp(
    target: &OpenCodeTarget,
    worktree_path: &str,
    branch: &str,
    commit_message: &str,
) -> Result<String, String> {
    let mut cmd = target.command(&["acp"]);
    cmd.current_dir(Path::new(worktree_path))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to start opencode acp: {e}"))?;

    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Failed to open opencode acp stdin.".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Failed to open opencode acp stdout.".to_string())?;
    let stderr = child.stderr.take();

    let mut guard = ChildGuard(Some(child));

    // Drain stderr in background so the child cannot block on a full pipe.
    let stderr_handle = std::thread::Builder::new()
        .name("opencode-acp-stderr".into())
        .spawn(move || {
            let mut buf = Vec::new();
            if let Some(s) = stderr {
                let _ = s.take(16 * 1024).read_to_end(&mut buf);
            }
            String::from_utf8_lossy(&buf).trim().to_string()
        })
        .ok();

    let (tx, rx) = mpsc::channel::<Result<String, String>>();
    let _reader_handle = std::thread::Builder::new()
        .name("opencode-acp-stdout".into())
        .spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) => {
                        let _ = tx.send(Err("opencode acp exited before completing.".into()));
                        break;
                    }
                    Ok(_) => {
                        if tx.send(Ok(line.clone())).is_err() {
                            break;
                        }
                    }
                    Err(e) => {
                        let _ = tx.send(Err(format!("Failed reading opencode acp output: {e}")));
                        break;
                    }
                }
            }
        });

    let deadline = Instant::now() + OPENCODE_ACP_TIMEOUT;
    let mut collected_text = String::new();

    let run_result: Result<String, String> = (|| {
        send_json_line(
            &mut stdin,
            &json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": 1,
                    "capabilities": {}
                }
            }),
        )?;
        wait_for_acp_response(&rx, &mut stdin, 1, deadline, &mut collected_text)?;

        send_json_line(
            &mut stdin,
            &json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "session/new",
                "params": {
                    "cwd": worktree_path,
                    "mcpServers": []
                }
            }),
        )?;
        let session_result =
            wait_for_acp_response(&rx, &mut stdin, 2, deadline, &mut collected_text)?;
        let session_id = session_result
            .get("sessionId")
            .and_then(Value::as_str)
            .ok_or_else(|| "opencode acp did not return a sessionId.".to_string())?
            .to_string();

        let acp_prompt = format!(
            "Stage all changes in this repository, commit them using the exact commit message below, and push to the active branch `{branch}` on `origin`.\n\n\
             Exact commit message:\n{commit_message}\n\n\
             Execute these git steps in order:\n\
             1. git add -A\n\
             2. git commit using the exact message above\n\
             3. git push -u origin {branch}\n\n\
             Reply concisely with the result."
        );

        send_json_line(
            &mut stdin,
            &json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "session/prompt",
                "params": {
                    "sessionId": session_id,
                    "prompt": [
                        {
                            "type": "text",
                            "text": acp_prompt
                        }
                    ]
                }
            }),
        )?;
        wait_for_acp_response(&rx, &mut stdin, 3, deadline, &mut collected_text)?;

        Ok(collected_text.trim().to_string())
    })();

    drop(stdin);
    if let Some(mut child) = guard.0.take() {
        let _ = child.kill();
        let _ = child.wait();
    }

    match run_result {
        Ok(text) => Ok(if text.is_empty() {
            format!("Committed and pushed to {branch}.")
        } else {
            text
        }),
        Err(err) => {
            let stderr_text = stderr_handle
                .and_then(|h| h.join().ok())
                .unwrap_or_default();
            if stderr_text.is_empty() {
                Err(err)
            } else {
                Err(format!("{err} ({stderr_text})"))
            }
        }
    }
}

/// Generates a commit message via `opencode run` and commits + pushes to the
/// active branch via `opencode acp`.
pub fn push_to_repo_with_opencode<F>(
    worktree_path: &str,
    mut on_stage: F,
) -> Result<PushToRepoResult, String>
where
    F: FnMut(&str),
{
    let path = GitManager::directory(worktree_path)?;
    let _mutation = Mutation::repository(&path)?;
    let target = resolve_opencode_executable()?;

    let (branch, status, diff) = collect_commit_context(&path)?;

    on_stage("generating");
    let commit_message = generate_commit_message(&target, &path, &status, &diff)?;

    on_stage("pushing");
    let output_text = push_via_acp(&target, &path, &branch, &commit_message)?;

    Ok(PushToRepoResult {
        commit_message,
        branch,
        output: output_text,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clean_commit_message_strips_fences_and_quotes() {
        assert_eq!(
            clean_commit_message("```\nfeat: add push button\n```"),
            "feat: add push button"
        );
        assert_eq!(
            clean_commit_message("\"fix: handle empty diff\""),
            "fix: handle empty diff"
        );
        assert_eq!(
            clean_commit_message("'chore: update deps'"),
            "chore: update deps"
        );
    }

    #[test]
    fn parse_opencode_run_output_reads_ndjson_text_events() {
        let ndjson = r#"
{"type":"step_start","part":{}}
{"type":"text","part":{"text":"feat: add "}}
{"type":"text","part":{"text":"push to repo"}}
{"type":"step_finish","part":{}}
"#;
        assert_eq!(
            parse_opencode_run_output(ndjson).as_deref(),
            Some("feat: add push to repo")
        );
    }

    #[test]
    fn parse_opencode_run_output_falls_back_to_plain_text() {
        assert_eq!(
            parse_opencode_run_output("fix: resolve race condition\n").as_deref(),
            Some("fix: resolve race condition")
        );
        assert_eq!(parse_opencode_run_output("   \n  "), None);
    }

    #[test]
    fn pick_permission_option_id_prefers_allow_once() {
        let params = json!({
            "options": [
                {"optionId": "reject", "kind": "reject_once"},
                {"optionId": "allow_1", "kind": "allow_once"},
                {"optionId": "allow_all", "kind": "allow_always"}
            ]
        });
        assert_eq!(
            pick_permission_option_id(&params).as_deref(),
            Some("allow_1")
        );
    }
}
