import React, { useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { ToolCard } from '../../../../components/ToolCard';
import { TOOL_METADATA, ToolId, ToolComponentProps } from '../../../../types/tools';
import { useCopyToClipboard } from '../../../../hooks/useCopyToClipboard';

export type BaseType = 'bin' | 'oct' | 'dec' | 'hex';

export interface ConversionResult {
  binary: string;
  octal: string;
  decimal: string;
  hexadecimal: string;
  error: string | null;
}

/**
 * 验证进制输入
 */
export const validateBaseInput = (value: string, base: BaseType): boolean => {
  if (!value) return true;
  const patterns: Record<BaseType, RegExp> = {
    bin: /^[01]+$/,
    oct: /^[0-7]+$/,
    dec: /^[0-9]+$/,
    hex: /^[0-9a-fA-F]+$/,
  };
  return patterns[base].test(value);
};

const parseBaseValue = (value: string, fromBase: BaseType): bigint => {
  switch (fromBase) {
    case 'bin':
      return BigInt(`0b${value}`);
    case 'oct':
      return BigInt(`0o${value}`);
    case 'dec':
      return BigInt(value);
    case 'hex':
      return BigInt(`0x${value}`);
  }
};

/**
 * 转换进制
 */
export const convertBase = (value: string, fromBase: BaseType): ConversionResult => {
  if (!value) {
    return { binary: '', octal: '', decimal: '', hexadecimal: '', error: null };
  }

  if (!validateBaseInput(value, fromBase)) {
    return { binary: '', octal: '', decimal: '', hexadecimal: '', error: 'invalid' };
  }

  try {
    const num = parseBaseValue(value, fromBase);

    return {
      binary: num.toString(2),
      octal: num.toString(8),
      decimal: num.toString(10),
      hexadecimal: num.toString(16).toUpperCase(),
      error: null,
    };
  } catch {
    return { binary: '', octal: '', decimal: '', hexadecimal: '', error: 'invalid' };
  }
};

type BaseField = 'binary' | 'octal' | 'decimal' | 'hexadecimal';

export const NumberBaseTool: React.FC<ToolComponentProps> = ({ isExpanded, onToggleExpand }) => {
  const { t } = useTranslation();
  const { copy } = useCopyToClipboard();
  const [values, setValues] = useState<ConversionResult>({
    binary: '', octal: '', decimal: '', hexadecimal: '', error: null,
  });
  const [editingField, setEditingField] = useState<BaseField | null>(null);
  const [draftValue, setDraftValue] = useState('');

  const handleChange = useCallback((value: string, base: BaseType, field: BaseField) => {
    setEditingField(field);
    setDraftValue(value);
    const result = convertBase(value.trim(), base);
    setValues(result);
  }, []);

  const handleFocus = useCallback((field: BaseField) => {
    if (editingField !== field) {
      setEditingField(field);
      setDraftValue(values[field]);
    }
  }, [editingField, values]);

  const handleBlur = useCallback(() => {
    if (!values.error) {
      setEditingField(null);
    }
  }, [values.error]);

  const handleClear = () => {
    setValues({ binary: '', octal: '', decimal: '', hexadecimal: '', error: null });
    setEditingField(null);
    setDraftValue('');
  };

  const bases: { key: BaseType; label: string; field: BaseField }[] = [
    { key: 'bin', label: t('tools.numberBase.binary'), field: 'binary' },
    { key: 'oct', label: t('tools.numberBase.octal'), field: 'octal' },
    { key: 'dec', label: t('tools.numberBase.decimal'), field: 'decimal' },
    { key: 'hex', label: t('tools.numberBase.hexadecimal'), field: 'hexadecimal' },
  ];

  return (
    <ToolCard tool={TOOL_METADATA[ToolId.NUMBER_BASE]} isExpanded={isExpanded} onToggleExpand={onToggleExpand}>
      <div className="h-full flex flex-col gap-4">
        <div className="flex justify-end flex-shrink-0">
          <button onClick={handleClear} className="nb-btn nb-btn-ghost text-sm">
            {t('tools.numberBase.clear')}
          </button>
        </div>

        {values.error && (
          <div className="p-3 nb-bg-card nb-border rounded-lg flex-shrink-0" style={{ borderColor: 'var(--nb-accent-pink)' }}>
            <p className="text-sm" style={{ color: 'var(--color-error-text)' }}>{t('tools.numberBase.invalidInput')}</p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-4">
          {bases.map(({ key, label, field }) => (
            <div key={key}>
              <label className="block text-sm font-medium nb-text mb-2">{label}</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={editingField === field ? draftValue : values[field]}
                  onFocus={() => handleFocus(field)}
                  onChange={e => handleChange(e.target.value, key, field)}
                  onBlur={handleBlur}
                  placeholder={t('tools.numberBase.inputPlaceholder')}
                  className="nb-input flex-1 font-mono text-sm"
                />
                <button
                  onClick={() => copy(values[field])}
                  disabled={!values[field]}
                  className="nb-btn nb-btn-ghost text-sm"
                >
                  {t('tools.numberBase.copy')}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </ToolCard>
  );
};
