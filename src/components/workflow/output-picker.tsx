'use client';

import { insertToken, type OfferedOutput } from '@/lib/workflow-outputs';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

/**
 * Puts an earlier action's kept output into a parameter, as `{{actions.N.name}}`.
 *
 * It is offered only the names that action's capture list holds and that this input may read, so a
 * name that no run will fill is never one click away. With none to offer it draws nothing.
 *
 * The token goes in at the caret of the input it is for, over any selected text. An input that
 * reports no caret (or is not on the page) gets it on the end instead.
 */
export function OutputPicker({
  inputId,
  label,
  place,
  outputs,
  value,
  onChange,
}: {
  /** The id of the input the token goes into. */
  inputId: string;
  /** Names the input in the picker's accessible name, such as the parameter. */
  label: string;
  /** Which action the input is in, such as "action 2", so pickers on different actions differ by name. */
  place: string;
  outputs: OfferedOutput[];
  value: string;
  onChange: (value: string) => void;
}) {
  if (outputs.length === 0) return null;

  const pick = (token: string) => {
    const input = document.getElementById(inputId) as HTMLInputElement | null;
    const next = insertToken(value, token, input?.selectionStart ?? null, input?.selectionEnd ?? null);
    onChange(next.value);
    // After the picker has handed focus back to itself, so typing carries on where the token ended.
    setTimeout(() => {
      input?.focus();
      input?.setSelectionRange?.(next.caret, next.caret);
    }, 0);
  };

  return (
    <Select value="" onValueChange={pick}>
      <SelectTrigger size="sm" className="w-44" aria-label={`Insert an earlier output into ${label} in ${place}`}>
        <SelectValue placeholder="Insert an output" />
      </SelectTrigger>
      <SelectContent>
        {outputs.map((output) => (
          <SelectItem key={output.token} value={output.token} className="text-xs">
            {output.label.slice(0, output.label.length - output.token.length)}
            <span className="font-mono">{output.token}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
