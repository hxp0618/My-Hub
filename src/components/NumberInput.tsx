import React, { useEffect, useRef, useState } from 'react';

export interface NumberInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'type' | 'value' | 'defaultValue' | 'onChange' | 'min' | 'max'
  > {
  /** 当前已提交的数值 */
  value: number;
  /** 数值变更回调（始终返回安全整数） */
  onChange: (value: number) => void;
  /** 允许的最小值（含） */
  min?: number;
  /** 允许的最大值（含） */
  max?: number;
  /** 空值或非法草稿失焦时的兜底值（未提供时优先恢复编辑前的值） */
  fallback?: number;
  /** 是否允许输入负数（默认：未指定 min 或 min < 0 时允许） */
  allowNegative?: boolean;
  /** 是否允许保持为空（此时提交 emptyValue 并显示空字符串） */
  allowEmpty?: boolean;
  /** allowEmpty 为 true 时，空输入对应的数值（默认 0） */
  emptyValue?: number;
}

function clampInteger(num: number, min?: number, max?: number): number {
  let result = num;
  if (min !== undefined && result < min) {
    result = min;
  }
  if (max !== undefined && result > max) {
    result = max;
  }
  return result === 0 ? 0 : result;
}

function formatCommittedValue(value: number, allowEmpty: boolean, emptyValue: number): string {
  if (!Number.isSafeInteger(value)) return '';
  if (allowEmpty && value === emptyValue) return '';
  return String(value);
}

function parseExactInteger(raw: string, allowNegative: boolean): number | null {
  const trimmed = raw.trim();
  const pattern = allowNegative ? /^-?\d+$/ : /^\d+$/;
  if (!pattern.test(trimmed)) return null;

  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) return null;
  return parsed === 0 ? 0 : parsed;
}

function isAllowedDraft(raw: string, allowNegative: boolean): boolean {
  const pattern = allowNegative ? /^-?\d*$/ : /^\d*$/;
  return pattern.test(raw);
}

/**
 * 可清空、可自由编辑的整数输入框组件
 *
 * 编辑期间维护本地字符串草稿，允许清空或输入中间态（如负号 "-"、超出范围前的前缀数字），
 * 在失焦或按下回车时统一归一化并兜底，避免受控数字输入无法清空、永远保留一位数字的问题。
 */
