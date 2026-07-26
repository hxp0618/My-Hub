import { vi } from 'vitest';

type StorageData = Record<string, unknown>;

export interface MockAlarm {
  name: string;
  scheduledTime: number;
  periodInMinutes?: number;
}

export interface ChromeMockHandles {
  storageData: StorageData;
  alarms: Map<string, MockAlarm>;
}

/**
 * 安装最小可用的 chrome API mock（storage.local / alarms / bookmarks.getTree）。
 * 测试结束后调用 vi.unstubAllGlobals() 复原。
 */
export const installChromeMock = (): ChromeMockHandles => {
  const storageData: StorageData = {};
  const alarms = new Map<string, MockAlarm>();

  const chromeMock = {
    storage: {
      local: {
        get: vi.fn(async (key: string | string[]) => {
          const keys = typeof key === 'string' ? [key] : key;
          const out: StorageData = {};
          for (const k of keys) {
            if (k in storageData) {
              out[k] = storageData[k];
            }
          }
          return out;
        }),
        set: vi.fn(async (items: StorageData) => {
          Object.assign(storageData, items);
        }),
      },
    },
    alarms: {
      create: vi.fn((name: string, info: { when?: number; delayInMinutes?: number; periodInMinutes?: number }) => {
        alarms.set(name, {
          name,
          scheduledTime: info.when ?? Date.now() + (info.delayInMinutes ?? 0) * 60_000,
          periodInMinutes: info.periodInMinutes,
        });
      }),
      clear: vi.fn(async (name: string) => alarms.delete(name)),
      get: vi.fn((name: string, callback: (alarm?: MockAlarm) => void) => {
        callback(alarms.get(name));
      }),
      getAll: vi.fn(async () => Array.from(alarms.values())),
    },
    bookmarks: {
      getTree: vi.fn(async () => []),
    },
  } as unknown as typeof chrome;

  vi.stubGlobal('chrome', chromeMock);
  return { storageData, alarms };
};
