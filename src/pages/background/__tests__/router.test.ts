import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routeBackgroundAlarm, routeBackgroundMessage } from '../router';
import {
  cancelTaskAlarm,
  executeScheduledTask,
  registerTaskAlarm,
  saveKeysToStorage,
  saveTasksToStorage,
} from '../scheduledTasks';
import { checkSubscriptionExpiry } from '../subscriptionNotifier';
import { installChromeMock } from './testChrome';

vi.mock('../scheduledTasks', () => ({
  cancelTaskAlarm: vi.fn(),
  executeScheduledTask: vi.fn(async () => undefined),
  registerTaskAlarm: vi.fn(),
  saveKeysToStorage: vi.fn(async () => undefined),
  saveTasksToStorage: vi.fn(async () => undefined),
}));

vi.mock('../subscriptionNotifier', () => ({
  SUBSCRIPTION_CHECK_ALARM: 'subscription_expiry_check',
  checkSubscriptionExpiry: vi.fn(async () => undefined),
}));

const flushAsync = () => new Promise(resolve => setTimeout(resolve, 0));

describe('routeBackgroundMessage', () => {
  beforeEach(() => {
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('registers a task alarm synchronously and responds', () => {
    const sendResponse = vi.fn();
    const keepOpen = routeBackgroundMessage(
      { type: 'REGISTER_TASK_ALARM', taskId: 'task_1', nextExecutionTime: 123456 },
      sendResponse
    );

    expect(keepOpen).toBe(false);
    expect(registerTaskAlarm).toHaveBeenCalledWith('task_1', 123456);
    expect(sendResponse).toHaveBeenCalledWith({ success: true });
  });

  it('rejects malformed alarm registrations without crashing', () => {
    const sendResponse = vi.fn();
    const keepOpen = routeBackgroundMessage(
      { type: 'REGISTER_TASK_ALARM', taskId: 42 },
      sendResponse
    );

    expect(keepOpen).toBe(false);
    expect(registerTaskAlarm).not.toHaveBeenCalled();
    expect(sendResponse).toHaveBeenCalledWith({ success: false });
  });

  it('cancels task alarms and responds', () => {
    const sendResponse = vi.fn();
    routeBackgroundMessage({ type: 'CANCEL_TASK_ALARM', taskId: 'task_9' }, sendResponse);

    expect(cancelTaskAlarm).toHaveBeenCalledWith('task_9');
    expect(sendResponse).toHaveBeenCalledWith({ success: true });
  });

  it('keeps the channel open for async task sync and responds when done', async () => {
    const sendResponse = vi.fn();
    const keepOpen = routeBackgroundMessage(
      { type: 'SYNC_TASKS_TO_STORAGE', tasks: [] },
      sendResponse
    );

    expect(keepOpen).toBe(true);
    await flushAsync();
    expect(saveTasksToStorage).toHaveBeenCalledWith([]);
    expect(sendResponse).toHaveBeenCalledWith({ success: true });
  });

  it('responds immediately when task sync payload is invalid', () => {
    const sendResponse = vi.fn();
    const keepOpen = routeBackgroundMessage(
      { type: 'SYNC_TASKS_TO_STORAGE' },
      sendResponse
    );

    expect(keepOpen).toBe(false);
    expect(saveTasksToStorage).not.toHaveBeenCalled();
    expect(sendResponse).toHaveBeenCalledWith({ success: false });
  });

  it('syncs bark keys asynchronously', async () => {
    const sendResponse = vi.fn();
    const keys = [{ id: 'k1', deviceKey: 'd', server: 's', label: 'L' }];
    const keepOpen = routeBackgroundMessage(
      { type: 'SYNC_KEYS_TO_STORAGE', keys },
      sendResponse
    );

    expect(keepOpen).toBe(true);
    await flushAsync();
    expect(saveKeysToStorage).toHaveBeenCalledWith(keys);
    expect(sendResponse).toHaveBeenCalledWith({ success: true });
  });

  it('triggers a subscription expiry check on demand', async () => {
    const sendResponse = vi.fn();
    const keepOpen = routeBackgroundMessage({ type: 'CHECK_SUBSCRIPTION_EXPIRY' }, sendResponse);

    expect(keepOpen).toBe(true);
    await flushAsync();
    expect(checkSubscriptionExpiry).toHaveBeenCalledTimes(1);
    expect(sendResponse).toHaveBeenCalledWith({ success: true });
  });

  it('ignores unknown messages without holding the channel open', () => {
    const sendResponse = vi.fn();

    expect(routeBackgroundMessage({ type: 'SOMETHING_ELSE' }, sendResponse)).toBe(false);
    expect(routeBackgroundMessage('not-an-object', sendResponse)).toBe(false);
    expect(routeBackgroundMessage(null, sendResponse)).toBe(false);
    expect(sendResponse).not.toHaveBeenCalled();
  });
});

describe('routeBackgroundAlarm', () => {
  beforeEach(() => {
    installChromeMock();
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const alarmOf = (name: string): chrome.alarms.Alarm =>
    ({ name, scheduledTime: Date.now() } as chrome.alarms.Alarm);

  it('dispatches bark task alarms to the scheduled task executor', async () => {
    await routeBackgroundAlarm(alarmOf('bark_scheduled_task_42'));

    expect(executeScheduledTask).toHaveBeenCalledWith('task_42');
    expect(checkSubscriptionExpiry).not.toHaveBeenCalled();
  });

  it('dispatches subscription check alarms', async () => {
    await routeBackgroundAlarm(alarmOf('subscription_expiry_check'));

    expect(checkSubscriptionExpiry).toHaveBeenCalledTimes(1);
    expect(executeScheduledTask).not.toHaveBeenCalled();
  });

  it('ignores unrelated alarms', async () => {
    await routeBackgroundAlarm(alarmOf('some_other_alarm'));

    expect(executeScheduledTask).not.toHaveBeenCalled();
    expect(checkSubscriptionExpiry).not.toHaveBeenCalled();
  });
});