export const NumberInput: React.FC<NumberInputProps> = ({
  value,
  onChange,
  min,
  max,
  fallback,
  allowNegative: allowNegativeProp,
  allowEmpty = false,
  emptyValue = 0,
  onFocus,
  onBlur,
  onKeyDown,
  disabled,
  readOnly,
  ...restProps
}) => {
  const allowNegative = allowNegativeProp ?? (min === undefined || min < 0);

  const [isEditing, setIsEditing] = useState(false);
  const [draft, setDraft] = useState(() => formatCommittedValue(value, allowEmpty, emptyValue));

  // 记录组件内部最近一次提交给父组件的值，用于区分外部更新与自身 onChange 回流
  const lastEmittedValueRef = useRef<number>(value);
  // 记录进入编辑态前的合法值，用于在必填输入框被清空失焦时恢复
  const valueBeforeEditRef = useRef<number>(value);

  useEffect(() => {
    if (value !== lastEmittedValueRef.current) {
      lastEmittedValueRef.current = value;
      valueBeforeEditRef.current = value;
      setDraft(formatCommittedValue(value, allowEmpty, emptyValue));
      setIsEditing(false);
    }
  }, [value, allowEmpty, emptyValue]);

  const emitChange = (nextValue: number) => {
    if (nextValue !== value) {
      lastEmittedValueRef.current = nextValue;
      onChange(nextValue);
    } else {
      lastEmittedValueRef.current = value;
    }
  };

  const resolveFallback = (): number => {
    if (allowEmpty) return emptyValue;

    const candidate = Number.isSafeInteger(valueBeforeEditRef.current)
      ? valueBeforeEditRef.current
      : fallback !== undefined && Number.isSafeInteger(fallback)
        ? fallback
        : min ?? 0;

    return clampInteger(candidate, min, max);
  };

  const commitDraft = (rawDraft: string, exitEditing: boolean) => {
    const trimmed = rawDraft.trim();

    if (trimmed === '') {
      const nextValue = resolveFallback();
      emitChange(nextValue);
      valueBeforeEditRef.current = nextValue;
      setDraft(formatCommittedValue(nextValue, allowEmpty, emptyValue));
      if (exitEditing) setIsEditing(false);
      return;
    }

    const parsed = parseExactInteger(trimmed, allowNegative);
    if (parsed === null) {
      const nextValue = resolveFallback();
      emitChange(nextValue);
      valueBeforeEditRef.current = nextValue;
      setDraft(formatCommittedValue(nextValue, allowEmpty, emptyValue));
      if (exitEditing) setIsEditing(false);
      return;
    }

    const nextValue = allowEmpty && parsed === emptyValue
      ? emptyValue
      : clampInteger(parsed, min, max);

    emitChange(nextValue);
    valueBeforeEditRef.current = nextValue;
    setDraft(formatCommittedValue(nextValue, allowEmpty, emptyValue));
    if (exitEditing) setIsEditing(false);
  };

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    valueBeforeEditRef.current = value;
    lastEmittedValueRef.current = value;
    setDraft(formatCommittedValue(value, allowEmpty, emptyValue));
    setIsEditing(true);
    onFocus?.(e);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const normalizedDraft = e.target.value.trim();
    if (!isAllowedDraft(normalizedDraft, allowNegative)) {
      return;
    }

    if (!isEditing) {
      valueBeforeEditRef.current = value;
      setIsEditing(true);
    }

    setDraft(normalizedDraft);

    if (normalizedDraft === '') {
      if (allowEmpty) {
        emitChange(emptyValue);
      }
      return;
    }

    const parsed = parseExactInteger(normalizedDraft, allowNegative);
    if (parsed === null) {
      // 中间态（如单独的 "-" 或超出安全整数），暂不回写父状态
      return;
    }

    const nextValue = allowEmpty && parsed === emptyValue
      ? emptyValue
      : clampInteger(parsed, min, max);
    emitChange(nextValue);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    commitDraft(isEditing ? draft : formatCommittedValue(value, allowEmpty, emptyValue), true);
    onBlur?.(e);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      commitDraft(isEditing ? draft : formatCommittedValue(value, allowEmpty, emptyValue), false);
    } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !disabled && !readOnly) {
      e.preventDefault();
      const delta = e.key === 'ArrowUp' ? 1 : -1;
      const currentDraft = isEditing ? draft : formatCommittedValue(value, allowEmpty, emptyValue);
      const parsed = parseExactInteger(currentDraft, allowNegative);

      let nextValue: number;
      if (parsed !== null) {
        nextValue = clampInteger(parsed + delta, min, max);
      } else if (allowEmpty && value === emptyValue) {
        nextValue = delta > 0
          ? clampInteger(min ?? 1, min, max)
          : emptyValue;
      } else {
        const base = Number.isSafeInteger(value) ? value : resolveFallback();
        nextValue = clampInteger(base + delta, min, max);
      }

      if (!isEditing) {
        setIsEditing(true);
      }
      valueBeforeEditRef.current = nextValue;
      setDraft(formatCommittedValue(nextValue, allowEmpty, emptyValue));
      emitChange(nextValue);
    }

    onKeyDown?.(e);
  };

  const displayValue = isEditing
    ? draft
    : formatCommittedValue(value, allowEmpty, emptyValue);

  return (
    <input
      {...restProps}
      type="text"
      inputMode="numeric"
      role="spinbutton"
      autoComplete="off"
      disabled={disabled}
      readOnly={readOnly}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={allowEmpty && value === emptyValue ? undefined : value}
      value={displayValue}
      onFocus={handleFocus}
      onChange={handleChange}
      onBlur={handleBlur}
      onKeyDown={handleKeyDown}
    />
  );
};
