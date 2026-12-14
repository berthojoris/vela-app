use super::mutation::Mutation;
use super::worktree::GitManager;
use crate::agent::codex::CodexTarget;
use crate::models::PushToRepoResult;
use crate::process::output;
use std::time::Duration;

const GIT_WRITE_TIMEOUT: Duration = Duration::from_secs(120);
const GIT_OUTPUT_LIMIT: usize = 256 * 1024;
const PATCH_PROMPT_LIMIT: usize = 12 * 1024;

pub fn push_to_repo(
    worktree_path: &str,
    on_stage: impl FnMut(&str),
) -> Result<PushToRepoResult, String> {
    push_with_generator(
        worktree_path,
        || {
            let codex = CodexTarget::resolve()?;
            Ok(move |stat: &str, diff: &str| codex.generate(stat, diff))
        },
        on_stage,
    )
}

fn git_read(path: &str, args: &[&str]) -> Result<String, String> {
    GitManager::run(
        GitManager::git_cmd().args(["-C", path]).args(args),
        GIT_OUTPUT_LIMIT,
    )
    .and_then(GitManager::checked)
    .map(|result| String::from_utf8_lossy(&result.stdout).trim().to_string())
}

fn git_write(path: &str, args: &[&str]) -> Result<String, String> {
    output(
        GitManager::git_cmd().args(["-C", path]).args(args),
        GIT_WRITE_TIMEOUT,
        GIT_OUTPUT_LIMIT,
    )
    .and_then(GitManager::checked)
    .map(|result| String::from_utf8_lossy(&result.stdout).trim().to_string())
}

fn checked_branch(path: &str) -> Result<String, String> {
    git_read(path, &["symbolic-ref", "--quiet", "HEAD"])
        .ok()
        .filter(|branch| branch.starts_with("refs/heads/") && branch.len() > "refs/heads/".len())
        .ok_or_else(|| "Cannot push from a detached HEAD. Check out a branch first.".into())
}

fn optional_head(path: &str) -> Result<Option<String>, String> {
    let result = GitManager::run(
        GitManager::git_cmd().args(["-C", path, "rev-parse", "--verify", "--quiet", "HEAD"]),
        GIT_OUTPUT_LIMIT,
    )?;
    if result.status.code() == Some(1) {
        return Ok(None); // Unborn branch.
    }
    GitManager::checked(result)
        .map(|value| Some(String::from_utf8_lossy(&value.stdout).trim().to_string()))
}

fn bounded_patch(mut patch: String) -> String {
    if patch.len() > PATCH_PROMPT_LIMIT {
        let mut end = PATCH_PROMPT_LIMIT;
        while !patch.is_char_boundary(end) {
            end -= 1;
        }
        patch.truncate(end);
        patch.push_str("\n[Patch truncated; use the staged summary for full file coverage.]");
    }
    patch
}

