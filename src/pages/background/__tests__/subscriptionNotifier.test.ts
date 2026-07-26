import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Subscription,
  SubscriptionNotificationConfig,
  SubscriptionSettings,
} from '../../../types/subscription';
import {
  getAllSubscriptions,
  getSubscriptionNotificationConfig,
  getSubscriptionSettings,
} from '../../../db/indexedDB';
import { getEnabledSubscriptionNotificationChannels } from '../../../utils/subscriptionNotificationChannels';
import {
  checkSubscriptionExpiry,
  registerSubscriptionCheckAlarm,
  shouldRemindSubscription,
} from '../subscriptionNotifier';
import { installChromeMock, type ChromeMockHandles } from './testChrome';

vi.mock('../../../db/indexedDB', () => ({
  getAllSubscriptions: vi.fn(async () => []),
  getSubscriptionNotificationConfig: vi.fn(async () => ({})),
  getSubscriptionSettings: vi.fn(async () => ({})),
}));

vi.mock('../../../utils/subscriptionNotificationChannels', () => ({
  getEnabledSubscriptionNotificationChannels: vi.fn(() => []),
}));

const DAY_MS = 24 * 60 * 60 * 1000;

const subscription = (partial: Partial<Subscription>): Subscription => ({
  id: 'sub_1',
  name: 'Cloud Plan',
  type: 'cloud',
  cycle: 'annual',
  expiryDate: Date.now() + 2 * DAY_MS,
  reminderDays: 3,
  notificationChannels: ['webhook'],
  status: 'active',
  isEnabled: true,
  createdAt: 1,
  updatedAt: 1,
  ...partial,
});

const webhookConfig = {
  webhook: { enabled: true, url: 'https://hooks.example.com/notify', method: 'POST', headers: {} },
} as unknown as SubscriptionNotificationConfig;

describe('shouldRemindSubscription', () => {
  it('reminds only inside the reminder window of enabled subscriptions', () => {
    const now = Date.now();

    expect(shouldRemindSubscription(subscription({ isEnabled: false }), now)).toBe(false);
    expect(shouldRemindSubscription(subscription({ expiryDate: now + 2 * DAY_MS }), now)).toBe(true);
    expect(shouldRemindSubscription(subscription({ expiryDate: now - 2 * DAY_MS }), now)).toBe(false);
    expect(shouldRemindSubscription(subscription({ expiryDate: now + 30 * DAY_MS }), now)).toBe(false);
  });
});

describe('subscription background checks', () => {
  let handles: ChromeMockHandles;

  beforeEach(() => {
    handles = installChromeMock();
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('registers a battery-friendly periodic check alarm', () => {
    registerSubscriptionCheckAlarm();

    const alarm = handles.alarms.get('subscription_expiry_check');
    expect(alarm).toBeDefined();
    expect(alarm?.periodInMinutes).toBe(30);
  });

  it('notifies an expiring subscription once per day', async () => {
    vi.mocked(getAllSubscriptions).mockResolvedValue([subscription({})]);
    vi.mocked(getSubscriptionNotificationConfig).mockResolvedValue(webhookConfig);
    vi.mocked(getSubscriptionSettings).mockResolvedValue(
      { dailyReminder: true } as SubscriptionSettings
    );
    vi.mocked(getEnabledSubscriptionNotificationChannels).mockReturnValue(['webhook']);
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);

    await checkSubscriptionExpiry();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://hooks.example.com/notify');

    // 同一天内的第二次检查不应重复发送
    await checkSubscriptionExpiry();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('skips subscriptions without configured channels', async () => {
    vi.mocked(getAllSubscriptions).mockResolvedValue([
      subscription({ notificationChannels: [] }),
    ]);
    vi.mocked(getSubscriptionNotificationConfig).mockResolvedValue(webhookConfig);
    vi.mocked(getSubscriptionSettings).mockResolvedValue(
      { dailyReminder: true } as SubscriptionSettings
    );
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await checkSubscriptionExpiry();

    expect(fetchMock).not.toHaveBeenCalled();
  });
});
