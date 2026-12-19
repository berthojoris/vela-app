import { beforeEach, expect, it } from 'vitest';
import { blockOnActiveGitWrite } from './gitWriteGuard';
import { useDiffStore } from '../stores/useDiffStore';
import { usePushToRepoStore } from '../stores/usePushToRepoStore';
import { useNoticeStore } from '../stores/useNoticeStore';
import { pushEntry } from '../test/helpers';

beforeEach(() => {
  useDiffStore.setState({ isCommitting: false });
  usePushToRepoStore.setState({ entries: {} });
  useNoticeStore.setState({ notices: [] });
});

it('allows close when no git write is running', () => {
  expect(blockOnActiveGitWrite()).toBe(false);
  expect(useNoticeStore.getState().notices).toHaveLength(0);
});

it('blocks close and warns during commit', () => {
  useDiffStore.setState({ isCommitting: true });
  expect(blockOnActiveGitWrite()).toBe(true);
  expect(useNoticeStore.getState().notices[0]).toMatchObject({
    kind: 'warning',
    message: expect.stringContaining('commit'),
  });
});

it('blocks close and warns during push', () => {
  usePushToRepoStore.setState({ entries: { 'c:/repo': pushEntry({ status: 'running' }) } });
  expect(blockOnActiveGitWrite()).toBe(true);
  expect(useNoticeStore.getState().notices[0]).toMatchObject({
    kind: 'warning',
    message: expect.stringContaining('push'),
  });
});

it('allows close again once push finishes', () => {
  usePushToRepoStore.setState({ entries: { 'c:/repo': pushEntry({ status: 'success' }) } });
  expect(blockOnActiveGitWrite()).toBe(false);
});
