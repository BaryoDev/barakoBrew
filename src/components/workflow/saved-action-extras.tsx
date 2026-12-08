import type { WorkflowAction } from '@/types/workflow';

/**
 * What a saved action keeps and what undoes it, as the API returned it. An API before contract 8
 * sends neither, so nothing is drawn. A stored undo secret is said to be set and never shown.
 */
export function SavedActionExtras({ action }: { action: WorkflowAction }) {
  const kept = action.capture ?? [];
  const undo = action.compensate;
  if (kept.length === 0 && !undo) return null;

  return (
    <div className="text-muted-foreground mt-1.5 space-y-0.5 font-mono text-xs">
      {kept.length > 0 && <p>Kept outputs: {kept.join(', ')}</p>}
      {undo && (
        <>
          <p>Undo: {undo.type}</p>
          {Object.entries(undo.parameters).map(([key, value]) => (
            <p key={key} className="truncate pl-3">
              {key}: {value}
            </p>
          ))}
          {undo.secretSet && <p className="pl-3">Secret: set, not shown</p>}
        </>
      )}
    </div>
  );
}
