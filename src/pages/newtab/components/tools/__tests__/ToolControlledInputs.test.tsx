import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ColorConverterTool } from '../ColorConverterTool';
import { NumberBaseTool } from '../NumberBaseTool';
import { QRCodeOptions } from '../qrcode/QRCodeOptions';
import { TimestampConverterTool } from '../TimestampConverterTool';
import { DEFAULT_QRCODE_OPTIONS, type QRCodeOptions as QRCodeOptionsType } from '../../../../../types/qrcode';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('../../../../../hooks/useCopyToClipboard', () => ({
  useCopyToClipboard: () => ({
    copy: vi.fn(),
  }),
}));

const QRCodeOptionsHarness: React.FC = () => {
  const [options, setOptions] = useState<QRCodeOptionsType>(DEFAULT_QRCODE_OPTIONS);
  return <QRCodeOptions options={options} onChange={setOptions} />;
};

describe('Tool controlled inputs editing behavior', () => {
  afterEach(() => {
    cleanup();
  });

  it('allows backspacing and replacing HEX, RGB, HSL, and RGBA inputs in ColorConverterTool without snap-back', () => {
    render(<ColorConverterTool isExpanded onToggleExpand={vi.fn()} />);

    const [hexInput, rgbInput, hslInput, rgbaInput] = screen.getAllByRole('textbox');

    // HEX: 退格经过 4 位与 3 位时不会被展开改写，可彻底清空并输入 6 位新色值
    expect(hexInput).toHaveValue('#3b82f6');
    fireEvent.focus(hexInput);
    fireEvent.change(hexInput, { target: { value: '#3b82' } });
    expect(hexInput).toHaveValue('#3b82');
    fireEvent.change(hexInput, { target: { value: '' } });
    expect(hexInput).toHaveValue('');
    fireEvent.change(hexInput, { target: { value: '#ff0' } });
    expect(hexInput).toHaveValue('#ff0');
    fireEvent.change(hexInput, { target: { value: '#ff0000' } });
    fireEvent.blur(hexInput);
    expect(hexInput).toHaveValue('#ff0000');
    expect(rgbInput).toHaveValue('255, 0, 0');

    // RGB: 支持清空及输入中间态
    fireEvent.focus(rgbInput);
    fireEvent.change(rgbInput, { target: { value: '255, 0, ' } });
    expect(rgbInput).toHaveValue('255, 0, ');
    fireEvent.change(rgbInput, { target: { value: '' } });
    expect(rgbInput).toHaveValue('');
    fireEvent.change(rgbInput, { target: { value: '10, 20, 30' } });
    fireEvent.blur(rgbInput);
    expect(rgbInput).toHaveValue('10, 20, 30');

    // HSL: 可删掉末尾 % 且不会立刻被补回
    fireEvent.focus(hslInput);
    const currentHsl = (hslInput as HTMLInputElement).value;
    const withoutTrailingPercent = currentHsl.slice(0, -1);
    fireEvent.change(hslInput, { target: { value: withoutTrailingPercent } });
    expect(hslInput).toHaveValue(withoutTrailingPercent);
    fireEvent.change(hslInput, { target: { value: '' } });
    expect(hslInput).toHaveValue('');
    fireEvent.change(hslInput, { target: { value: '120, 50%, 50%' } });
    fireEvent.blur(hslInput);
    expect(hslInput).toHaveValue('120, 50%, 50%');

    // RGBA: 可输入小数透明度的中间态 "0."
    fireEvent.focus(rgbaInput);
    fireEvent.change(rgbaInput, { target: { value: '10, 20, 30, 0.' } });
    expect(rgbaInput).toHaveValue('10, 20, 30, 0.');
    fireEvent.change(rgbaInput, { target: { value: '10, 20, 30, 0.5' } });
    fireEvent.blur(rgbaInput);
    expect(rgbaInput).toHaveValue('10, 20, 30, 0.5');
    expect(hexInput).toHaveValue('#0a141e80');
  });

  it('preserves user input on invalid characters and lowercase hex in NumberBaseTool', () => {
    render(<NumberBaseTool isExpanded onToggleExpand={vi.fn()} />);

    const [binInput, octInput, decInput, hexInput] = screen.getAllByRole('textbox');

    // 十进制输入非法字符时保留当前草稿并提示错误，删掉非法字符即可恢复转换
    fireEvent.focus(decInput);
    fireEvent.change(decInput, { target: { value: '255' } });
    expect(hexInput).toHaveValue('FF');

    fireEvent.change(decInput, { target: { value: '255a' } });
    expect(decInput).toHaveValue('255a');
    expect(screen.getByText('tools.numberBase.invalidInput')).toBeInTheDocument();

    fireEvent.change(decInput, { target: { value: '255' } });
    expect(binInput).toHaveValue('11111111');
    expect(octInput).toHaveValue('377');
    expect(hexInput).toHaveValue('FF');

    // 十六进制编辑态保留小写，失焦后归一化为大写
    fireEvent.focus(hexInput);
    fireEvent.change(hexInput, { target: { value: 'ff' } });
    expect(hexInput).toHaveValue('ff');
    expect(decInput).toHaveValue('255');
    fireEvent.blur(hexInput);
    expect(hexInput).toHaveValue('FF');
  });

  it('keeps QRCodeOptions color picker valid while editing or clearing text color input', () => {
    const { container } = render(<QRCodeOptionsHarness />);

    const textInputs = screen.getAllByRole('textbox');
    const colorInputs = Array.from(container.querySelectorAll('input[type="color"]')) as HTMLInputElement[];
    const fgTextInput = textInputs[0];
    const fgColorPicker = colorInputs[0];

    expect(fgTextInput).toHaveValue('#000000');
    expect(fgColorPicker.value).toBe('#000000');

    fireEvent.focus(fgTextInput);
    fireEvent.change(fgTextInput, { target: { value: '' } });
    expect(fgTextInput).toHaveValue('');
    expect(fgColorPicker.value).toBe('#000000');

    // 清空失焦后恢复有效色值
    fireEvent.blur(fgTextInput);
    expect(fgTextInput).toHaveValue('#000000');

    // 支持输入 3 位简写并在失焦后归一化为 6 位色值
    fireEvent.focus(fgTextInput);
    fireEvent.change(fgTextInput, { target: { value: '#f0a' } });
    expect(fgTextInput).toHaveValue('#f0a');
    expect(fgColorPicker.value).toBe('#ff00aa');
    fireEvent.blur(fgTextInput);
    expect(fgTextInput).toHaveValue('#ff00aa');
  });

  it('allows clearing TimestampConverterTool date input temporarily and restores on blur', () => {
    const { container } = render(<TimestampConverterTool isExpanded onToggleExpand={vi.fn()} />);

    const dateInput = container.querySelector('input[type="date"]') as HTMLInputElement;
    const initialDate = dateInput.value;
    expect(initialDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    fireEvent.change(dateInput, { target: { value: '' } });
    expect(dateInput.value).toBe('');

    fireEvent.blur(dateInput);
    expect(dateInput.value).toBe(initialDate);
  });
});
