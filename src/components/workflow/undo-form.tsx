'use client';

import { groupActions } from '@/lib/workflow-action-groups';
import type { OfferedOutput } from '@/lib/workflow-outputs';
import type { WorkflowActionMetadata, WorkflowCompensation } from '@/types/workflow';
import { Button } from '@/components/ui/button';
import { ActionKindSelect } from '@/components/workflow/action-kind-select';
import { ActionParameterFields } from '@/components/workflow/action-parameter-fields';
import { IconPlus, IconTrash } from '@/components/icons';

/** The API refuses a Conditional as an undo, because an undo is one action. */
const NOT_AN_UNDO = 'Conditional';

/**
 * What undoes an action when its run is rolled back: one action of any kind but a Conditional, with
 * its own parameters. It runs after the action it undoes, so it may read that action's outputs as
 * well as earlier ones (`outputs` says which).
 *
 * `value` is null when nothing undoes the action. Taking the undo away calls `onChange(null)`, which
 * the save sends as `compensate: null`. A stored undo secret arrives as `value.secretSet`: it is
 * shown as set and left blank, and leaving it blank keeps it.
 */
export function UndoForm({
  id,
  catalog,
  credentialParts,
  outputs,
  value,
  onChange,
}: {
  id: string;
  catalog: WorkflowActionMetadata[];
  credentialParts: readonly string[];
  outputs: OfferedOutput[];
  value: WorkflowCompensation | null;
  onChange: (value: WorkflowCompensation | null) => void;
}) {
  if (value === null) {
    return (
      <div className="flex items-center justify-between gap-2">
        <p className="text-muted-foreground text-xs">Nothing undoes this action.</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onChange({ type: '', parameters: {} })}
        >
          <IconPlus />
          Add an undo
        </Button>
      </div>
    );
  }

  const meta = catalog.find((a) => a.type === value.type);
  const kinds = groupActions(catalog.filter((a) => a.type !== NOT_AN_UNDO));

  // A new kind starts with its required parameters, and the stored secret goes: the API keeps one
  // only for the same kind, so a changed kind would be refused for it.
  const pick = (type: string) => {
    const required = catalog.find((a) => a.type === type)?.requiredParameters ?? [];
    onChange({ type, parameters: Object.fromEntries(required.map((p) => [p, ''])) });
  };

  return (
    <div role="group" aria-label="Undo" className="space-y-3 rounded-md border border-dashed p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium">Undo with</span>
        <div className="flex items-center gap-2">
          <ActionKindSelect
            groups={kinds}
            value={value.type}
            placeholder="Choose an action"
            label="Undo action kind"
            className="w-44"
            onPick={pick}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Remove the undo"
            onClick={() => onChange(null)}
          >
            <IconTrash className="size-3.5" />
          </Button>
        </div>
      </div>
      {meta?.description && <p className="text-muted-foreground text-xs">{meta.description}</p>}
      {value.type && (
        <ActionParameterFields
          idPrefix={`${id}-undo`}
          actionType={value.type}
          meta={meta}
          parameters={value.parameters}
          credentialParts={credentialParts}
          outputs={outputs}
          secretStored={value.secretSet === true}
          onParam={(key, text) =>
            onChange({ ...value, parameters: { ...value.parameters, [key]: text } })
          }
        />
      )}
    </div>
  );
}
