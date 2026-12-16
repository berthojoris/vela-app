import { GitWorktree, PushToRepoEntry, TerminalSession } from '../types';
import { normalizePath } from '../stores/useWorktreeStore';

export interface PushBadge {
  label: string;
  title: string;
  ariaLabel: string;
  className: string;
  pulse: boolean;
}

export function describePushBadge(entry: PushToRepoEntry): PushBadge {
  if (entry.status === 'running') {
    if (entry.stage === 'pushing') {
      return {
        label: 'PUSH',
        title: `Committing and pushing ${entry.branch}…`,
        ariaLabel: `Push status: committing and pushing ${entry.branch}`,
        className: 'border-sky-400/40 bg-sky-400/10 text-sky-300',
        pulse: true,
      };
    }
    return {
      label: 'MSG',
      title: `Codex is generating the commit message for ${entry.branch}…`,
      ariaLabel: 'Push status: generating the commit message with Codex',
      className: 'border-orca-amber/40 bg-orca-amber/10 text-orca-amber',
      pulse: true,
    };
  }
  if (entry.status === 'success') {
    const branch = entry.result?.branch ?? entry.branch;
    const subject = entry.result?.commit_message ?? 'changes pushed';
    return {
      label: 'DONE',
      title: `Pushed to ${branch}: ${subject}`,
      ariaLabel: `Push complete: pushed to ${branch}`,
      className: 'border-orca-emerald/40 bg-orca-emerald/10 text-orca-emerald',
      pulse: false,
    };
  }
  return {
    label: 'FAIL',
    title: `Push failed: ${entry.error ?? 'Unknown error'}`,
    ariaLabel: `Push failed: ${entry.error ?? 'Unknown error'}`,
    className: 'border-orca-rose/40 bg-orca-rose/10 text-orca-rose',
    pulse: false,
  };
}

/**
 * Finds the push owned by a tab's current worktree. The active repository's worktree
 * list is checked first; the stored worktree id covers tabs in another repository,
 * and an exact cwd match covers a tab whose worktree id was cleared by `cd`.
 */
export function findPushEntryForSession(
  session: TerminalSession,
  entries: Record<string, PushToRepoEntry>,
  worktrees: GitWorktree[]
): PushToRepoEntry | undefined {
  const normCwd = normalizePath(session.cwd);
  const worktree = [...worktrees]
    .sort((a, b) => b.path.length - a.path.length)
    .find((candidate) => {
      if (session.worktree_id && candidate.id === session.worktree_id) return true;
      const path = normalizePath(candidate.path);
      const prefix = path.endsWith('/') ? path : `${path}/`;
      return normCwd === path || normCwd.startsWith(prefix);
    });
  if (worktree) {
    const matched = entries[normalizePath(worktree.path)];
    if (matched) return matched;
  }
  const values = Object.values(entries);
  if (session.worktree_id) {
    const byId = values.find((entry) => entry.worktreeId === session.worktree_id);
    if (byId) return byId;
  }
  return values.find((entry) => entry.worktreePathKey === normCwd);
}
