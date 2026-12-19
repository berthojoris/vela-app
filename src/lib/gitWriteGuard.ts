import { useDiffStore } from '../stores/useDiffStore';
import { usePushToRepoStore } from '../stores/usePushToRepoStore';
import { useNoticeStore } from '../stores/useNoticeStore';

const COMMIT_MESSAGE = 'Sedang melakukan commit. Tunggu selesai sebelum menutup tab atau Vela.';
const PUSH_MESSAGE = 'Sedang melakukan commit dan push. Tunggu selesai sebelum menutup tab atau Vela.';

/** Blocks a close action and warns while a commit or push is running. */
export function blockOnActiveGitWrite(): boolean {
  const committing = useDiffStore.getState().isCommitting;
  const pushing = Object.values(usePushToRepoStore.getState().entries).some((entry) => entry.status === 'running');
  if (!committing && !pushing) return false;
  useNoticeStore.getState().warn(pushing ? PUSH_MESSAGE : COMMIT_MESSAGE);
  return true;
}