fn push_with_generator<G>(
    worktree_path: &str,
    setup_generator: impl FnOnce() -> Result<G, String>,
    mut on_stage: impl FnMut(&str),
) -> Result<PushToRepoResult, String>
where
    G: FnOnce(&str, &str) -> Result<String, String>,
{
    let path = GitManager::directory(worktree_path)?;
    let _operation = Mutation::repository(&path)?;
    let branch_ref = checked_branch(&path)?;
    let branch = branch_ref.trim_start_matches("refs/heads/");
    if git_read(&path, &["status", "--short"])?.is_empty() {
        return Err("Working tree is clean. There are no changes to commit and push.".into());
    }
    git_read(&path, &["remote", "get-url", "--push", "origin"]).map_err(|_| {
        "No origin remote is configured. Add it before using Push To Repo.".to_string()
    })?;
    let head = optional_head(&path)?;
    let generate = setup_generator()?;

    on_stage("generating");
    git_write(&path, &["add", "-A", "--"])
        .map_err(|error| format!("Could not stage changes: {error}"))?;
    let result_before_commit = (|| {
        let tree = git_read(&path, &["write-tree"])?;
        let stat = git_read(&path, &["diff", "--cached", "--no-ext-diff", "--stat"])?;
        if stat.is_empty() {
            return Err("There are no staged changes to commit.".into());
        }
        // Don't read binary contents. Use a capped patch, or fall back to the full
        // bounded file summary if reading the patch exceeded the subprocess limit.
        let patch = match git_read(
            &path,
            &["diff", "--cached", "--no-ext-diff", "--no-textconv", "--"],
        ) {
            Ok(patch) => bounded_patch(patch),
            Err(error) if error.starts_with("Command output exceeds") => {
                "[Patch exceeded the read limit; use the staged summary.]".into()
            }
            Err(error) => return Err(error),
        };
        let message = generate(&stat, &patch)?;
        if checked_branch(&path)? != branch_ref
            || optional_head(&path)? != head
            || git_read(&path, &["write-tree"])? != tree
        {
            return Err("The branch, HEAD, or staged changes changed while Codex was working. Review the current state before trying again.".into());
        }
        Ok((message, tree))
    })();
    let (message, tree) = result_before_commit.map_err(|error: String| {
        format!(
            "{error}\nNo commit or push was attempted. Check the staged changes before retrying."
        )
    })?;

    on_stage("pushing");
    git_write(&path, &["commit", "-m", &message]).map_err(|error| {
        format!("Commit did not report success; no push was attempted. Check git status and git log before retrying.\n{error}")
    })?;
    let commit = git_read(&path, &["rev-parse", "--verify", "HEAD"]).map_err(|error| {
        format!("Git reported a commit, but its ID could not be read. No push attempted.\n{error}")
    })?;
    if checked_branch(&path).ok().as_deref() != Some(branch_ref.as_str())
        || git_read(&path, &["rev-parse", "HEAD^{tree}"])
            .ok()
            .as_deref()
            != Some(tree.as_str())
    {
        return Err(format!("Commit {commit} exists locally, but the branch or committed contents changed. Nothing was pushed."));
    }
    let refspec = format!("{branch_ref}:{branch_ref}");
    git_write(&path, &["push", "--porcelain", "--set-upstream", "--", "origin", &refspec])
        .map_err(|error| format!(
            "Commit {commit} succeeded locally. Push to origin/{branch} was not confirmed: {error}\nCheck the remote and retry the push from the terminal if needed. Do not create another commit."
        ))?;

    Ok(PushToRepoResult {
        commit_message: message,
        branch: branch.into(),
        output: format!("Pushed commit {commit} to origin/{branch}."),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use uuid::Uuid;

    struct Repo {
        root: PathBuf,
        local: String,
        remote: String,
    }
    impl Repo {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("vela-push-test-{}", Uuid::new_v4()));
            let remote = root.join("remote.git").to_string_lossy().into_owned();
            let local = root.join("local").to_string_lossy().into_owned();
            fs::create_dir_all(&local).unwrap();
            git_write(&local, &["init", "--initial-branch=main"]).unwrap();
            git_write(
                &local,
                &["init", "--bare", "--initial-branch=main", &remote],
            )
            .unwrap();
            git_write(&local, &["config", "user.name", "Vela Test"]).unwrap();
            git_write(&local, &["config", "user.email", "vela@example.test"]).unwrap();
            git_write(&local, &["config", "commit.gpgsign", "false"]).unwrap();
            git_write(&local, &["remote", "add", "origin", &remote]).unwrap();
            Self {
                root,
                local,
                remote,
            }
        }
        fn edit(&self) {
            fs::write(
                PathBuf::from(&self.local).join("hello.txt"),
                "new staged content\n",
            )
            .unwrap();
        }
    }
    impl Drop for Repo {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn stages_new_files_generates_message_and_pushes_to_a_local_remote() {
        let repo = Repo::new();
        repo.edit();
        let mut stages = Vec::new();
        let result = push_with_generator(
            &repo.local,
            || {
                Ok(|stat: &str, diff: &str| {
                    assert!(stat.contains("hello.txt"));
                    assert!(diff.contains("+new staged content"));
                    Ok("feat: add hello file".into())
                })
            },
            |stage| stages.push(stage.to_string()),
        )
        .unwrap();
        assert_eq!(stages, ["generating", "pushing"]);
        assert_eq!(result.branch, "main");
        assert_eq!(
            git_read(&repo.remote, &["log", "-1", "--format=%s"]).unwrap(),
            "feat: add hello file"
        );
        assert_eq!(
            git_read(&repo.local, &["rev-parse", "--abbrev-ref", "@{upstream}"]).unwrap(),
            "origin/main"
        );
    }

    #[test]
    fn reports_failed_push_without_hiding_local_commit() {
        let repo = Repo::new();
        repo.edit();
        fs::remove_dir_all(&repo.remote).unwrap();
        let error = push_with_generator(
            &repo.local,
            || Ok(|_: &str, _: &str| Ok("feat: keep local commit".into())),
            |_| {},
        )
        .err()
        .unwrap();
        assert!(error.contains("succeeded locally"));
        assert!(error.contains("Push to origin/main was not confirmed"));
        assert_eq!(
            git_read(&repo.local, &["log", "-1", "--format=%s"]).unwrap(),
            "feat: keep local commit"
        );
    }

    #[test]
    fn refuses_to_commit_when_the_index_changes_during_generation() {
        let repo = Repo::new();
        repo.edit();
        let path = &repo.local;
        let error = push_with_generator(
            path,
            || {
                Ok(|_: &str, _: &str| {
                    fs::write(PathBuf::from(path).join("hello.txt"), "concurrent change\n")
                        .unwrap();
                    git_write(path, &["add", "hello.txt"]).unwrap();
                    Ok("feat: describe original change".into())
                })
            },
            |_| {},
        )
        .err()
        .unwrap();
        assert!(error.contains("staged changes changed"));
        assert_eq!(optional_head(path).unwrap(), None);
    }
}
