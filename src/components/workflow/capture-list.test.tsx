import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { CaptureList } from './capture-list';

const NAME_MESSAGE = 'An output name is letters, digits and underscores, at most 64 characters';

function Harness({
  initial = [],
  onChange,
  onRemove,
}: {
  initial?: string[];
  onChange?: (c: string[]) => void;
  onRemove?: (name: string) => void;
}) {
  const [capture, setCapture] = useState<string[]>(initial);
  return (
    <CaptureList
      id="capture"
      position={2}
      capture={capture}
      onChange={(next) => {
        setCapture(next);
        onChange?.(next);
      }}
      onRemove={(name) => {
        setCapture((c) => c.filter((n) => n !== name));
        onRemove?.(name);
      }}
    />
  );
}

function type(name: string) {
  fireEvent.change(screen.getByLabelText(/Outputs this action keeps/), { target: { value: name } });
}

function keep(name: string) {
  type(name);
  fireEvent.click(screen.getByRole('button', { name: 'Keep output for action 3' }));
}

function kept() {
  const list = screen.queryByRole('list', { name: 'Kept outputs of action 3' });
  return list ? within(list).getAllByRole('listitem').map((li) => li.textContent) : [];
}

describe('the capture list', () => {
  it('adds a name, clears the input, and says how a later action reads it', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    // Mono, as a template variable is.
    expect(screen.getByText('{{actions.2.name}}')).toHaveClass('font-mono');

    keep('reference');

    expect(onChange).toHaveBeenCalledWith(['reference']);
    expect(kept()).toEqual(['reference']);
    expect(screen.getByLabelText(/Outputs this action keeps/)).toHaveValue('');
  });

  it('has nothing to add until a name is typed', () => {
    render(<Harness />);
    expect(screen.getByRole('button', { name: 'Keep output for action 3' })).toBeDisabled();
    type('a');
    expect(screen.getByRole('button', { name: 'Keep output for action 3' })).toBeEnabled();
  });

  it('refuses a name outside letters, digits and underscores, before it is added', () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);

    keep('order total');

    expect(screen.getByRole('alert')).toHaveTextContent(NAME_MESSAGE);
    expect(screen.getByLabelText(/Outputs this action keeps/)).toHaveAttribute('aria-invalid', 'true');
    expect(onChange).not.toHaveBeenCalled();
    expect(kept()).toEqual([]);
  });

  it('takes 64 characters and refuses 65', () => {
    render(<Harness />);
    keep('a'.repeat(65));
    expect(screen.getByRole('alert')).toHaveTextContent(NAME_MESSAGE);
    expect(kept()).toEqual([]);

    keep('a'.repeat(64));
    expect(kept()).toEqual(['a'.repeat(64)]);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('refuses a repeat, and takes the same letters in another case', () => {
    render(<Harness />);
    keep('total');
    keep('total');
    expect(screen.getByRole('alert')).toHaveTextContent("'total' is listed twice");
    expect(kept()).toEqual(['total']);

    keep('Total');
    expect(kept()).toEqual(['total', 'Total']);
  });

  it('takes a twentieth name and refuses a twenty-first', () => {
    const nineteen = Array.from({ length: 19 }, (_, i) => `n${i}`);
    render(<Harness initial={nineteen} />);

    keep('n19');
    expect(kept()).toHaveLength(20);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    keep('n20');
    expect(screen.getByRole('alert')).toHaveTextContent('An action keeps at most 20 outputs');
    expect(kept()).toHaveLength(20);
    expect(kept()).not.toContain('n20');
  });

  it('clears the refusal when the name is edited', () => {
    render(<Harness />);
    keep('bad name');
    expect(screen.getByRole('alert')).toBeInTheDocument();
    type('good_name');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('adds on Enter, and asks the caller to remove a name', () => {
    const onRemove = vi.fn();
    render(<Harness initial={['a', 'b']} onRemove={onRemove} />);
    type('c');
    fireEvent.keyDown(screen.getByLabelText(/Outputs this action keeps/), { key: 'Enter' });
    expect(kept()).toEqual(['a', 'b', 'c']);

    fireEvent.click(screen.getByRole('button', { name: 'Stop keeping b in action 3' }));
    expect(onRemove).toHaveBeenCalledWith('b');
    expect(kept()).toEqual(['a', 'c']);
  });
});
