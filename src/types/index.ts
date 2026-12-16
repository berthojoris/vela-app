export type AgentType =
  'claude_code' | 'gemini_cli' | 'aider' | 'codex' | 'open_code' | 'droid_cli' | 'antigravity' | { custom: string };

export interface TerminalSession {
  id: string;
  title: string;
  shell: string;
  cwd: string;
  worktree_id: string | null;
  cols: number;
  rows: number;
  pid: number | null;
  is_agent: boolean;
  agent_type: AgentType | null;
  /** Frontend-only lifecycle state; the backend wire model does not contain this. */
  exited?: boolean;
}

export interface GitWorktree {
  id: string;
  name: string;
  path: string;
  branch: string;
  is_main: boolean;
  dirty_files_count: number | null;
  status_error: string | null;
  active_agent_name: string | null;
}

export interface GitBranch {
  name: string;
  is_current: boolean;
  /** Path of the worktree where this branch is checked out, if any. */
  checked_out_at: string | null;
}

export interface FileDiff {
  path: string;
  status: string; // "M", "A", "D", "R"
  additions: number;
  deletions: number;
  diff_content: string;
  rollback_error: string | null;
  /** Source path of a rename or copy; `null` for every other status. */
  original_path: string | null;
}

/** Full text of both sides of one changed file. `notice` explains a missing side. */
export interface FileDiffSides {
  original: string | null;
  modified: string | null;
  notice: string | null;
}

/** An open editor file whose on-disk changes the frontend wants to hear about. */
export interface WatchTarget {
  root: string;
  path: string;
}

/** Payload of the `file-changed` event; `root`/`path` echo the watched target verbatim. */
export interface FileChangeEvent {
  root: string;
  path: string;
  exists: boolean;
}

/** Lightweight changed-file entry for the sidebar: status and line counts, no patch text. */
export interface ChangedFile {
  path: string;
  status: string; // git porcelain XY, trimmed: "M", "A", "D", "R", "??", ...
  additions: number;
  deletions: number;
}

export interface WorktreeChanges {
  /** All changed entries reported by git status; `files` may be capped below this. */
  total: number;
  files: ChangedFile[];
}

export interface ShellProfile {
  id: string;
  name: string;
  executable: string;
  args: string[];
  is_agent: boolean;
  agent_type: AgentType | null;
}

export interface FileEntry {
  name: string;
  path: string;
  is_dir: boolean;
}

export interface DirectoryListing {
  entries: FileEntry[];
  truncated: boolean;
}

export interface TextFile {
  content: string;
  revision: string;
  line_ending: string;
  has_bom: boolean;
}

export interface PushToRepoResult {
  commit_message: string;
  branch: string;
  output: string;
}

export type PushToRepoStage = 'generating' | 'pushing';

export interface PushToRepoStatusEvent {
  worktreePath: string;
  stage: PushToRepoStage;
}

export type PushToRepoRunState = 'running' | 'success' | 'error';

/**
 * Frontend-only push state. The store keys these by worktree path so switching
 * terminal tabs never loses an in-flight push or its result.
 */
export interface PushToRepoEntry {
  worktreePath: string;
  /** Normalized worktree path, used as the store key and for event matching. */
  worktreePathKey: string;
  worktreeId: string | null;
  branch: string;
  status: PushToRepoRunState;
  stage: PushToRepoStage | null;
  result: PushToRepoResult | null;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
}
