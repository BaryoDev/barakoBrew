'use client';

import { useState } from 'react';
import { captureProblem, MAX_CAPTURED } from '@/lib/workflow-outputs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { IconPlus, IconTrash } from '@/components/icons';

/**
 * The outputs an action keeps, by name. A later action reads one as `{{actions.N.name}}`, N being
 * this action's position counted from zero, and only a name listed here can be read.
 *
 * A name the API would refuse is refused here, before it is added, with the API's own words, so the
 * list a save sends is always one the API accepts as written.
 */
export function CaptureList({
  id,
  position,
  capture,
  onChange,
}: {
  id: string;
  /** Where the action runs, from zero, for the example the hint gives. */
  position: number;
  capture: readonly string[];
  onChange: (capture: string[]) => void;
}) {
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const add = () => {
    if (name === '') return;
    const refused = captureProblem(name, capture);
    setProblem(refused);
    if (refused) return;
    onChange([...capture, name]);
    setName('');
  };

  return (
    <div className="space-y-2">
      <Label htmlFor={`${id}-name`} className="text-xs">
        Outputs this action keeps
      </Label>
      <div className="flex items-center gap-2">
        <Input
          id={`${id}-name`}
          value={name}
          className="font-mono text-xs"
          aria-invalid={problem ? true : undefined}
          aria-describedby={`${id}-hint`}
          onChange={(e) => {
            setName(e.target.value);
            setProblem(null);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            add();
          }}
        />
        <Button type="button" variant="outline" size="sm" onClick={add} disabled={name === ''}>
          <IconPlus />
          Keep output
        </Button>
      </div>
      <p
        id={`${id}-hint`}
        role={problem ? 'alert' : undefined}
        className={problem ? 'text-destructive text-xs' : 'text-muted-foreground text-xs'}
      >
        {problem ??
          `Letters, digits and underscores. Up to ${MAX_CAPTURED}. Later actions read one as {{actions.${position}.name}}.`}
      </p>
      {capture.length > 0 && (
        <ul aria-label="Kept outputs" className="flex flex-wrap gap-2">
          {capture.map((kept) => (
            <li
              key={kept}
              className="bg-secondary flex items-center gap-1 rounded-md py-0.5 pr-0.5 pl-2 font-mono text-xs"
            >
              {kept}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-6"
                aria-label={`Stop keeping ${kept}`}
                onClick={() => onChange(capture.filter((n) => n !== kept))}
              >
                <IconTrash className="size-3" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
