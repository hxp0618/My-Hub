import {
  generateExecutionId,
  getAlarmName,
  setScheduledTaskExecutionError,
  type ScheduledTask,
  type ScheduledTaskExecutionErrorKey,
  type TaskExecutionRecord,
} from '../../types/scheduledTask';
import { BarkKeyConfig } from '../../types/bark';
import { getNextExecutionTime } from '../../utils/simpleCronParser';
import { createLogger } from '../../utils/logger';

const logger = createLogger('[Background:ScheduledTasks]');

// 存储键常量（与前台 ScheduledTaskStorage / BarkKeyManager 的同步消息配对）
const STORAGE_KEY = 'bark_scheduled_tasks';
const BARK_KEYS_STORAGE_KEY = 'bark_keys';
const EXECUTION_HISTORY_KEY = 'bark_task_execution_history';
const MAX_EXECUTION_HISTORY = 50;

/**
 * 从 chrome.storage.local 加载任务
 */
export async function loadTasksFromStorage(): Promise<ScheduledTask[]> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    const tasks = result[STORAGE_KEY];
    if (Array.isArray(tasks)) {
      return tasks;
    }
  } catch (e) {
    logger.error('Failed to load scheduled tasks', e);
  }
  return [];
}

/**
 * 保存任务到存储
 */
export async function saveTasksToStorage(tasks: ScheduledTask[]): Promise<void> {
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: tasks });
  } catch (e) {
    logger.error('Failed to save scheduled tasks', e);
  }
}

/**
 * 从存储加载 Bark 密钥
 */
export async function loadKeysFromStorage(): Promise<BarkKeyConfig[]> {
  try {
    const result = await chrome.storage.local.get(BARK_KEYS_STORAGE_KEY);
    const keys = result[BARK_KEYS_STORAGE_KEY];
    if (Array.isArray(keys)) {
      return keys;
    }
  } catch (e) {
    logger.error('Failed to load Bark keys', e);
  }
  return [];
}

/**
 * 保存 Bark 密钥到存储
 */
export async function saveKeysToStorage(keys: BarkKeyConfig[]): Promise<void> {
  await chrome.storage.local.set({ [BARK_KEYS_STORAGE_KEY]: keys });
}

/**
 * 保存执行历史记录
 */
async function saveExecutionRecord(record: TaskExecutionRecord): Promise<void> {
  try {
    const result = await chrome.storage.local.get(EXECUTION_HISTORY_KEY);
    let history: TaskExecutionRecord[] = result[EXECUTION_HISTORY_KEY] || [];

    history.unshift(record);

    if (history.length > MAX_EXECUTION_HISTORY) {
      history = history.slice(0, MAX_EXECUTION_HISTORY);
    }

    await chrome.storage.local.set({ [EXECUTION_HISTORY_KEY]: history });
    logger.debug('Execution record saved');
  } catch (e) {
    logger.error('Failed to save execution record', e);
  }
}

/**
 * 发送 Bark 通知
 */
async function sendBarkNotification(
  key: BarkKeyConfig,
  task: ScheduledTask
): Promise<{ success: boolean; errorMessageKey?: ScheduledTaskExecutionErrorKey }> {
  try {
    let url = `${key.server}/${key.deviceKey}/${encodeURIComponent(task.title)}/${encodeURIComponent(task.body)}`;

    const params = new URLSearchParams();
    if (task.options?.sound === '') {
      params.append('sound', '');
    }
    if (task.options?.icon) {
      params.append('icon', task.options.icon);
    }
    if (task.options?.group) {
      params.append('group', task.options.group);
    }

    const queryString = params.toString();
    if (queryString) {
      url += `?${queryString}`;
    }

    // 避免在日志中输出完整 Bark URL，里面包含设备密钥和通知内容。
    logger.debug('Sending Bark notification');
    const response = await fetch(url);
    const data = await response.json();

    return {
      success: data.code === 200,
      errorMessageKey: data.code !== 200 ? 'sendFailed' : undefined,
    };
  } catch {
    return {
      success: false,
      errorMessageKey: 'networkError',
    };
  }
}

/**
 * 注册任务 Alarm
 */
export function registerTaskAlarm(taskId: string, nextExecutionTime: number): void {
  const alarmName = getAlarmName(taskId);
  const minDelay = 60 * 1000;
  const now = Date.now();
  const delay = Math.max(nextExecutionTime - now, minDelay);

  logger.debug(`Registering scheduled task alarm for ${new Date(now + delay).toISOString()}`);

  chrome.alarms.create(alarmName, {
    when: now + delay,
  });

  // 确认 alarm 已创建
  chrome.alarms.get(alarmName, (alarm) => {
    if (alarm) {
      logger.debug(`Scheduled task alarm confirmed created for ${new Date(alarm.scheduledTime).toISOString()}`);
    } else {
      logger.error('Failed to create alarm');
    }
  });
}

/**
 * 取消任务 Alarm
 */
export function cancelTaskAlarm(taskId: string): void {
  const alarmName = getAlarmName(taskId);
  logger.debug('Canceling scheduled task alarm');
  chrome.alarms.clear(alarmName);
}

/**
 * 执行定时任务
 */
