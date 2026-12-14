use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct FileEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct DirectoryListing {
    pub entries: Vec<FileEntry>,
    pub truncated: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct TextFile {
    pub content: String,
    pub revision: String,
    pub line_ending: String,
    pub has_bom: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum AgentType {
    ClaudeCode,
    GeminiCli,
    Aider,
    Codex,
    OpenCode,
    DroidCli,
    Antigravity,
    Custom(String),
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct TerminalSession {
    pub id: String,
    pub title: String,
    pub shell: String,
    pub cwd: String,
    pub worktree_id: Option<String>,
    pub cols: u16,
    pub rows: u16,
    pub pid: Option<u32>,
    pub is_agent: bool,
    pub agent_type: Option<AgentType>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct GitWorktree {
    pub id: String,
    pub name: String,
    pub path: String,
    pub branch: String,
    pub is_main: bool,
    pub dirty_files_count: Option<usize>,
    pub status_error: Option<String>,
    pub active_agent_name: Option<String>,
}

/// A local branch and its checkout state across the repository's worktrees.
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct GitBranch {
    pub name: String,
    pub is_current: bool,
    /// Path of the worktree where this branch is checked out, if any.
    pub checked_out_at: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct FileDiff {
    pub path: String,
    pub status: String, // "M", "A", "D", "R"
    pub additions: usize,
    pub deletions: usize,
    pub diff_content: String,
    pub rollback_error: Option<String>,
}

/// Lightweight changed-file entry for the sidebar: status and line counts, no patch text.
#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ChangedFile {
    pub path: String,
    pub status: String,
    pub additions: usize,
    pub deletions: usize,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct WorktreeChanges {
    /// All changed entries reported by git status; `files` may be capped below this.
    pub total: usize,
    pub files: Vec<ChangedFile>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ShellProfile {
    pub id: String,
    pub name: String,
    pub executable: String,
    pub args: Vec<String>,
    pub is_agent: bool,
    pub agent_type: Option<AgentType>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PushToRepoResult {
    pub commit_message: String,
    pub branch: String,
    pub output: String,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn optional_terminal_fields_serialize_as_null_and_agent_types_as_snake_case() {
        let session = TerminalSession {
            id: "term-test".into(),
            title: "Test".into(),
            shell: "pwsh.exe".into(),
            cwd: "C:/repo".into(),
            worktree_id: None,
            cols: 80,
            rows: 24,
            pid: None,
            is_agent: true,
            agent_type: Some(AgentType::OpenCode),
        };

        let value = serde_json::to_value(session).expect("terminal session should serialize");
        assert_eq!(value["worktree_id"], json!(null));
        assert_eq!(value["pid"], json!(null));
        assert_eq!(value["agent_type"], json!("open_code"));

        let ag_val =
            serde_json::to_value(AgentType::Antigravity).expect("agent type should serialize");
        assert_eq!(ag_val, json!("antigravity"));
    }
}
