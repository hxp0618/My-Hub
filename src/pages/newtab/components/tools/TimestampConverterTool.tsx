import React, { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ToolCard } from '../../../../components/ToolCard';
import { TOOL_METADATA } from '../../../../types/tools';
import { ToolId, ToolComponentProps } from '../../../../types/tools';
import { useCopyToClipboard } from '../../../../hooks/useCopyToClipboard';
import { useToolInvocation } from '../../../../hooks/useToolInvocation';

// 日期边界类型
interface DateBoundary {
  startSeconds: number;
  startMilliseconds: number;
  endSeconds: number;
  endMilliseconds: number;
}

export const formatLocalDateInput = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const parseLocalDateInput = (value: string): Date | null => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  return buildStrictLocalDate(match[1], match[2], match[3]);
};

// 快速日期选项
type QuickDateOption = 'today' | 'tomorrow' | 'yesterday' | 'thisWeek' | 'thisMonth';

export const parseTimestampInput = (input: string): number | null => {
  const trimmed = input.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const timestamp = Number(trimmed);
  return Number.isSafeInteger(timestamp) ? timestamp : null;
};

const buildStrictLocalDate = (
  year: string,
  month: string,
  day: string,
  hour = '0',
  minute = '0',
  second = '0',
): Date | null => {
  const parts = [year, month, day, hour, minute, second].map(Number);
  if (parts.some(part => !Number.isInteger(part))) return null;

  const [yyyy, mm, dd, hh, min, sec] = parts;
  if (
    mm < 1 || mm > 12 ||
    dd < 1 || dd > 31 ||
    hh < 0 || hh > 23 ||
    min < 0 || min > 59 ||
    sec < 0 || sec > 59
  ) {
    return null;
  }

  const date = new Date(yyyy, mm - 1, dd, hh, min, sec);
  if (
    date.getFullYear() !== yyyy ||
    date.getMonth() !== mm - 1 ||
    date.getDate() !== dd ||
    date.getHours() !== hh ||
    date.getMinutes() !== min ||
    date.getSeconds() !== sec
  ) {
    return null;
  }
  return date;
};

// 解析多种日期格式
export const parseDateString = (input: string): Date | null => {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // 先严格解析常见本地日期格式，避免 JS Date 自动把 2 月 31 日归一化到 3 月。
  const dateTimeMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s]+)(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/);
  if (dateTimeMatch) {
    const [, year, month, day, hour, minute, second = '0'] = dateTimeMatch;
    return buildStrictLocalDate(year, month, day, hour, minute, second);
  }

  const dateOnlyMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (dateOnlyMatch) {
    const [, year, month, day] = dateOnlyMatch;
    return buildStrictLocalDate(year, month, day);
  }

  // 尝试直接解析 ISO 格式和 datetime-local 格式
  let date = new Date(trimmed);
  if (!isNaN(date.getTime())) return date;

  // 替换 - 为 / 并尝试解析 (yyyy-mm-dd hh:mm:ss -> yyyy/mm/dd hh:mm:ss)
  const normalizedSlash = trimmed.replace(/-/g, '/');
  date = new Date(normalizedSlash);
  if (!isNaN(date.getTime())) return date;

  return null;
};

// 计算某一天的开始和结束时间戳
const getDateBoundaries = (date: Date): DateBoundary => {
  // 开始时间：00:00:00.000
  const startDate = new Date(date);
  startDate.setHours(0, 0, 0, 0);

  // 结束时间：23:59:59.999
  const endDate = new Date(date);
  endDate.setHours(23, 59, 59, 999);

  return {
    startSeconds: Math.floor(startDate.getTime() / 1000),
    startMilliseconds: startDate.getTime(),
    endSeconds: Math.floor(endDate.getTime() / 1000),
    endMilliseconds: endDate.getTime(),
  };
};

// 快速日期选择
const getQuickDate = (option: QuickDateOption): Date => {
  const now = new Date();

  switch (option) {
    case 'today':
      return now;

    case 'yesterday': {
      const yesterday = new Date(now);
      yesterday.setDate(yesterday.getDate() - 1);
      return yesterday;
    }

    case 'tomorrow': {
      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);
      return tomorrow;
    }

    case 'thisWeek': {
      // 本周一
      const weekStart = new Date(now);
      const day = weekStart.getDay();
      const diff = weekStart.getDate() - day + (day === 0 ? -6 : 1);
      weekStart.setDate(diff);
      return weekStart;
    }

    case 'thisMonth': {
      // 本月1号
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      return monthStart;
    }

    default:
      return now;
  }
};

/**
 * 时间戳转换工具组件
 */
