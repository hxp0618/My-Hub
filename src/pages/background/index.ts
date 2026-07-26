import { createLogger } from '../../utils/logger';
import {
  handleBookmarkChanged,
  handleBookmarkCreated,
  handleBookmarkRemoved,
  initializeBookmarkIdMapping,
} from './bookmarkSync';
import { restoreScheduledTasks } from './scheduledTasks';
import { checkSubscriptionExpiry, registerSubscriptionCheckAlarm } from './subscriptionNotifier';
import { routeBackgroundAlarm, routeBackgroundMessage } from './router';

const logger = createLogger('[Background]');

// MV3 要求所有事件监听器在 service worker 首轮同步执行时注册。
// 每类事件只注册一个监听器，分发逻辑集中在 router 中。

// 书签同步：维护 id->url 映射并级联维护 IndexedDB 标签数据
chrome.bookmarks.onCreated.addListener(handleBookmarkCreated);
chrome.bookmarks.onRemoved.addListener(handleBookmarkRemoved);
chrome.bookmarks.onChanged.addListener((id, changeInfo) => {
  void handleBookmarkChanged(id, changeInfo);
});

// 消息路由：定时任务注册/取消、数据同步、订阅手动检查
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  return routeBackgroundMessage(message, sendResponse);
});

// Alarm 路由：Bark 定时任务 + 订阅到期检查
chrome.alarms.onAlarm.addListener((alarm) => {
  void routeBackgroundAlarm(alarm);
});

// 扩展启动时恢复任务
chrome.runtime.onStartup.addListener(() => {
  logger.debug('Extension started, restoring scheduled tasks');
  void restoreScheduledTasks();
});

// 安装/更新时恢复任务
chrome.runtime.onInstalled.addListener((details) => {
  logger.debug('Extension installed/updated:', details.reason);
  void restoreScheduledTasks();
});

// service worker 每次加载（含开发模式重载）都立即初始化
logger.debug('Background script loaded, initializing');
void initializeBookmarkIdMapping();
void restoreScheduledTasks();
registerSubscriptionCheckAlarm();

// 启动时立即检查一次订阅到期（延迟 5 秒，等待其他初始化完成）
setTimeout(() => {
  logger.debug('Initial subscription expiry check');
  void checkSubscriptionExpiry();
}, 5000);
