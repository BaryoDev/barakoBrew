import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SavedActionExtras } from './saved-action-extras';

describe('what a saved action keeps and what undoes it', () => {
  it('lists the kept outputs and the undo, and says a stored secret is set without showing it', () => {
    const { container } = render(
      <SavedActionExtras
        action={{
          type: 'PostInvoice',
          parameters: {},
          capture: ['invoiceId', 'total'],
          compensate: { type: 'VoidInvoice', parameters: { InvoiceId: '{{actions.0.invoiceId}}' }, secretSet: true },
        }}
      />
    );

    expect(screen.getByText('Kept outputs: invoiceId, total')).toBeInTheDocument();
    expect(screen.getByText('Undo: VoidInvoice')).toBeInTheDocument();
    expect(screen.getByText('InvoiceId: {{actions.0.invoiceId}}')).toBeInTheDocument();
    expect(screen.getByText('Secret: set, not shown')).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/s3cret/i);
  });

  it('draws nothing for an action from an API that sends neither', () => {
    const { container } = render(<SavedActionExtras action={{ type: 'Webhook', parameters: { Url: 'https://a.example' } }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('draws nothing for an empty capture list and a null undo', () => {
    const { container } = render(<SavedActionExtras action={{ type: 'Webhook', parameters: {}, capture: [], compensate: null }} />);
    expect(container).toBeEmptyDOMElement();
  });
});
