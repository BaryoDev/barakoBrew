'use client';

import { parameterFields } from '@/lib/workflow-parameters';
import { readsOutputs, type OfferedOutput } from '@/lib/workflow-outputs';
import type { WorkflowActionMetadata } from '@/types/workflow';
import { StatusBadge } from '@/components/patterns/status-badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { OutputPicker } from '@/components/workflow/output-picker';
import { RequestParameterField } from '@/components/workflow/request-parameter-field';

/** The parameter the API reports a stored value for, as `secretSet`. */
const SECRET_PARAMETER = 'Secret';

/**
 * The inputs for one action's parameters, shared by an action and by its undo.
 *
 * A credential is masked and never filled in. When the API says one is stored (`secretStored`),
 * the Secret input stays empty and says so, and leaving it empty keeps the stored one: a blank
 * optional parameter is not sent, which is how the API is told to keep it.
 *
 * A credential takes no output picker: a value an earlier action kept is not one to sign or
 * authorise with.
 */
export function ActionParameterFields({
  idPrefix,
  actionType,
  meta,
  parameters,
  credentialParts,
  outputs,
  secretStored = false,
  hidden,
  onParam,
}: {
  idPrefix: string;
  actionType: string;
  meta: WorkflowActionMetadata | undefined;
  parameters: Record<string, string>;
  credentialParts: readonly string[];
  /** What these inputs may read from earlier actions. Empty offers no picker. */
  outputs: OfferedOutput[];
  secretStored?: boolean;
  /** Parameters something else stands in for, such as an Email's template picker. */
  hidden?: (parameter: string) => boolean;
  onParam: (key: string, value: string) => void;
}) {
  return (
    <>
      {parameterFields(meta, parameters, credentialParts)
        .filter((field) => !hidden?.(field.name))
        .map((field) => {
          const id = `${idPrefix}-${field.name}`;
          if (actionType === 'Request' && field.name === 'Request')
            return (
              <RequestParameterField
                key={field.name}
                id={id}
                value={parameters[field.name] ?? ''}
                onChange={(value) => onParam(field.name, value)}
              />
            );
          const stored = secretStored && field.name === SECRET_PARAMETER;
          return (
            <div key={field.name} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor={id} className="text-xs">
                  {field.name}{' '}
                  {!field.required && (
                    <span className="text-muted-foreground font-normal">(optional)</span>
                  )}
                  {stored && <StatusBadge tone="success" className="ml-2">Set</StatusBadge>}
                </Label>
                {!field.secret && readsOutputs(actionType, field.name) && (
                  <OutputPicker
                    inputId={id}
                    label={field.name}
                    outputs={outputs}
                    value={parameters[field.name] ?? ''}
                    onChange={(value) => onParam(field.name, value)}
                  />
                )}
              </div>
              <Input
                id={id}
                type={field.secret ? 'password' : 'text'}
                autoComplete={field.secret ? 'new-password' : undefined}
                spellCheck={field.secret ? false : undefined}
                aria-describedby={field.secret ? `${id}-hint` : undefined}
                value={parameters[field.name] ?? ''}
                className="font-mono text-xs"
                onChange={(e) => onParam(field.name, e.target.value)}
              />
              {field.secret && (
                <p id={`${id}-hint`} className="text-muted-foreground text-xs">
                  {stored
                    ? 'Stored encrypted and not shown. Leave this blank to keep it, or type a new one to replace it.'
                    : 'Stored encrypted and never shown again, so keep a copy for the receiving end.'}
                </p>
              )}
            </div>
          );
        })}
    </>
  );
}
