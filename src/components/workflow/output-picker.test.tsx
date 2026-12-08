import { describe, it, expect, vi, beforeAll } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { OutputPicker } from './output-picker';
import { offeredOutputs } from '@/lib/workflow-outputs';

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const OUTPUTS = offeredOutputs(
  [{ type: 'PostInvoice', capture: ['reference'] }, { type: 'Lookup', capture: ['total'] }, {}],
  2
);

function Field({ outputs = OUTPUTS, withInput = true, initial = '' }: { outputs?: typeof OUTPUTS; withInput?: boolean; initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      {withInput && <input aria-label="Url" id="url" value={value} onChange={(e) => setValue(e.target.value)} />}
      <OutputPicker inputId="url" label="Url" place="action 3" outputs={outputs} value={value} onChange={setValue} />
      {!withInput && <output data-testid="value">{value}</output>}
    </>
  );
}

async function pick(option: string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Insert an earlier output into Url in action 3' }), { key: 'ArrowDown' });
  const item = await within(await screen.findByRole('listbox')).findByRole('option', { name: option });
  fireEvent.keyDown(item, { key: 'Enter' });
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
}

describe('the output picker', () => {
  it('draws nothing when there is nothing to offer', () => {
    render(<Field outputs={[]} />);
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('lists each name it is given as the text it inserts', async () => {
    render(<Field />);
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Insert an earlier output into Url in action 3' }), { key: 'ArrowDown' });
    const options = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual([
      'Action 1, PostInvoice: {{actions.0.reference}}',
      'Action 2, Lookup: {{actions.1.total}}',
    ]);
  });

  it('inserts at the caret of the input', async () => {
    render(<Field initial="Order !" />);
    (screen.getByLabelText('Url') as HTMLInputElement).setSelectionRange(6, 6);

    await pick('Action 1, PostInvoice: {{actions.0.reference}}');

    expect(screen.getByLabelText('Url')).toHaveValue('Order {{actions.0.reference}}!');
  });

  it('replaces the selected text', async () => {
    render(<Field initial="Order NUMBER here" />);
    (screen.getByLabelText('Url') as HTMLInputElement).setSelectionRange(6, 12);

    await pick('Action 2, Lookup: {{actions.1.total}}');

    expect(screen.getByLabelText('Url')).toHaveValue('Order {{actions.1.total}} here');
  });

  it('puts it on the end when the input is not on the page to ask for a caret', async () => {
    render(<Field withInput={false} initial="Order " />);

    await pick('Action 1, PostInvoice: {{actions.0.reference}}');

    expect(screen.getByTestId('value')).toHaveTextContent('Order {{actions.0.reference}}');
  });

  it('hands the new value to the caller once', async () => {
    const onChange = vi.fn();
    render(<OutputPicker inputId="none" label="Url" place="action 3" outputs={OUTPUTS} value="x" onChange={onChange} />);
    await pick('Action 2, Lookup: {{actions.1.total}}');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('x{{actions.1.total}}');
  });
});
