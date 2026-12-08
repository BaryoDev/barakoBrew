'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SiteModeField } from '@/components/site/site-mode-section';
import { useCurrentTenant } from '@/hooks/use-tenants';
import type { TenantEmailState } from '@/hooks/use-tenant-email';
import type { TenantSiteState } from '@/hooks/use-tenant-site-mode';
import { SITE_MODE_FIELD, modeNote } from '@/lib/site-mode';
import { ContentStatus } from '@/types/content';

/** The label every section of the rail carries. */
export const sectionLabel = 'text-muted-foreground text-xs font-semibold tracking-[0.04em] uppercase';

const mono = 'font-mono text-xs';

const READ_ONLY_REASON: Record<'forbidden' | 'no-type' | 'no-entry' | 'no-field' | 'loading', string> = {
  forbidden: 'This session cannot change the site mode of this tenant.',
  'no-type': 'This tenant has no site type yet.',
  'no-entry': 'This tenant has no site entry yet.',
  'no-field': "This tenant's site type has no Mode field.",
  loading: 'Reading the site entry.',
};

/**
 * The tenant's site mode, set in the rail by writing the mode to that tenant's site entry. When the
 * entry cannot be written from here the mode the tenants list reported is shown as it was before,
 * with the reason.
 */
export function SiteModeBlock({
  handle,
  listedMode,
  listedLabel,
  state,
  draft,
  onDraft,
}: {
  handle: string;
  /** The mode the tenants list reported for the tenant's published entry. */
  listedMode: string | null;
  /** The same, as shown: a dash when the list reported none. */
  listedLabel: string;
  state: TenantSiteState;
  /** The mode picked and not saved yet, or null. */
  draft: string | null;
  onDraft: (mode: string) => void;
}) {
  const current = useCurrentTenant();
  const labelId = 'tenant-site-mode-label';

  const hasModeField = state.kind === 'entry' && state.schema.fields.some((f) => f.name === SITE_MODE_FIELD);

  let body: React.ReactNode;
  if (state.kind === 'entry' && hasModeField) {
    body = (
      <SiteModeField
        labelledBy={labelId}
        fill
        values={{ ...state.entry.data, [SITE_MODE_FIELD]: draft ?? state.entry.data[SITE_MODE_FIELD] }}
        set={(_, value) => onDraft(String(value))}
        schema={state.schema}
        published={state.entry.status === ContentStatus.Published}
        sharePointer="Outsiders get in with a site share key, made in the Site settings of this tenant."
      />
    );
  } else {
    const reason =
      state.kind === 'entry'
        ? READ_ONLY_REASON['no-field']
        : state.kind === 'error'
          ? null
          : READ_ONLY_REASON[state.kind];
    const note = modeNote(listedMode);
    body = (
      <div className="grid gap-1.5">
        <div className="flex items-center gap-2">
          <span className={mono} data-testid="site-mode">
            {listedLabel}
          </span>
          {current === handle && (
            <Link href="/site" className="text-primary text-xs font-semibold underline-offset-2 hover:underline">
              Change in Site settings
            </Link>
          )}
        </div>
        {note && <p className="text-muted-foreground text-xs">{note}</p>}
        {state.kind === 'error' ? (
          <p className="text-muted-foreground flex items-center gap-2 text-xs">
            The site entry could not be read.
            <Button type="button" variant="outline" size="xs" onClick={state.retry}>
              Try again
            </Button>
          </p>
        ) : (
          <p className="text-muted-foreground text-xs">{reason}</p>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-2">
      <span id={labelId} className={sectionLabel}>
        Site mode
      </span>
      {body}
    </div>
  );
}

/**
 * The tenant's own mail sender. It sets the address and nothing else: the API key is not read,
 * shown or sent from here. The card is left out where the API has no such route or the caller may
 * not use it.
 */
export function MailSenderCard({
  state,
  failed,
  retry,
  value,
  onChange,
}: {
  state: TenantEmailState | undefined;
  failed: boolean;
  retry: () => void;
  /** What the input holds: the draft, or the stored sender. */
  value: string;
  onChange: (value: string) => void;
}) {
  if (!state && !failed) return null;
  if (state?.kind === 'unavailable') return null;

  let body: React.ReactNode;
  if (!state) {
    body = (
      <p className="text-muted-foreground flex items-center gap-2 text-xs">
        The mail sender could not be read.
        <Button type="button" variant="outline" size="xs" onClick={retry}>
          Try again
        </Button>
      </p>
    );
  } else if (state.kind === 'default') {
    body = (
      <>
        <p className="text-[13px]">No override, the host default applies.</p>
        <p className="text-muted-foreground text-xs">
          The default tenant sends as the host does.{' '}
          <Link href="/settings/email" className="text-primary font-semibold underline-offset-2 hover:underline">
            Change the host default
          </Link>
        </p>
      </>
    );
  } else {
    body = (
      <>
        <div className="grid gap-1.5">
          <Label htmlFor="tenant-sender" className="text-xs">
            From address
          </Label>
          <Input
            id="tenant-sender"
            className={mono}
            value={value}
            placeholder="hello@example.com"
            autoComplete="off"
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
        {value.trim() === '' && <p className="text-muted-foreground text-xs">No override, the host default applies.</p>}
        <p className="text-muted-foreground text-xs">
          {state.settings.apiKeySet
            ? 'This tenant has its own mail key.'
            : 'This tenant has no mail key of its own, so the host sender stays in use.'}
        </p>
      </>
    );
  }

  return (
    <div className="grid gap-2">
      <span className={sectionLabel}>Mail sender</span>
      <div className="border-border grid gap-2 rounded-[10px] border p-3">
        {body}
        <p className="text-muted-foreground text-xs leading-normal">
          Account mail (codes, resets) always uses the host sender. Only site mail uses this one.
        </p>
      </div>
    </div>
  );
}
