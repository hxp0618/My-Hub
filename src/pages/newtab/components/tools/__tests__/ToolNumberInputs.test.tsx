import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RandomGeneratorTool } from '../RandomGeneratorTool';
import { LoremIpsumTool } from '../LoremIpsumTool';
import { SubscriptionForm } from '../subscription/SubscriptionForm';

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

describe('Tool numeric inputs editing behavior', () => {
  afterEach(() => {
    cleanup();
  });

  it('allows clearing RandomGeneratorTool string length from 16 and entering 32', () => {
    render(<RandomGeneratorTool isExpanded onToggleExpand={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'tools.randomGenerator.string' }));

    const inputs = screen.getAllByRole('spinbutton');
    const lengthInput = inputs[0];
    expect(lengthInput).toHaveValue('16');

    fireEvent.focus(lengthInput);
    fireEvent.change(lengthInput, { target: { value: '' } });
    expect(lengthInput).toHaveValue('');

    fireEvent.change(lengthInput, { target: { value: '32' } });
    fireEvent.blur(lengthInput);
    expect(lengthInput).toHaveValue('32');

    fireEvent.click(screen.getByRole('button', { name: 'tools.randomGenerator.generate' }));
    const codeElement = document.querySelector('code');
    expect(codeElement?.textContent).toHaveLength(32);
  });

  it('allows clearing and editing LoremIpsumTool count smoothly', () => {
    render(<LoremIpsumTool isExpanded onToggleExpand={vi.fn()} />);

    const countInput = screen.getByRole('spinbutton');
    expect(countInput).toHaveValue('3');

    fireEvent.focus(countInput);
    fireEvent.change(countInput, { target: { value: '' } });
    expect(countInput).toHaveValue('');

    fireEvent.change(countInput, { target: { value: '5' } });
    fireEvent.blur(countInput);
    expect(countInput).toHaveValue('5');
  });

  it('allows clearing and editing SubscriptionForm reminder days', () => {
    render(
      <SubscriptionForm
        defaultReminderDays={7}
        onSubmit={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    const reminderInput = screen.getByRole('spinbutton');
    expect(reminderInput).toHaveValue('7');

    fireEvent.focus(reminderInput);
    fireEvent.change(reminderInput, { target: { value: '' } });
    expect(reminderInput).toHaveValue('');

    fireEvent.change(reminderInput, { target: { value: '14' } });
    fireEvent.blur(reminderInput);
    expect(reminderInput).toHaveValue('14');
  });
});
