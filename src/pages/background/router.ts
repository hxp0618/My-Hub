import { ALARM_NAME_PREFIX, parseAlarmName, ScheduledTask } from '../../types/scheduledTask';
import { BarkKeyConfig } from '../../types/bark';
import { createLogger } from '../../utils/logger';
import {
  cancelTaskAlarm,
  executeScheduledTask,
  registerTaskAlarm,
  saveKeysToStorage,
  saveTasksToStorage,
} from './scheduledTasks';
import { checkSubscriptionExpiry, SUBSCRIPTION_CHECK_ALARM } from './subscriptionNotifier';

const logger = createLogger('[Background:Router]');

type SendResponse = (response?: unknown) => void;

type BackgroundMessage = {
  type?: unknown;
  taskId?: unknown;
  nextExecutionTime?: unknown;
  tasks?: unknown;
  keys?: unknown;
};

/**
 * 统一的后台消息路由。
 * 返回值遵循 chrome.runtime.onMessage 约定：
 * true 表示异步响应（保持消息通道开放），false 表示已同步处理或不由后台处理。
 * 所有已知消息类型都保证调用 sendResponse，避免发送方 Promise 悬挂。
 */
export function routeBackgroundMessage(rawMessage: unknown, sendResponse: SendResponse): boolean {
  if (typeof rawMessage !== 'object' || rawMessage === null) {
    return false;
  }
  const message = rawMessage as BackgroundMessage;
  if (typeof message.type !== 'string') {
    return false;
  }

  logger.debug('Background received message:', message.type);

  switch (message.type) {
    case 'REGISTER_TASK_ALARM': {
      if (typeof message.taskId === 'string' && typeof message.nextExecutionTime === 'number') {
        registerTaskAlarm(message.taskId, message.nextExecutionTime);
        sendResponse({ success: true });
      } else {
        sendResponse({ success: false });
      }
      return false;
    }

    case 'CANCEL_TASK_ALARM': {
      if (typeof message.taskId === 'string') {
        cancelTaskAlarm(message.taskId);
        sendResponse({ success: true });
      } else {
        sendResponse({ success: false });
      }
      return false;
    }

    case 'SYNC_TASKS_TO_STORAGE': {
      if (!Array.isArray(message.tasks)) {
        sendResponse({ success: false });
        return false;
      }
      saveTasksToStorage(message.tasks as ScheduledTask[]).then(() => {
        sendResponse({ success: true });
      }).catch(() => {
        sendResponse({ success: false });
      });
      return true;
    }

    case 'SYNC_KEYS_TO_STORAGE': {
      if (!Array.isArray(message.keys)) {
        sendResponse({ success: false });
        return false;
      }
      saveKeysToStorage(message.keys as BarkKeyConfig[]).then(() => {
        sendResponse({ success: true });
      }).catch(() => {
        sendResponse({ success: false });
      });
      return true;
    }

    case 'CHECK_SUBSCRIPTION_EXPIRY': {
      checkSubscriptionExpiry().then(() => {
        sendResponse({ success: true });
      }).catch(() => {
        sendResponse({ success: false });
      });
      return true;
    }

    default:
      return false;
  }
}

/**
 * 统一的后台 Alarm 路由。
 */
export async function routeBackgroundAlarm(alarm: chrome.alarms.Alarm): Promise<void> {
  if (alarm.name.startsWith(ALARM_NAME_PREFIX)) {
    logger.debug('Scheduled task alarm triggered at', new Date().toISOString());
    const taskId = parseAlarmName(alarm.name);
    if (taskId) {
      await executeScheduledTask(taskId);

      const allAlarms = await chrome.alarms.getAll();
      logger.debug('Current alarm count after execution:', allAlarms.length);
    }
    return;
  }

  if (alarm.name === SUBSCRIPTION_CHECK_ALARM) {
    logger.debug('Subscription check alarm triggered');
    await checkSubscriptionExpiry();
  }
}
