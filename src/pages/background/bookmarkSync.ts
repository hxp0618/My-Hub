import {
  addBookmarkTag,
  deleteBookmarkTag,
  deleteMultipleBookmarkTags,
  getBookmarkTag,
} from '../../db/indexedDB';
import { createLogger } from '../../utils/logger';

const logger = createLogger('[Background:BookmarkSync]');

// 结构化子集类型：兼容不同版本 @types/chrome 的监听器参数命名
export type BookmarkRemoveInfo = { node: chrome.bookmarks.BookmarkTreeNode };
export type BookmarkChangeInfo = { title?: string; url?: string };

// 内存映射表：id -> url（service worker 重启后由 initializeBookmarkIdMapping 重建）
const bookmarkIdToUrlMap = new Map<string, string>();

// 递归构建 id -> url 映射表
const buildIdUrlMapping = (node: chrome.bookmarks.BookmarkTreeNode): void => {
  if (node.url) {
    bookmarkIdToUrlMap.set(node.id, node.url);
  }

  if (node.children) {
    for (const child of node.children) {
      buildIdUrlMapping(child);
    }
  }
};

export const initializeBookmarkIdMapping = async (): Promise<void> => {
  try {
    const bookmarkTree = await chrome.bookmarks.getTree();
    logger.debug('Building id->url mapping from bookmark tree');

    bookmarkTree.forEach(rootNode => {
      buildIdUrlMapping(rootNode);
    });

    logger.debug(`Initialized mapping with ${bookmarkIdToUrlMap.size} bookmarks`);
  } catch (error) {
    logger.error('Error initializing id->url mapping', error);
  }
};

// 递归获取文件夹中所有书签的URL
const getAllBookmarkUrls = (node: chrome.bookmarks.BookmarkTreeNode): string[] => {
  const urls: string[] = [];

  if (node.url) {
    urls.push(node.url);
  }

  if (node.children) {
    for (const child of node.children) {
      urls.push(...getAllBookmarkUrls(child));
    }
  }

  return urls;
};

export const handleBookmarkCreated = (id: string, bookmark: chrome.bookmarks.BookmarkTreeNode): void => {
  if (!bookmark.url) return;
  logger.debug('bookmark created, updating mapping');
  bookmarkIdToUrlMap.set(id, bookmark.url);
};

export const handleBookmarkRemoved = (id: string, removeInfo: BookmarkRemoveInfo): void => {
  logger.debug('bookmark removed, deleting from indexedDB');

  // url 为空表示文件夹：级联删除其中所有书签的标签数据
  if (!removeInfo.node.url) {
    logger.debug('folder removed, processing all contained bookmarks');
    const bookmarkUrls = getAllBookmarkUrls(removeInfo.node);

    if (bookmarkUrls.length > 0) {
      deleteMultipleBookmarkTags(bookmarkUrls).catch(error => {
        logger.error('Error deleting multiple bookmark tags', error);
      });
    }

    const removeFromMapping = (node: chrome.bookmarks.BookmarkTreeNode): void => {
      if (node.url) {
        bookmarkIdToUrlMap.delete(node.id);
      }
      if (node.children) {
        node.children.forEach(removeFromMapping);
      }
    };
    removeFromMapping(removeInfo.node);
    return;
  }

  // 单个书签删除 - 使用URL作为主键
  deleteBookmarkTag(removeInfo.node.url).catch(error => {
    logger.error('Error deleting bookmark tag', error);
  });
  bookmarkIdToUrlMap.delete(id);
};

export const handleBookmarkChanged = async (id: string, changeInfo: BookmarkChangeInfo): Promise<void> => {
  logger.debug('bookmark changed');

  if (!changeInfo.url) return;
  logger.debug('URL changed, migrating tag data');

  try {
    const oldUrl = bookmarkIdToUrlMap.get(id);
    if (!oldUrl || oldUrl === changeInfo.url) {
      // 映射缺失（如 SW 冷启动窗口内的变更）时也要记住最新 URL，后续变更才能迁移标签
      bookmarkIdToUrlMap.set(id, changeInfo.url);
      return;
    }

    const oldTagData = await getBookmarkTag(oldUrl);

    if (oldTagData) {
      await deleteBookmarkTag(oldUrl);
      await addBookmarkTag({
        url: changeInfo.url,
        tags: oldTagData.tags,
      });
      logger.debug('Migrated tag data after bookmark URL changed');
    }

    bookmarkIdToUrlMap.set(id, changeInfo.url);
  } catch (error) {
    logger.error('Error migrating tag data on URL change', error);
  }
};
