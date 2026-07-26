import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScheduledTask, TaskExecutionRecord } from '../../../types/scheduledTask';
import { getNextExecutionTime } from '../../../utils/simpleCronParser';
import { executeScheduledTask, restoreScheduledTasks } from '../scheduledTasks';
import { installChromeMock, type ChromeMockHandles } from './testChrome';

vi.mock('../../../utils/simpleCronParser', () => ({
  getNextExecutionTime: vi.fn(),
}));

const TASKS_KEY = 'bark_scheduled_tasks';
const KEYS_KEY = 'bark_keys';
const HISTORY_KEY = 'bark_task_execution_history';

const baseTask = (partial: Partial<ScheduledTask>): ScheduledTask => ({
  id: 'task_1',
  type: 'one-time',
  status: 'active',
  title: 'Ping',
  body: 'Body',
  targetKeyIds: ['k1'],
  createdAt: 1,
  updatedAt: 1,
  ...partial,
});

describe('scheduledTasks', () => {
  let handles: ChromeMockHandles;

  beforeEach(() => {
    handles = installChromeMock();
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('restoreScheduledTasks', () => {
    it('marks expired one-time tasks as completed without registering alarms', async () => {
      handles.storageData[TASKS_KEY] = [
        baseTask({ id: 'task_expired', nextExecutionTime: Date.now() - 60_000 }),
      ];

      await restoreScheduledTasks();

      const saved = handles.storageData[TASKS_KEY] as ScheduledTask[];
      expect(saved[0].status).toBe('completed');
      expect(handles.alarms.size).toBe(0);
    });

    it('recalculates recurring tasks and registers their alarms', async () => {
      const nextTime = Date.now() + 10 * 60_000;
      vi.mocked(getNextExecutionTime).mockReturnValue(nextTime);
      handles.storageData[TASKS_KEY] = [
        baseTask({
          id: 'task_recurring',
          type: 'recurring',
          cronExpression: '*/5 * * * *',
          nextExecutionTime: Date.now() - 1_000,
        }),
      ];

      await restoreScheduledTasks();

      const saved = handles.storageData[TASKS_KEY] as ScheduledTask[];
      expect(saved[0].nextExecutionTime).toBe(nextTime);
      expect(handles.alarms.has('bark_scheduled_task_recurring')).toBe(true);
    });

    it('re-registers alarms for future tasks without rewriting storage', async () => {
      const future = Date.now() + 60 * 60_000;
      const tasks = [baseTask({ id: 'task_future', nextExecutionTime: future })];
      handles.storageData[TASKS_KEY] = tasks;

      await restoreScheduledTasks();

      expect(handles.alarms.has('bark_scheduled_task_future')).toBe(true);
      // 未发生状态变化时不应重写存储
      expect(handles.storageData[TASKS_KEY]).toBe(tasks);
    });
  });

  describe('executeScheduledTask', () => {
    it('sends bark notifications and completes a one-time task', async () => {
      handles.storageData[TASKS_KEY] = [baseTask({ id: 'task_send' })];
      handles.storageData[KEYS_KEY] = [
        { id: 'k1', deviceKey: 'device', server: 'https://bark.example.com', label: 'Phone' },
      ];
      const fetchMock = vi.fn().mockResolvedValue({ json: async () => ({ code: 200 }) });
      vi.stubGlobal('fetch', fetchMock);

      await executeScheduledTask('task_send');

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const requestedUrl = fetchMock.mock.calls[0][0] as string;
      expect(requestedUrl.startsWith('https://bark.example.com/device/')).toBe(true);

      const saved = handles.storageData[TASKS_KEY] as ScheduledTask[];
      expect(saved[0].status).toBe('completed');

      const history = handles.storageData[HISTORY_KEY] as TaskExecutionRecord[];
      expect(history).toHaveLength(1);
      expect(history[0].status).toBe('success');
      expect(history[0].successCount).toBe(1);
    });

    it('records a stable failure when no valid target keys exist', async () => {
      handles.storageData[TASKS_KEY] = [baseTask({ id: 'task_orphan', targetKeyIds: ['missing'] })];
      handles.storageData[KEYS_KEY] = [];

      await executeScheduledTask('task_orphan');

      const saved = handles.storageData[TASKS_KEY] as ScheduledTask[];
      expect(saved[0].status).toBe('failed');

      const history = handles.storageData[HISTORY_KEY] as TaskExecutionRecord[];
      expect(history).toHaveLength(1);
      expect(history[0].status).toBe('failed');
      expect(history[0].errorMessageKey).toBe('noValidTargetKeys');
    });

    it('schedules the next run for recurring tasks after execution', async () => {
      const nextTime = Date.now() + 5 * 60_000;
      vi.mocked(getNextExecutionTime).mockReturnValue(nextTime);
      handles.storageData[TASKS_KEY] = [
        baseTask({ id: 'task_cron', type: 'recurring', cronExpression: '*/5 * * * *' }),
      ];
      handles.storageData[KEYS_KEY] = [
        { id: 'k1', deviceKey: 'device', server: 'https://bark.example.com', label: 'Phone' },
      ];
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ code: 200 }) }));

      await executeScheduledTask('task_cron');

      const saved = handles.storageData[TASKS_KEY] as ScheduledTask[];
      expect(saved[0].status).toBe('active');
      expect(saved[0].nextExecutionTime).toBe(nextTime);
      expect(handles.alarms.has('bark_scheduled_task_cron')).toBe(true);
    });
  });
});