export async function executeScheduledTask(taskId: string): Promise<void> {
  logger.debug('Executing scheduled task');

  try {
    const tasks = await loadTasksFromStorage();
    const task = tasks.find(t => t.id === taskId);

    if (!task) {
      logger.error('Scheduled task was not found');
      return;
    }

    const keys = await loadKeysFromStorage();
    const targetKeys = keys.filter(key => task.targetKeyIds.includes(key.id));

    if (targetKeys.length === 0) {
      logger.error('No valid target keys found for scheduled task');
      const executionRecord: TaskExecutionRecord = {
        id: generateExecutionId(),
        taskId,
        executedAt: Date.now(),
        status: 'failed',
        targetKeyIds: task.targetKeyIds,
        successCount: 0,
        failedCount: 0,
      };
      setScheduledTaskExecutionError(executionRecord, 'noValidTargetKeys');
      await saveExecutionRecord(executionRecord);

      const updatedTasks = tasks.map(t =>
        t.id === taskId ? { ...t, status: 'failed' as const, updatedAt: Date.now() } : t
      );
      await saveTasksToStorage(updatedTasks);
      return;
    }

    // 发送通知到所有目标设备
    const results = await Promise.allSettled(
      targetKeys.map(key => sendBarkNotification(key, task))
    );

    let successCount = 0;
    let failedCount = 0;

    for (const result of results) {
      if (result.status === 'fulfilled' && result.value.success) {
        successCount++;
      } else {
        failedCount++;
      }
    }

    logger.debug(`Scheduled task executed: success=${successCount}, failed=${failedCount}`);

    const executionRecord: TaskExecutionRecord = {
      id: generateExecutionId(),
      taskId,
      executedAt: Date.now(),
      status: successCount > 0 ? 'success' : 'failed',
      targetKeyIds: task.targetKeyIds,
      successCount,
      failedCount,
    };

    // 只保存稳定错误码，避免 Bark 服务端 message 或运行时异常进入历史记录。
    let errorMessageKey: ScheduledTaskExecutionErrorKey | undefined;
    for (const result of results) {
      if (result.status === 'rejected') {
        errorMessageKey = 'sendFailed';
      } else if (!result.value.success) {
        errorMessageKey = result.value.errorMessageKey ?? 'sendFailed';
      }
    }
    if (errorMessageKey) {
      setScheduledTaskExecutionError(executionRecord, errorMessageKey);
    }

    await saveExecutionRecord(executionRecord);

    // 更新任务状态
    const updatedTasks = tasks.map(t => {
      if (t.id !== taskId) return t;

      if (t.type === 'one-time') {
        return {
          ...t,
          status: successCount > 0 ? 'completed' as const : 'failed' as const,
          nextExecutionTime: undefined,
          lastExecutedAt: Date.now(),
          updatedAt: Date.now(),
        };
      }

      // 周期性任务：计算下次执行时间
      let nextExecutionTime: number | undefined = undefined;
      if (t.cronExpression) {
        const nextTime = getNextExecutionTime(t.cronExpression);
        if (nextTime) {
          nextExecutionTime = nextTime;
          // 注册下次执行的 Alarm
          registerTaskAlarm(t.id, nextTime);
          logger.debug(`Scheduled next execution for recurring task at ${new Date(nextTime).toISOString()}`);
        }
      }
      return {
        ...t,
        nextExecutionTime,
        lastExecutedAt: Date.now(),
        updatedAt: Date.now(),
      };
    });

    await saveTasksToStorage(updatedTasks);

  } catch (error) {
    logger.error('Failed to execute scheduled task', error);
  }
}

/**
 * 恢复所有定时任务（SW 启动 / 安装 / 重载时调用）
 */
export async function restoreScheduledTasks(): Promise<void> {
  logger.debug('Restoring scheduled tasks...');
  try {
    const tasks = await loadTasksFromStorage();
    const now = Date.now();
    let tasksUpdated = false;
    const updatedTasks: ScheduledTask[] = [];

    for (const task of tasks) {
      if (task.status !== 'active') {
        updatedTasks.push(task);
        continue;
      }

      let taskToSave = { ...task };

      // 检查是否需要更新下次执行时间
      if (!task.nextExecutionTime || task.nextExecutionTime < now) {
        if (task.type === 'one-time') {
          // 一次性任务已过期，标记为完成
          logger.debug('One-time task expired, marking as completed');
          taskToSave = { ...taskToSave, status: 'completed' as const, updatedAt: now };
          tasksUpdated = true;
          updatedTasks.push(taskToSave);
          continue;
        } else if (task.type === 'recurring' && task.cronExpression) {
          // 周期性任务需要重新计算下次执行时间
          const nextTime = getNextExecutionTime(task.cronExpression);
          if (nextTime) {
            taskToSave = { ...taskToSave, nextExecutionTime: nextTime, updatedAt: now };
            tasksUpdated = true;
            logger.debug(`Recurring task next execution recalculated: ${new Date(nextTime).toISOString()}`);
          } else {
            logger.warn('Cannot calculate next execution time for scheduled task');
            updatedTasks.push(taskToSave);
            continue;
          }
        }
      }

      if (taskToSave.nextExecutionTime) {
        registerTaskAlarm(taskToSave.id, taskToSave.nextExecutionTime);
      }

      updatedTasks.push(taskToSave);
    }

    if (tasksUpdated) {
      await saveTasksToStorage(updatedTasks);
    }

    logger.debug('Scheduled tasks restored');
  } catch (error) {
    logger.error('Failed to restore scheduled tasks', error);
  }
}