export const TimestampConverterTool: React.FC<ToolComponentProps> = ({
  isExpanded,
  onToggleExpand,
  invocation,
  onInvocationHandled,
}) => {
  const { t } = useTranslation();
  const { copy } = useCopyToClipboard();
  const [currentTimestamp, setCurrentTimestamp] = useState({
    seconds: Math.floor(Date.now() / 1000),
    milliseconds: Date.now(),
  });
  const [timestampInput, setTimestampInput] = useState('');
  const [dateOutput, setDateOutput] = useState('');
  const [dateInput, setDateInput] = useState('');
  const [timestampOutput, setTimestampOutput] = useState('');

  // 新增：日期边界相关状态
  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const [datePickerDraft, setDatePickerDraft] = useState<string | null>(null);
  const [dateBoundary, setDateBoundary] = useState<DateBoundary | null>(null);

  // 实时更新当前时间戳
  useEffect(() => {
    if (!isExpanded) return;

    const interval = setInterval(() => {
      setCurrentTimestamp({
        seconds: Math.floor(Date.now() / 1000),
        milliseconds: Date.now(),
      });
    }, 1000);

    return () => clearInterval(interval);
  }, [isExpanded]);

  // 当选择日期时计算边界
  useEffect(() => {
    if (selectedDate) {
      setDateBoundary(getDateBoundaries(selectedDate));
    }
  }, [selectedDate]);

  // 快速日期选择处理
  const handleQuickDateSelect = useCallback((option: QuickDateOption) => {
    setDatePickerDraft(null);
    setSelectedDate(getQuickDate(option));
  }, []);

  // 时间戳转日期
  const handleTimestampToDate = useCallback(() => {
    if (!timestampInput.trim()) {
      setDateOutput('');
      return;
    }

    try {
      const timestamp = parseTimestampInput(timestampInput);
      if (timestamp === null) {
        setDateOutput(t('tools.timestampConverter.invalidTimestamp'));
        return;
      }
      // 判断是秒还是毫秒
      const date = new Date(timestamp > 10000000000 ? timestamp : timestamp * 1000);

      if (isNaN(date.getTime())) {
        setDateOutput(t('tools.timestampConverter.invalidTimestamp'));
        return;
      }

      const iso = date.toISOString();
      const local = date.toLocaleString();
      setDateOutput(`ISO 8601: ${iso}\n${t('tools.timestampConverter.local')}: ${local}`);
    } catch (e) {
      setDateOutput(t('tools.timestampConverter.invalidTimestamp'));
    }
  }, [timestampInput, t]);

  const applyInvocation = useCallback((nextInvocation: NonNullable<ToolComponentProps['invocation']>) => {
    setTimestampInput(nextInvocation.input);
    const timestamp = parseTimestampInput(nextInvocation.input);
    if (timestamp === null) {
      setDateOutput(t('tools.timestampConverter.invalidTimestamp'));
      return;
    }
    const date = new Date(timestamp > 10000000000 ? timestamp : timestamp * 1000);
    setDateOutput(Number.isNaN(date.getTime())
      ? t('tools.timestampConverter.invalidTimestamp')
      : `ISO 8601: ${date.toISOString()}\n${t('tools.timestampConverter.local')}: ${date.toLocaleString()}`);
  }, [t]);

  useToolInvocation({
    invocation,
    targetToolId: ToolId.TIMESTAMP_CONVERTER,
    onInvocationHandled,
    onApply: applyInvocation,
  });

  // 日期转时间戳
  const handleDateToTimestamp = useCallback(() => {
    if (!dateInput.trim()) {
      setTimestampOutput('');
      return;
    }

    try {
      const date = parseDateString(dateInput);

      if (!date) {
        setTimestampOutput(t('tools.timestampConverter.invalidDate'));
        return;
      }

      const seconds = Math.floor(date.getTime() / 1000);
      const milliseconds = date.getTime();
      setTimestampOutput(
        `${t('tools.timestampConverter.seconds')}: ${seconds}\n${t('tools.timestampConverter.milliseconds')}: ${milliseconds}`
      );
    } catch (e) {
      setTimestampOutput(t('tools.timestampConverter.invalidDate'));
    }
  }, [dateInput, t]);

  // 复制当前时间戳
  const handleCopyCurrentTimestamp = useCallback(
    (type: 'seconds' | 'milliseconds') => {
      const value = type === 'seconds' ? currentTimestamp.seconds : currentTimestamp.milliseconds;
      copy(value.toString());
    },
    [currentTimestamp, copy]
  );

  return (
    <ToolCard
      tool={TOOL_METADATA[ToolId.TIMESTAMP_CONVERTER]}
      isExpanded={isExpanded}
      onToggleExpand={onToggleExpand}
    >
      <div className="h-full flex flex-col gap-6">
        {/* 当前时间戳 - 固定在顶部 */}
        <div className="p-4 nb-card-static flex-shrink-0">
          <h4 className="text-sm font-medium nb-text mb-3">
            {t('tools.timestampConverter.current')}
          </h4>
          <div className="timestamp-responsive-grid">
            <div className="timestamp-value-row">
              <span className="text-sm nb-text-secondary">
                {t('tools.timestampConverter.seconds')}:
              </span>
              <span className="timestamp-number text-lg font-semibold nb-text">
                {currentTimestamp.seconds}
              </span>
              <button
                type="button"
                onClick={() => handleCopyCurrentTimestamp('seconds')}
                className="timestamp-copy-button nb-btn nb-btn-ghost p-1.5"
                title={`${t('tools.timestampConverter.copy')} ${t('tools.timestampConverter.seconds')}`}
                aria-label={`${t('tools.timestampConverter.copy')} ${t('tools.timestampConverter.seconds')}`}
              >
                <span className="material-symbols-outlined text-sm" aria-hidden="true">content_copy</span>
              </button>
            </div>
            <div className="timestamp-value-row">
              <span className="text-sm nb-text-secondary">
                {t('tools.timestampConverter.milliseconds')}:
              </span>
              <span className="timestamp-number text-lg font-semibold nb-text">
                {currentTimestamp.milliseconds}
              </span>
              <button
                type="button"
                onClick={() => handleCopyCurrentTimestamp('milliseconds')}
                className="timestamp-copy-button nb-btn nb-btn-ghost p-1.5"
                title={`${t('tools.timestampConverter.copy')} ${t('tools.timestampConverter.milliseconds')}`}
                aria-label={`${t('tools.timestampConverter.copy')} ${t('tools.timestampConverter.milliseconds')}`}
              >
                <span className="material-symbols-outlined text-sm" aria-hidden="true">content_copy</span>
              </button>
            </div>
          </div>
        </div>

        {/* 新增：日期边界时间戳 */}
        <div className="nb-border-b pt-6 pb-3 flex-shrink-0">
          <h4 className="text-sm font-medium nb-text mb-3">
            {t('tools.timestampConverter.dateBoundary')}
          </h4>

          {/* 快速选择 */}
          <div className="mb-4">
            <label className="text-xs nb-text-secondary mb-2 block">
              {t('tools.timestampConverter.quickSelect')}
            </label>
            <div className="flex gap-2 flex-wrap">
              <button
                onClick={() => handleQuickDateSelect('yesterday')}
                className="nb-btn nb-btn-secondary text-sm"
              >
                {t('tools.timestampConverter.yesterday')}
              </button>
              <button
                onClick={() => handleQuickDateSelect('today')}
                className="nb-btn nb-btn-secondary text-sm"
              >
                {t('tools.timestampConverter.today')}
              </button>
              <button
                onClick={() => handleQuickDateSelect('tomorrow')}
                className="nb-btn nb-btn-secondary text-sm"
              >
                {t('tools.timestampConverter.tomorrow')}
              </button>
            </div>
          </div>

          {/* 日期选择器 */}
          <div className="mb-4">
            <label className="text-xs nb-text-secondary mb-2 block">
              {t('tools.timestampConverter.selectDate')}
            </label>
            <input
              type="date"
              value={datePickerDraft ?? formatLocalDateInput(selectedDate)}
              onChange={(e) => {
                const rawValue = e.target.value;
                if (!rawValue) {
                  setDatePickerDraft('');
                  return;
                }
                const nextDate = parseLocalDateInput(rawValue);
                if (nextDate) {
                  setDatePickerDraft(null);
                  setSelectedDate(nextDate);
                } else {
                  setDatePickerDraft(rawValue);
                }
              }}
              onBlur={() => setDatePickerDraft(null)}
              className="nb-input w-full text-sm"
            />
          </div>

          {/* 边界时间戳显示 */}
          {dateBoundary && (
            <div className="timestamp-responsive-grid">
              {/* 开始时间 */}
              <div className="p-3 nb-card-static">
                <div className="text-xs nb-text-secondary mb-2">
                  {t('tools.timestampConverter.startTime')}
                </div>
                <div className="space-y-2">
                  <div className="timestamp-value-row timestamp-value-row--compact">
                    <span className="text-xs nb-text-secondary">
                      {t('tools.timestampConverter.seconds')}:
                    </span>
                    <span className="timestamp-number text-sm nb-text">{dateBoundary.startSeconds}</span>
                    <button
                      type="button"
                      onClick={() => copy(dateBoundary.startSeconds.toString())}
                      className="timestamp-copy-button nb-btn nb-btn-ghost p-1"
                      aria-label={`${t('tools.timestampConverter.copy')} ${t('tools.timestampConverter.startTime')} ${t('tools.timestampConverter.seconds')}`}
                    >
                      <span className="material-symbols-outlined text-xs" aria-hidden="true">content_copy</span>
                    </button>
                  </div>
                  <div className="timestamp-value-row timestamp-value-row--compact">
                    <span className="text-xs nb-text-secondary">
                      {t('tools.timestampConverter.milliseconds')}:
                    </span>
                    <span className="timestamp-number text-sm nb-text">{dateBoundary.startMilliseconds}</span>
                    <button
                      type="button"
                      onClick={() => copy(dateBoundary.startMilliseconds.toString())}
                      className="timestamp-copy-button nb-btn nb-btn-ghost p-1"
                      aria-label={`${t('tools.timestampConverter.copy')} ${t('tools.timestampConverter.startTime')} ${t('tools.timestampConverter.milliseconds')}`}
                    >
                      <span className="material-symbols-outlined text-xs" aria-hidden="true">content_copy</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* 结束时间 */}
              <div className="p-3 nb-card-static">
                <div className="text-xs nb-text-secondary mb-2">
                  {t('tools.timestampConverter.endTime')}
                </div>
                <div className="space-y-2">
                  <div className="timestamp-value-row timestamp-value-row--compact">
                    <span className="text-xs nb-text-secondary">
                      {t('tools.timestampConverter.seconds')}:
                    </span>
                    <span className="timestamp-number text-sm nb-text">{dateBoundary.endSeconds}</span>
                    <button
                      type="button"
                      onClick={() => copy(dateBoundary.endSeconds.toString())}
                      className="timestamp-copy-button nb-btn nb-btn-ghost p-1"
                      aria-label={`${t('tools.timestampConverter.copy')} ${t('tools.timestampConverter.endTime')} ${t('tools.timestampConverter.seconds')}`}
                    >
                      <span className="material-symbols-outlined text-xs" aria-hidden="true">content_copy</span>
                    </button>
                  </div>
                  <div className="timestamp-value-row timestamp-value-row--compact">
                    <span className="text-xs nb-text-secondary">
                      {t('tools.timestampConverter.milliseconds')}:
                    </span>
                    <span className="timestamp-number text-sm nb-text">{dateBoundary.endMilliseconds}</span>
                    <button
                      type="button"
                      onClick={() => copy(dateBoundary.endMilliseconds.toString())}
                      className="timestamp-copy-button nb-btn nb-btn-ghost p-1"
                      aria-label={`${t('tools.timestampConverter.copy')} ${t('tools.timestampConverter.endTime')} ${t('tools.timestampConverter.milliseconds')}`}
                    >
                      <span className="material-symbols-outlined text-xs" aria-hidden="true">content_copy</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 原有的转换功能 */}
        <div className="pt-2 pb-4 flex-shrink-0">
          <h4 className="text-sm font-medium nb-text mb-2">
            {t('tools.timestampConverter.conversionTools')}
          </h4>
          <div className="timestamp-conversion-grid">
            {/* 时间戳转日期 */}
            <div className="flex flex-col min-h-0">
              <label className="block text-sm font-medium nb-text mb-2 flex-shrink-0">
                {t('tools.timestampConverter.timestampToDate')}
              </label>
              <div className="timestamp-conversion-actions mb-3">
                <input
                  type="text"
                  value={timestampInput}
                  onChange={e => setTimestampInput(e.target.value)}
                  placeholder={t('tools.timestampConverter.timestampPlaceholder')}
                  className="nb-input flex-1 font-mono text-sm"
                />
                <button
                  onClick={handleTimestampToDate}
                  className="nb-btn nb-btn-primary text-sm whitespace-nowrap"
                >
                  {t('tools.timestampConverter.convert')}
                </button>
              </div>
              {dateOutput && (
                <div className="p-3 nb-card-static overflow-auto min-h-[100px]">
                  <pre className="text-sm nb-text whitespace-pre-wrap font-mono leading-relaxed">{dateOutput}</pre>
                </div>
              )}
            </div>

            {/* 日期转时间戳 */}
            <div className="flex flex-col min-h-0">
              <label className="block text-sm font-medium nb-text mb-2 flex-shrink-0">
                {t('tools.timestampConverter.dateToTimestamp')}
              </label>
              <div className="timestamp-conversion-actions mb-3">
                <input
                  type="text"
                  value={dateInput}
                  onChange={e => setDateInput(e.target.value)}
                  placeholder={t('tools.timestampConverter.datePlaceholder')}
                  className="nb-input flex-1 text-sm font-mono"
                />
                <button
                  onClick={handleDateToTimestamp}
                  className="nb-btn nb-btn-primary text-sm whitespace-nowrap"
                >
                  {t('tools.timestampConverter.convert')}
                </button>
              </div>
              {timestampOutput && (
                <div className="p-3 nb-card-static overflow-auto min-h-[100px]">
                  <pre className="text-sm nb-text whitespace-pre-wrap font-mono leading-relaxed">
                    {timestampOutput}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </ToolCard>
  );
};
