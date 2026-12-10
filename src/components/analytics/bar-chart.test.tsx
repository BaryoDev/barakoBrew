import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { BarChart } from './bar-chart';

describe('BarChart', () => {
  it('draws nothing for no points', () => {
    const { container } = render(<BarChart points={[]} noun="pageviews" />);
    expect(container.firstChild).toBeNull();
  });

  it('draws no bar for zero and a full-height bar for the biggest value', () => {
    render(<BarChart points={[{ label: 'Dec 1', value: 0 }, { label: 'Dec 2', value: 4 }]} noun="visits" />);
    const bars = screen.getAllByTestId('current-bar');
    expect(bars.map((b) => b.getAttribute('height'))).toEqual(['0', expect.stringMatching(/^21[0-9.]*$/)]);
  });

  it('scales the current and previous bars on one axis', () => {
    render(
      <BarChart
        points={[{ label: 'Dec 1', value: 5, previous: 10 }]}
        noun="visits"
      />,
    );
    const previous = Number(screen.getByTestId('previous-bar').getAttribute('data-value'));
    const currentHeight = Number(screen.getByTestId('current-bar').getAttribute('height'));
    const previousHeight = Number(screen.getByTestId('previous-bar').getAttribute('height'));
    expect(previous).toBe(10);
    expect(previousHeight).toBeGreaterThan(currentHeight);
  });

  it('reads out the value and its previous when a bar is hovered', () => {
    render(<BarChart points={[{ label: 'Dec 1', value: 5, previous: 10, previousLabel: 'Nov 24' }]} noun="visits" />);
    expect(screen.getByText('Hover a bar')).toBeInTheDocument();
    fireEvent.mouseEnter(screen.getByTestId('bar-slot'));
    expect(screen.getByText('Dec 1: 5 visits, previous 10 (Nov 24)')).toBeInTheDocument();
    fireEvent.mouseLeave(screen.getByTestId('bar-chart'));
    expect(screen.getByText('Hover a bar')).toBeInTheDocument();
  });

  it('lists every bar in the table with its previous value', () => {
    render(
      <BarChart
        points={[
          { label: 'Dec 1', value: 5, previous: 10 },
          { label: 'Dec 2', value: 6 },
        ]}
        noun="visits"
      />,
    );
    const rows = within(screen.getByTestId('bar-table')).getAllByRole('row').slice(1);
    expect(rows.map((r) => within(r).getAllByRole('cell').map((c) => c.textContent))).toEqual([
      ['5', '10'],
      ['6', 'No data'],
    ]);
  });
});
