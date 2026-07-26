import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  handleBookmarkChanged,
  handleBookmarkCreated,
  handleBookmarkRemoved,
} from '../bookmarkSync';
import {
  addBookmarkTag,
  deleteBookmarkTag,
  deleteMultipleBookmarkTags,
  getBookmarkTag,
} from '../../../db/indexedDB';

vi.mock('../../../db/indexedDB', () => ({
  addBookmarkTag: vi.fn(async () => undefined),
  deleteBookmarkTag: vi.fn(async () => undefined),
  deleteMultipleBookmarkTags: vi.fn(async () => undefined),
  getBookmarkTag: vi.fn(async () => null),
}));

const node = (partial: Partial<chrome.bookmarks.BookmarkTreeNode>): chrome.bookmarks.BookmarkTreeNode =>
  ({ id: 'x', title: '', ...partial } as chrome.bookmarks.BookmarkTreeNode);

const flushAsync = () => new Promise(resolve => setTimeout(resolve, 0));

describe('bookmarkSync', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('cascades tag deletion for every bookmark inside a removed folder', async () => {
    const folder = node({
      id: 'folder-1',
      children: [
        node({ id: 'b-1', url: 'https://a.example.com/' }),
        node({
          id: 'sub-folder',
          children: [node({ id: 'b-2', url: 'https://b.example.com/' })],
        }),
      ],
    });

    handleBookmarkRemoved('folder-1', { node: folder });
    await flushAsync();

    expect(deleteMultipleBookmarkTags).toHaveBeenCalledWith([
      'https://a.example.com/',
      'https://b.example.com/',
    ]);
    expect(deleteBookmarkTag).not.toHaveBeenCalled();
  });

  it('deletes the tag record of a single removed bookmark by URL', async () => {
    handleBookmarkRemoved('b-9', { node: node({ id: 'b-9', url: 'https://single.example.com/' }) });
    await flushAsync();

    expect(deleteBookmarkTag).toHaveBeenCalledWith('https://single.example.com/');
    expect(deleteMultipleBookmarkTags).not.toHaveBeenCalled();
  });

  it('migrates tag data when a tracked bookmark URL changes', async () => {
    handleBookmarkCreated('bm-1', node({ id: 'bm-1', url: 'https://old.example.com/' }));
    vi.mocked(getBookmarkTag).mockResolvedValueOnce({
      url: 'https://old.example.com/',
      tags: ['dev', 'docs'],
    });

    await handleBookmarkChanged('bm-1', { url: 'https://new.example.com/' });

    expect(deleteBookmarkTag).toHaveBeenCalledWith('https://old.example.com/');
    expect(addBookmarkTag).toHaveBeenCalledWith({
      url: 'https://new.example.com/',
      tags: ['dev', 'docs'],
    });
  });

  it('starts tracking unknown bookmarks on URL change so later changes can migrate', async () => {
    // 首次变更时映射表没有旧 URL：不迁移，但要记住当前 URL
    await handleBookmarkChanged('bm-unknown', { url: 'https://first.example.com/' });
    expect(deleteBookmarkTag).not.toHaveBeenCalled();
    expect(addBookmarkTag).not.toHaveBeenCalled();

    // 第二次变更就可以正常迁移了
    vi.mocked(getBookmarkTag).mockResolvedValueOnce({
      url: 'https://first.example.com/',
      tags: ['pending'],
    });
    await handleBookmarkChanged('bm-unknown', { url: 'https://second.example.com/' });

    expect(deleteBookmarkTag).toHaveBeenCalledWith('https://first.example.com/');
    expect(addBookmarkTag).toHaveBeenCalledWith({
      url: 'https://second.example.com/',
      tags: ['pending'],
    });
  });

  it('ignores title-only changes', async () => {
    await handleBookmarkChanged('bm-1', { title: 'renamed' });

    expect(getBookmarkTag).not.toHaveBeenCalled();
    expect(deleteBookmarkTag).not.toHaveBeenCalled();
  });
});
