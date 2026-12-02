import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DEFAULT_QRCODE_OPTIONS,
  QR_CODE_MARGIN_RANGE,
  QR_CODE_SIZES,
  parseQRCodeMargin,
  parseQRCodeSize,
} from '../../../../../types/qrcode';
import type { QRCodeOptions as QRCodeOptionsType } from '../../../../../types/qrcode';

type ColorOptionKey = 'foregroundColor' | 'backgroundColor';

export const normalizeHexColor = (value: string): string | null => {
  const trimmed = value.trim();
  const match = trimmed.match(/^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (!match) return null;

  const digits = match[1].toLowerCase();
  if (digits.length === 3) {
    return `#${digits[0]}${digits[0]}${digits[1]}${digits[1]}${digits[2]}${digits[2]}`;
  }
  return `#${digits}`;
};

interface QRCodeOptionsProps {
  options: QRCodeOptionsType;
  onChange: (options: QRCodeOptionsType) => void;
}

export const QRCodeOptions: React.FC<QRCodeOptionsProps> = ({ options, onChange }) => {
  const { t } = useTranslation();
  const [editingColor, setEditingColor] = useState<ColorOptionKey | null>(null);
  const [colorDraft, setColorDraft] = useState('');

  const handleChange = <K extends keyof QRCodeOptionsType>(key: K, value: QRCodeOptionsType[K]) => {
    onChange({ ...options, [key]: value });
  };

  const handleColorPickerChange = (key: ColorOptionKey, value: string) => {
    if (editingColor === key) {
      setEditingColor(null);
    }
    handleChange(key, value);
  };

  const handleColorTextFocus = (key: ColorOptionKey) => {
    setEditingColor(key);
    setColorDraft(options[key]);
  };

  const handleColorTextChange = (key: ColorOptionKey, value: string) => {
    setEditingColor(key);
    setColorDraft(value);
    const normalized = normalizeHexColor(value);
    if (normalized) {
      handleChange(key, normalized);
    }
  };

  const handleColorTextBlur = () => {
    setEditingColor(null);
  };

  const handleColorTextKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      setEditingColor(null);
    }
  };

  const safeForegroundColor = normalizeHexColor(options.foregroundColor) ?? DEFAULT_QRCODE_OPTIONS.foregroundColor;
  const safeBackgroundColor = normalizeHexColor(options.backgroundColor) ?? DEFAULT_QRCODE_OPTIONS.backgroundColor;

  return (
    <div className="space-y-3">
      {/* 尺寸 */}
      <div className="flex items-center gap-2">
        <label className="text-sm nb-text-secondary w-16">{t('tools.qrcodeGenerator.size')}:</label>
        <select
          value={options.size}
          onChange={e => handleChange('size', parseQRCodeSize(e.target.value, options.size))}
          className="nb-input flex-1 text-sm"
        >
          {QR_CODE_SIZES.map(size => (
            <option key={size} value={size}>{size} x {size}</option>
          ))}
        </select>
      </div>

      {/* 边距 */}
      <div className="flex items-center gap-2">
        <label className="text-sm nb-text-secondary w-16">{t('tools.qrcodeGenerator.margin')}:</label>
        <select
          value={options.margin}
          onChange={e => handleChange('margin', parseQRCodeMargin(e.target.value, options.margin))}
          className="nb-input flex-1 text-sm"
        >
          {Array.from(
            { length: QR_CODE_MARGIN_RANGE.max - QR_CODE_MARGIN_RANGE.min + 1 },
            (_, index) => QR_CODE_MARGIN_RANGE.min + index
          ).map(m => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>

      {/* 纠错级别 */}
      <div className="flex items-center gap-2">
        <label className="text-sm nb-text-secondary w-16">
          {t('tools.qrcodeGenerator.errorCorrection')}:
        </label>
        <select
          value={options.errorCorrectionLevel}
          onChange={e => handleChange('errorCorrectionLevel', e.target.value as 'L' | 'M' | 'Q' | 'H')}
          className="nb-input flex-1 text-sm"
        >
          <option value="L">{t('tools.qrcodeGenerator.errorCorrectionLevels.L')}</option>
          <option value="M">{t('tools.qrcodeGenerator.errorCorrectionLevels.M')}</option>
          <option value="Q">{t('tools.qrcodeGenerator.errorCorrectionLevels.Q')}</option>
          <option value="H">{t('tools.qrcodeGenerator.errorCorrectionLevels.H')}</option>
        </select>
      </div>

      {/* 前景色 */}
      <div className="flex items-center gap-2">
        <label className="text-sm nb-text-secondary w-16">
          {t('tools.qrcodeGenerator.foregroundColor')}:
        </label>
        <div className="flex-1 flex items-center gap-2">
          <input
            type="color"
            value={safeForegroundColor}
            onChange={e => handleColorPickerChange('foregroundColor', e.target.value)}
            className="w-8 h-8 rounded cursor-pointer nb-border"
          />
          <input
            type="text"
            value={editingColor === 'foregroundColor' ? colorDraft : options.foregroundColor}
            onFocus={() => handleColorTextFocus('foregroundColor')}
            onChange={e => handleColorTextChange('foregroundColor', e.target.value)}
            onBlur={handleColorTextBlur}
            onKeyDown={handleColorTextKeyDown}
            className="nb-input flex-1 text-sm"
          />
        </div>
      </div>

      {/* 背景色 */}
      <div className="flex items-center gap-2">
        <label className="text-sm nb-text-secondary w-16">
          {t('tools.qrcodeGenerator.backgroundColor')}:
        </label>
        <div className="flex-1 flex items-center gap-2">
          <input
            type="color"
            value={safeBackgroundColor}
            onChange={e => handleColorPickerChange('backgroundColor', e.target.value)}
            className="w-8 h-8 rounded cursor-pointer nb-border"
          />
          <input
            type="text"
            value={editingColor === 'backgroundColor' ? colorDraft : options.backgroundColor}
            onFocus={() => handleColorTextFocus('backgroundColor')}
            onChange={e => handleColorTextChange('backgroundColor', e.target.value)}
            onBlur={handleColorTextBlur}
            onKeyDown={handleColorTextKeyDown}
            className="nb-input flex-1 text-sm"
          />
        </div>
      </div>
    </div>
  );
};
