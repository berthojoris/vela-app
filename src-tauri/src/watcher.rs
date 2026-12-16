//! Watches the files open in the editor and reports on-disk changes as `file-changed` events.
//!
//! Each file's parent directory is watched non-recursively, so atomic saves (write a temporary
//! file, then rename it over the original) and delete-then-recreate sequences are both seen.
//! Events are coalesced per file and flushed at most once per `FLUSH_INTERVAL`, which keeps a
//! continuously appended log file refreshing without flooding IPC.
use crate::files;
use crate::models::{FileChangeEvent, WatchTarget};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

pub const MAX_WATCHED_FILES: usize = 64;
const FLUSH_INTERVAL: Duration = Duration::from_millis(200);

/// Parent directory plus lower-cased file name (Windows names are case-insensitive).
type TargetKey = (PathBuf, String);
type Targets = Arc<Mutex<HashMap<TargetKey, Vec<WatchTarget>>>>;
type Emit = Box<dyn Fn(FileChangeEvent) + Send + 'static>;

struct Active {
    watcher: RecommendedWatcher,
    directories: HashSet<PathBuf>,
    targets: Targets,
}

#[derive(Clone, Default)]
pub struct FileWatcher {
    active: Arc<Mutex<Option<Active>>>,
}

fn key(directory: &Path, name: &str) -> TargetKey {
    (directory.to_path_buf(), name.to_lowercase())
}

fn flush(pending: &mut HashSet<TargetKey>, targets: &Targets, emit: &Emit) {
    let events: Vec<FileChangeEvent> = {
        let Ok(targets) = targets.lock() else {
            pending.clear();
            return;
        };
        pending
            .drain()
            .filter_map(|key| targets.get(&key).map(|list| (key, list)))
            .flat_map(|((directory, _), list)| {
                list.iter()
                    .map(|target| {
                        let name = target.path.rsplit('/').next().unwrap_or(&target.path);
                        FileChangeEvent {
                            root: target.root.clone(),
                            path: target.path.clone(),
                            exists: directory.join(name).is_file(),
                        }
                    })
                    .collect::<Vec<_>>()
            })
            .collect()
    };
    for event in events {
        emit(event);
    }
}

