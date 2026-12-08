import { describe, it, expect, vi, beforeAll } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { WorkflowActionMetadata, WorkflowCompensation } from '@/types/workflow';
import { offeredOutputs } from '@/lib/workflow-outputs';
import { UndoForm } from './undo-form';

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
});

const CATALOG: WorkflowActionMetadata[] = [
  {
    type: 'Webhook',
    description: 'Send HTTP POST requests to external webhooks, signed when a Secret is set',
    requiredParameters: ['Url'],
    exampleConfiguration:
      '{"Type":"Webhook","Parameters":{"Url":"https://example.com/webhook","Secret":"a shared secret, optional"}}',
  },
  { type: 'VoidInvoice', description: 'Void an invoice', requiredParameters: ['InvoiceId'], exampleConfiguration: '{}' },
  { type: 'Conditional', description: '', requiredParameters: ['Condition'], exampleConfiguration: '{}' },
];

function Harness({
  initial,
  seen,
  outputs = [],
}: {
  initial: WorkflowCompensation | null;
  seen: (value: WorkflowCompensation | null) => void;
  outputs?: ReturnType<typeof offeredOutputs>;
}) {
  const [value, setValue] = useState(initial);
  return (
    <UndoForm
      id="action-0"
      catalog={CATALOG}
      credentialParts={['secret']}
      outputs={outputs}
      value={value}
      onChange={(next) => {
        setValue(next);
        seen(next);
      }}
    />
  );
}

async function chooseKind(option: string) {
  fireEvent.keyDown(screen.getByRole('combobox', { name: 'Undo action kind' }), { key: 'ArrowDown' });
  const item = await within(await screen.findByRole('listbox')).findByRole('option', { name: option });
  fireEvent.keyDown(item, { key: 'Enter' });
  await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
}

describe('the undo form', () => {
  it('says nothing undoes an action until one is added', () => {
    render(<Harness initial={null} seen={vi.fn()} />);
    expect(screen.getByText('Nothing undoes this action.')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Undo' })).not.toBeInTheDocument();
  });

  it('adds an undo of a kind from the catalog, with that kind own parameters', async () => {
    const seen = vi.fn();
    render(<Harness initial={null} seen={seen} />);

    fireEvent.click(screen.getByRole('button', { name: 'Add an undo' }));
    await chooseKind('VoidInvoice');
    fireEvent.change(screen.getByLabelText(/^InvoiceId/), { target: { value: 'INV-7' } });

    expect(seen).toHaveBeenLastCalledWith({ type: 'VoidInvoice', parameters: { InvoiceId: 'INV-7' } });
  });

  it('lists the catalog kinds but not a Conditional, which the API refuses as an undo', async () => {
    render(<Harness initial={{ type: '', parameters: {} }} seen={vi.fn()} />);
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Undo action kind' }), { key: 'ArrowDown' });

    const options = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Webhook', 'VoidInvoice']);
  });

  it('takes the undo away with null', () => {
    const seen = vi.fn();
    render(<Harness initial={{ type: 'VoidInvoice', parameters: { InvoiceId: 'INV-7' } }} seen={seen} />);

    fireEvent.click(screen.getByRole('button', { name: 'Remove the undo' }));

    expect(seen).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole('button', { name: 'Add an undo' })).toBeInTheDocument();
  });

  it('offers the outputs it is given in each parameter, as the text they insert', async () => {
    const outputs = offeredOutputs([{ capture: ['reference'] }, { capture: ['total'] }], 1, true);
    render(<Harness initial={{ type: 'VoidInvoice', parameters: { InvoiceId: '' } }} seen={vi.fn()} outputs={outputs} />);

    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Insert an earlier output into InvoiceId' }), {
      key: 'ArrowDown',
    });
    const options = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['{{actions.0.reference}}', '{{actions.1.total}}']);
  });

  describe('a stored secret', () => {
    const stored: WorkflowCompensation = {
      type: 'Webhook',
      parameters: { Url: 'https://undo.example/hook' },
      secretSet: true,
    };

    it('shows as set, with the input empty and masked', () => {
      render(<Harness initial={stored} seen={vi.fn()} />);

      const secret = screen.getByLabelText(/^Secret/);
      expect(secret).toHaveValue('');
      expect(secret).toHaveAttribute('type', 'password');
      expect(screen.getByText('Set')).toBeInTheDocument();
      expect(screen.getByText(/Leave this blank to keep it/)).toBeInTheDocument();
    });

    it('is not drawn as set when the API reports none', () => {
      render(<Harness initial={{ type: 'Webhook', parameters: { Url: 'https://undo.example/hook' } }} seen={vi.fn()} />);

      expect(screen.queryByText('Set')).not.toBeInTheDocument();
      expect(screen.getByText(/never shown again/)).toBeInTheDocument();
    });

    it('stays set while another parameter is edited, and the blank input sends no Secret', () => {
      const seen = vi.fn();
      render(<Harness initial={stored} seen={seen} />);

      fireEvent.change(screen.getByLabelText(/^Url/), { target: { value: 'https://undo.example/other' } });

      const last = seen.mock.lastCall![0] as WorkflowCompensation;
      expect(last.secretSet).toBe(true);
      expect(last.parameters).toEqual({ Url: 'https://undo.example/other' });
      expect(last.parameters).not.toHaveProperty('Secret');
    });

    it('is replaced by typing a new one, which goes in the parameters', () => {
      const seen = vi.fn();
      render(<Harness initial={stored} seen={seen} />);

      fireEvent.change(screen.getByLabelText(/^Secret/), { target: { value: 'fresh-s3cret' } });

      const last = seen.mock.lastCall![0] as WorkflowCompensation;
      expect(last.parameters.Secret).toBe('fresh-s3cret');
    });

    it('goes when the kind changes, because the API keeps one only for the same kind', async () => {
      const seen = vi.fn();
      render(<Harness initial={stored} seen={seen} />);

      await chooseKind('VoidInvoice');

      const last = seen.mock.lastCall![0] as WorkflowCompensation;
      expect(last).toEqual({ type: 'VoidInvoice', parameters: { InvoiceId: '' } });
      expect(last).not.toHaveProperty('secretSet');
      expect(screen.queryByText('Set')).not.toBeInTheDocument();
    });
  });
});
