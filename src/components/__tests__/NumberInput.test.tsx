import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NumberInput, NumberInputProps } from '../NumberInput';

interface HarnessProps extends Omit<NumberInputProps, 'value' | 'onChange'> {
  initialValue: number;
  onValueChange?: (value: number) => void;
}

const NumberInputHarness: React.FC<HarnessProps> = ({
  initialValue,
  onValueChange,
  ...props
}) => {
  const [value, setValue] = useState(initialValue);

  return (
    <div>
      <NumberInput
        {...props}
        value={value}
        onChange={(nextValue) => {
          setValue(nextValue);
          onValueChange?.(nextValue);
        }}
      />
      <output data-testid="committed-value">{value}</output>
      <button type="button" onClick={() => setValue(128)}>
        external-update
      </button>
    </div>
  );
};

describe('NumberInput', () => {
  afterEach(() => {
    cleanup();
  });

  it('allows clearing the default value completely and typing a new number', () => {
    const onValueChange = vi.fn();
    render(
      <NumberInputHarness
        initialValue={16}
        min={1}
        max={256}
        fallback={16}
        aria-label="length"
        onValueChange={onValueChange}
      />
    );

    const input = screen.getByRole('spinbutton', { name: 'length' });
    expect(input).toHaveValue('16');

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '1' } });
    expect(input).toHaveValue('1');

    fireEvent.change(input, { target: { value: '' } });
    expect(input).toHaveValue('');

    fireEvent.change(input, { target: { value: '3' } });
    expect(input).toHaveValue('3');

    fireEvent.change(input, { target: { value: '32' } });
    expect(input).toHaveValue('32');

    fireEvent.blur(input);
    expect(input).toHaveValue('32');
    expect(screen.getByTestId('committed-value')).toHaveTextContent('32');
    expect(onValueChange).toHaveBeenLastCalledWith(32);
  });

  it('restores the previous committed value when cleared and blurred without new digits', () => {
    render(
      <NumberInputHarness
        initialValue={16}
        min={1}
        max={256}
        fallback={16}
        aria-label="length"
      />
    );

    const input = screen.getByRole('spinbutton', { name: 'length' });

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '1' } });
    fireEvent.change(input, { target: { value: '' } });
    expect(input).toHaveValue('');

    fireEvent.blur(input);
    expect(input).toHaveValue('16');
    expect(screen.getByTestId('committed-value')).toHaveTextContent('16');
  });

  it('does not clamp intermediate digits below min while editing, then normalizes on blur', () => {
    render(
      <NumberInputHarness
        initialValue={16}
        min={10}
        max={60}
        aria-label="range"
      />
    );

    const input = screen.getByRole('spinbutton', { name: 'range' });

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.change(input, { target: { value: '3' } });
    expect(input).toHaveValue('3');

    fireEvent.change(input, { target: { value: '32' } });
    expect(input).toHaveValue('32');
    expect(screen.getByTestId('committed-value')).toHaveTextContent('32');

    fireEvent.change(input, { target: { value: '999' } });
    expect(input).toHaveValue('999');
    expect(screen.getByTestId('committed-value')).toHaveTextContent('60');

    fireEvent.blur(input);
    expect(input).toHaveValue('60');
  });

  it('supports negative numbers and lone minus sign while editing', () => {
    render(
      <NumberInputHarness
        initialValue={0}
        allowNegative
        fallback={0}
        aria-label="min-number"
      />
    );

    const input = screen.getByRole('spinbutton', { name: 'min-number' });

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.change(input, { target: { value: '-' } });
    expect(input).toHaveValue('-');

    fireEvent.change(input, { target: { value: '-15' } });
    expect(input).toHaveValue('-15');
    expect(screen.getByTestId('committed-value')).toHaveTextContent('-15');

    fireEvent.blur(input);
    expect(input).toHaveValue('-15');

    // 单独的 "-" 失焦时恢复到编辑前的值
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '-' } });
    fireEvent.blur(input);
    expect(input).toHaveValue('-15');

    // "-0" 归一化为 0
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '-0' } });
    fireEvent.blur(input);
    expect(input).toHaveValue('0');
    expect(screen.getByTestId('committed-value')).toHaveTextContent('0');
  });

  it('rejects non-numeric characters and minus signs when negative is disallowed', () => {
    render(
      <NumberInputHarness
        initialValue={16}
        min={1}
        max={100}
        aria-label="positive-only"
      />
    );

    const input = screen.getByRole('spinbutton', { name: 'positive-only' });

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '16a' } });
    expect(input).toHaveValue('16');

    fireEvent.change(input, { target: { value: '16.5' } });
    expect(input).toHaveValue('16');

    fireEvent.change(input, { target: { value: '-16' } });
    expect(input).toHaveValue('16');
  });

  it('supports allowEmpty mode for optional numeric inputs', () => {
    render(
      <NumberInputHarness
        initialValue={0}
        min={1}
        max={8192}
        allowEmpty
        emptyValue={0}
        aria-label="resize-width"
      />
    );

    const input = screen.getByRole('spinbutton', { name: 'resize-width' });
    expect(input).toHaveValue('');

    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '512' } });
    expect(input).toHaveValue('512');
    expect(screen.getByTestId('committed-value')).toHaveTextContent('512');

    fireEvent.change(input, { target: { value: '' } });
    expect(input).toHaveValue('');
    expect(screen.getByTestId('committed-value')).toHaveTextContent('0');

    fireEvent.blur(input);
    expect(input).toHaveValue('');
    expect(screen.getByTestId('committed-value')).toHaveTextContent('0');
  });

  it('syncs immediately when parent updates value externally', () => {
    render(
      <NumberInputHarness
        initialValue={16}
        min={1}
        max={256}
        aria-label="synced"
      />
    );

    const input = screen.getByRole('spinbutton', { name: 'synced' });
    expect(input).toHaveValue('16');

    fireEvent.click(screen.getByRole('button', { name: 'external-update' }));
    expect(input).toHaveValue('128');
  });

  it('steps values with ArrowUp and ArrowDown keys and commits on Enter', () => {
    render(
      <NumberInputHarness
        initialValue={16}
        min={1}
        max={20}
        aria-label="steppable"
      />
    );

    const input = screen.getByRole('spinbutton', { name: 'steppable' });

    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(input).toHaveValue('17');
    expect(screen.getByTestId('committed-value')).toHaveTextContent('17');

    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(input).toHaveValue('16');
    expect(screen.getByTestId('committed-value')).toHaveTextContent('16');

    fireEvent.change(input, { target: { value: '99' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(input).toHaveValue('20');
    expect(screen.getByTestId('committed-value')).toHaveTextContent('20');
  });
});
