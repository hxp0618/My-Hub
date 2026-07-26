import {
  getAllSubscriptions,
  getSubscriptionNotificationConfig,
  getSubscriptionSettings,
} from '../../db/indexedDB';
import { Subscription, SubscriptionNotificationConfig } from '../../types/subscription';
import { getRemainingDays } from '../../services/SubscriptionService';
import { formatSubscriptionNotificationContent } from '../../utils/subscriptionNotificationContent';
import { getEnabledSubscriptionNotificationChannels } from '../../utils/subscriptionNotificationChannels';
import { createLogger } from '../../utils/logger';
import { loadKeysFromStorage } from './scheduledTasks';

const logger = createLogger('[Background:Subscriptions]');

export const SUBSCRIPTION_CHECK_ALARM = 'subscription_expiry_check';
const SUBSCRIPTION_NOTIFIED_KEY = 'subscription_notified_dates';

/**
 * 判断订阅是否需要提醒
 */
export function shouldRemindSubscription(subscription: Subscription, currentDate: number = Date.now()): boolean {
  if (!subscription.isEnabled) {
    return false;
  }
  const remainingDays = getRemainingDays(subscription.expiryDate, currentDate);
  return remainingDays >= 0 && remainingDays <= subscription.reminderDays;
}

/**
 * 获取今天的日期字符串（用于去重）
 */
function getTodayDateString(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * 获取已通知记录
 */
async function getNotifiedRecords(): Promise<Record<string, string>> {
  try {
    const result = await chrome.storage.local.get(SUBSCRIPTION_NOTIFIED_KEY);
    return result[SUBSCRIPTION_NOTIFIED_KEY] || {};
  } catch {
    return {};
  }
}

/**
 * 保存已通知记录
 */
async function saveNotifiedRecord(subscriptionId: string, dateString: string): Promise<void> {
  const records = await getNotifiedRecords();
  const notifiedKey = `${subscriptionId}_${dateString}`;
  records[notifiedKey] = dateString;

  // 清理过期记录（超过 30 天的）
  const now = new Date();
  const cleanedRecords: Record<string, string> = {};
  for (const [key, date] of Object.entries(records)) {
    const recordDate = new Date(date);
    const daysDiff = Math.floor((now.getTime() - recordDate.getTime()) / (24 * 60 * 60 * 1000));
    if (daysDiff <= 30) {
      cleanedRecords[key] = date;
    }
  }

  await chrome.storage.local.set({ [SUBSCRIPTION_NOTIFIED_KEY]: cleanedRecords });
}

/**
 * 发送订阅通知到指定渠道
 */
async function sendSubscriptionNotification(
  subscription: Subscription,
  config: SubscriptionNotificationConfig
): Promise<{ success: boolean; channels: string[] }> {
  const content = formatSubscriptionNotificationContent(subscription, { includeUrl: true });
  const { title, body, expiryDate: expiryDateStr, remainingDays } = content;

  const successChannels: string[] = [];
  const channelsToNotify = getEnabledSubscriptionNotificationChannels(subscription, config);

  // Telegram
  if (channelsToNotify.includes('telegram')) {
    try {
      const message = `${title}\n\n${body}`;
      const url = `https://api.telegram.org/bot${config.telegram.botToken}/sendMessage`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: config.telegram.chatId,
          text: message,
        }),
      });
      const data = await response.json();
      if (data.ok) {
        successChannels.push('telegram');
      }
    } catch (e) {
      logger.error('Telegram notification failed', e);
    }
  }

  // Email (Resend)
  if (channelsToNotify.includes('email')) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${config.email.resendApiKey}`,
        },
        body: JSON.stringify({
          from: config.email.senderEmail || 'onboarding@resend.dev',
          to: config.email.recipientEmail,
          subject: title,
          text: body,
        }),
      });
      if (response.ok) {
        successChannels.push('email');
      }
    } catch (e) {
      logger.error('Email notification failed', e);
    }
  }

  // Webhook
  if (channelsToNotify.includes('webhook')) {
    try {
      const response = await fetch(config.webhook.url, {
        method: config.webhook.method || 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...config.webhook.headers,
        },
        body: JSON.stringify({
          title,
          body,
          subscriptionName: subscription.name,
          expiryDate: expiryDateStr,
          remainingDays,
          url: subscription.url,
          timestamp: Date.now(),
        }),
      });
      if (response.ok) {
        successChannels.push('webhook');
      }
    } catch (e) {
      logger.error('Webhook notification failed', e);
    }
  }

  // Bark
  if (channelsToNotify.includes('bark')) {
    try {
      let server: string | undefined;
      let deviceKey: string | undefined;

      if (config.bark.useExistingKey && config.bark.existingKeyId) {
        const keys = await loadKeysFromStorage();
        const existingKey = keys.find(k => k.id === config.bark.existingKeyId);
        if (existingKey) {
          server = existingKey.server;
          deviceKey = existingKey.deviceKey;
        }
      } else {
        server = config.bark.server;
        deviceKey = config.bark.deviceKey;
      }

      if (server && deviceKey) {
        const encodedTitle = encodeURIComponent(title);
        const encodedBody = encodeURIComponent(body);
        const barkUrl = `${server}/${deviceKey}/${encodedTitle}/${encodedBody}`;
        const response = await fetch(barkUrl);
        const data = await response.json();
        if (data.code === 200) {
          successChannels.push('bark');
        }
      }
    } catch (e) {
      logger.error('Bark notification failed', e);
    }
  }

  return {
    success: successChannels.length > 0,
    channels: successChannels,
  };
}

/**
 * 检查并发送订阅到期通知
 */
export async function checkSubscriptionExpiry(): Promise<void> {
  try {
    const subscriptions = await getAllSubscriptions();
    const config = await getSubscriptionNotificationConfig();
    const settings = await getSubscriptionSettings();
    const notifiedRecords = await getNotifiedRecords();
    const today = getTodayDateString();
    const now = Date.now();

    for (const subscription of subscriptions) {
      if (!shouldRemindSubscription(subscription, now)) {
        continue;
      }

      // 检查订阅是否配置了通知渠道
      if (!subscription.notificationChannels || subscription.notificationChannels.length === 0) {
        continue;
      }

      // 检查今天是否已经通知过
      const notifiedKey = `${subscription.id}_${today}`;
      if (notifiedRecords[notifiedKey]) {
        continue;
      }

      // 如果不是每日提醒模式，检查是否已经通知过（任何一天）
      if (!settings.dailyReminder) {
        const hasNotified = Object.keys(notifiedRecords).some(key => key.startsWith(subscription.id + '_'));
        if (hasNotified) {
          continue;
        }
      }

      const result = await sendSubscriptionNotification(subscription, config);

      if (result.success) {
        await saveNotifiedRecord(subscription.id, today);
      }
    }
  } catch (error) {
    logger.error('Failed to check subscription expiry', error);
  }
}

/**
 * 注册订阅检查定时任务
 */
export function registerSubscriptionCheckAlarm(): void {
  // 到期提醒是天级粒度且按天去重，30 分钟一次足够；
  // 更短的周期只会频繁唤醒 service worker 耗电（SW 每次加载还会另做一次立即检查）。
  chrome.alarms.create(SUBSCRIPTION_CHECK_ALARM, {
    delayInMinutes: 1,
    periodInMinutes: 30,
  });
  logger.debug('Subscription check alarm registered (every 30 minutes)');
}