fn start(emit: Emit) -> Result<Active, String> {
    let (sender, receiver) = mpsc::channel::<PathBuf>();
    let watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        let Ok(event) = result else { return };
        if matches!(event.kind, EventKind::Access(_)) {
            return;
        }
        for path in event.paths {
            let _ = sender.send(path);
        }
    })
    .map_err(|error| format!("Cannot start the file watcher: {error}"))?;
    let targets: Targets = Arc::default();
    let flush_targets = targets.clone();
    std::thread::Builder::new()
        .name("file-watch-events".into())
        .spawn(move || {
            let mut pending = HashSet::new();
            let mut deadline: Option<Instant> = None;
            loop {
                let wait = deadline
                    .map(|at| at.saturating_duration_since(Instant::now()))
                    .unwrap_or(Duration::from_secs(3600));
                match receiver.recv_timeout(wait) {
                    Ok(path) => {
                        if let (Some(directory), Some(name)) = (path.parent(), path.file_name()) {
                            pending.insert(key(directory, &name.to_string_lossy()));
                            deadline.get_or_insert_with(|| Instant::now() + FLUSH_INTERVAL);
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                    // The watcher (and with it the sender) was dropped.
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
                // Checked after every event too: a file written continuously never lets
                // `recv_timeout` time out, but it must still refresh.
                if deadline.is_some_and(|at| Instant::now() >= at) {
                    deadline = None;
                    flush(&mut pending, &flush_targets, &emit);
                }
            }
        })
        .map_err(|error| format!("Cannot start the file watcher worker: {error}"))?;
    Ok(Active {
        watcher,
        directories: HashSet::new(),
        targets,
    })
}

impl FileWatcher {
    /// Replaces the watched set. An empty set stops the OS watcher and its worker thread.
    /// Targets that cannot be resolved or watched are skipped; the rest keep working.
    pub fn set_targets(
        &self,
        requested: Vec<WatchTarget>,
        emit: impl Fn(FileChangeEvent) + Send + 'static,
    ) -> Result<(), String> {
        let mut active = self
            .active
            .lock()
            .map_err(|_| "The file watcher is unavailable.")?;
        let mut wanted: HashMap<TargetKey, Vec<WatchTarget>> = HashMap::new();
        let mut seen = HashSet::new();
        for target in requested {
            if seen.len() == MAX_WATCHED_FILES || !seen.insert(target.clone()) {
                continue;
            }
            if let Ok((directory, name)) = files::watch_location(&target.root, &target.path) {
                wanted
                    .entry(key(&directory, &name))
                    .or_default()
                    .push(target);
            }
        }
        if wanted.is_empty() {
            *active = None;
            return Ok(());
        }
        if active.is_none() {
            *active = Some(start(Box::new(emit))?);
        }
        let state = active.as_mut().expect("watcher was just started");
        let directories: HashSet<PathBuf> = wanted.keys().map(|(dir, _)| dir.clone()).collect();
        for stale in state.directories.difference(&directories) {
            let _ = state.watcher.unwatch(stale);
        }
        let mut watched = HashSet::new();
        for directory in directories {
            if state.directories.contains(&directory)
                || state
                    .watcher
                    .watch(&directory, RecursiveMode::NonRecursive)
                    .is_ok()
            {
                watched.insert(directory);
            }
        }
        wanted.retain(|(directory, _), _| watched.contains(directory));
        state.directories = watched;
        *state
            .targets
            .lock()
            .map_err(|_| "The file watcher is unavailable.")? = wanted;
        Ok(())
    }

    #[cfg(test)]
    fn watched_directories(&self) -> usize {
        self.active
            .lock()
            .unwrap()
            .as_ref()
            .map_or(0, |state| state.directories.len())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct Fixture(PathBuf);
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn fixture() -> (Fixture, String) {
        let path = std::env::temp_dir().join(format!("vela-watch-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(path.join("logs")).unwrap();
        let root = path.to_string_lossy().replace('\\', "/");
        (Fixture(path), root)
    }

    fn next(receiver: &mpsc::Receiver<FileChangeEvent>) -> FileChangeEvent {
        receiver
            .recv_timeout(Duration::from_secs(10))
            .expect("expected a file-changed event")
    }

    fn drain(receiver: &mpsc::Receiver<FileChangeEvent>) {
        while receiver.recv_timeout(Duration::from_millis(600)).is_ok() {}
    }

    #[test]
    fn reports_appends_deletes_and_recreation_of_watched_files_only() {
        let (fixture, root) = fixture();
        let log = fixture.0.join("logs/app.log");
        fs::write(&log, "first\n").unwrap();
        fs::write(fixture.0.join("logs/other.log"), "x").unwrap();
        let watcher = FileWatcher::default();
        let (sender, receiver) = mpsc::channel();
        let target = WatchTarget {
            root: root.clone(),
            path: "logs/app.log".into(),
        };
        watcher
            .set_targets(vec![target.clone()], move |event| {
                let _ = sender.send(event);
            })
            .unwrap();

        fs::write(fixture.0.join("logs/other.log"), "unwatched").unwrap();
        use std::io::Write;
        fs::OpenOptions::new()
            .append(true)
            .open(&log)
            .unwrap()
            .write_all(b"second\n")
            .unwrap();
        let event = next(&receiver);
        assert_eq!(
            event,
            FileChangeEvent {
                root: root.clone(),
                path: "logs/app.log".into(),
                exists: true
            }
        );
        drain(&receiver);

        fs::remove_file(&log).unwrap();
        assert!(!next(&receiver).exists);
        drain(&receiver);
        fs::write(&log, "recreated\n").unwrap();
        assert!(next(&receiver).exists);
        drain(&receiver);

        // Clearing the set releases the OS watch and stops all events.
        watcher.set_targets(Vec::new(), |_| {}).unwrap();
        assert_eq!(watcher.watched_directories(), 0);
        fs::write(&log, "after stop\n").unwrap();
        assert!(receiver.recv_timeout(Duration::from_millis(800)).is_err());
    }

    #[test]
    fn coalesces_bursts_and_skips_invalid_targets() {
        let (fixture, root) = fixture();
        let log = fixture.0.join("logs/burst.log");
        fs::write(&log, "").unwrap();
        let watcher = FileWatcher::default();
        let (sender, receiver) = mpsc::channel();
        watcher
            .set_targets(
                vec![
                    WatchTarget {
                        root: root.clone(),
                        path: "logs/burst.log".into(),
                    },
                    WatchTarget {
                        root: root.clone(),
                        path: "../escape.txt".into(),
                    },
                ],
                move |event| {
                    let _ = sender.send(event);
                },
            )
            .unwrap();
        assert_eq!(watcher.watched_directories(), 1);
        for line in 0..50 {
            use std::io::Write;
            fs::OpenOptions::new()
                .append(true)
                .open(&log)
                .unwrap()
                .write_all(format!("line {line}\n").as_bytes())
                .unwrap();
        }
        next(&receiver);
        let mut count = 1;
        while receiver.recv_timeout(Duration::from_millis(600)).is_ok() {
            count += 1;
        }
        assert!(count < 10, "burst produced {count} events");
    }
}
