import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { BarChart, MIN_SLOT_PX } from './bar-chart';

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

  it('reads out the value and its previous when a bar is hovered, with no hint a touch or keyboard reader cannot follow', () => {
    render(<BarChart points={[{ label: 'Dec 1', value: 5, previous: 10, previousLabel: 'Nov 24' }]} noun="visits" />);
    expect(screen.queryByText(/previous 10/)).toBeNull();
    fireEvent.mouseEnter(screen.getByTestId('bar-slot'));
    expect(screen.getByText('Dec 1: 5 visits, previous 10 (Nov 24)')).toBeInTheDocument();
    fireEvent.mouseLeave(screen.getByTestId('bar-chart'));
    expect(screen.queryByText(/previous 10/)).toBeNull();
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

  it('says nothing about hovering', () => {
    render(<BarChart points={[{ label: 'Dec 1', value: 5 }]} noun="visits" />);
    expect(screen.queryByText(/hover|tap/i)).toBeNull();
  });

  it('draws all-zero data as zero-height bars with no NaN', () => {
    const points = [1, 2, 3].map((d) => ({ label: `Dec ${d}`, value: 0, previous: 0 }));
    render(<BarChart points={points} noun="visits" />);
    for (const bar of [...screen.getAllByTestId('current-bar'), ...screen.getAllByTestId('previous-bar')]) {
      expect(bar.getAttribute('height')).toBe('0');
    }
    expect(screen.getByTestId('bar-chart').outerHTML).not.toMatch(/NaN|Infinity/);
    expect(screen.getByRole('img', { name: /highest 0 on Dec 1/ })).toBeInTheDocument();
  });

  it('draws a single point as one centred bar', () => {
    render(<BarChart points={[{ label: 'Dec 1', value: 7 }]} noun="visits" />);
    const bar = screen.getByTestId('current-bar');
    const width = Number(bar.getAttribute('width'));
    const x = Number(bar.getAttribute('x'));
    expect(width).toBeGreaterThan(0);
    expect(x + width / 2).toBeCloseTo(360, 5);
    expect(screen.getByRole('img', { name: /1 bar,/ })).toBeInTheDocument();
  });

  it('puts the previous bar on the left of its current bar, touching it, inside one slot', () => {
    render(<BarChart points={[{ label: 'Dec 1', value: 5, previous: 10 }, { label: 'Dec 2', value: 6, previous: 3 }]} noun="visits" />);
    const previous = screen.getAllByTestId('previous-bar').map((b) => Number(b.getAttribute('x')));
    const current = screen.getAllByTestId('current-bar').map((b) => Number(b.getAttribute('x')));
    for (let i = 0; i < 2; i++) {
      expect(previous[i]).toBeLessThan(current[i]);
      expect(current[i] - previous[i]).toBeLessThan(40);
    }
    expect(current[0]).toBeLessThan(previous[1]);
  });

  it('gives 90 bars a minimum width and lets the chart scroll sideways', () => {
    const points = Array.from({ length: 90 }, (_, i) => ({ label: `Day ${i + 1}`, value: i + 1, previous: 90 - i }));
    render(<BarChart points={points} noun="pageviews" />);
    expect(screen.getByTestId('bar-chart').style.minWidth).toBe(`${90 * MIN_SLOT_PX}px`);
    expect(MIN_SLOT_PX).toBeGreaterThanOrEqual(12);
    expect(screen.getAllByTestId('bar-slot')).toHaveLength(90);
    expect(within(screen.getByTestId('bar-table')).getAllByRole('row')).toHaveLength(91);
  });

  it('wraps the chart in a labelled region that a keyboard can focus and scroll', () => {
    render(<BarChart points={[{ label: 'Dec 1', value: 5 }]} noun="pageviews" />);
    const region = screen.getByRole('region', { name: 'Pageviews chart, scrolls sideways' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region.className).toMatch(/overflow-x-auto/);
    expect(within(region).getByTestId('bar-chart')).toBeInTheDocument();
  });
});
