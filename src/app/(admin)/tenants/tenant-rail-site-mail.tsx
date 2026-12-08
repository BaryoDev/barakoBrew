'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SiteModeField } from '@/components/site/site-mode-section';
import type { TenantEmailState } from '@/hooks/use-tenant-email';
import type { TenantSiteState } from '@/hooks/use-tenant-site-mode';
import { SITE_MODE_FIELD, modeNote, multipleSiteEntriesNote } from '@/lib/site-mode';
import { ContentStatus } from '@/types/content';

/** The label every section of the rail carries. */
export const sectionLabel = 'text-muted-foreground text-xs font-semibold tracking-[0.04em] uppercase';

const mono = 'font-mono text-xs';

const linkClass = 'text-primary font-semibold underline-offset-2 hover:underline';

/** Said for a tenant other than the one the session is in, where the API would refuse the call. */
export const siteModeElsewhere = 'Only a session in this tenant can change the site mode. Switch to this tenant first.';
export const mailSenderElsewhere = 'Only a session in this tenant can change the mail sender. Switch to this tenant first.';

const READ_ONLY_REASON: Record<'forbidden' | 'no-type' | 'no-entry' | 'no-field' | 'loading', string> = {
  forbidden: 'You do not have permission to change the site mode.',
  'no-type': 'This tenant has no site type yet.',
  'no-entry': 'This tenant has no site entry yet.',
  'no-field': "This tenant's site type has no Mode field.",
  loading: 'Reading the site entry.',
};

/**
 * The tenant's site mode. For the tenant the session is in it is set by writing the mode to that
 * tenant's site entry. For any other tenant the API would refuse the read and the write, so nothing
 * is asked: the mode the tenants list reported is shown, with the reason it cannot be changed here.
 * Where the entry cannot be written the same list value is shown, with that reason.
 */
export function SiteModeBlock({
  inSession,
  listedMode,
  listedLabel,
  state,
  draft,
  onDraft,
}: {
  /** True when the tenant in the rail is the tenant the session is in. */
  inSession: boolean;
  /** The mode the tenants list reported for the tenant's published entry. */
  listedMode: string | null;
  /** The same, as shown: a dash when the list reported none. */
  listedLabel: string;
  state: TenantSiteState;
  /** The mode picked and not saved yet, or null. */
  draft: string | null;
  onDraft: (mode: string) => void;
}) {
  const labelId = 'tenant-site-mode-label';
  const hasModeField = state.kind === 'entry' && state.schema.fields.some((f) => f.name === SITE_MODE_FIELD);

  let body: React.ReactNode;
  if (inSession && state.kind === 'entry' && hasModeField) {
    body = (
      <div className="grid gap-2">
        <SiteModeField
          labelledBy={labelId}
          fill
          values={{ ...state.entry.data, [SITE_MODE_FIELD]: draft ?? state.entry.data[SITE_MODE_FIELD] }}
          set={(_, value) => onDraft(String(value))}
          schema={state.schema}
          published={state.entry.status === ContentStatus.Published}
          sharePointer="Outsiders get in with a site share key. Make one in Share links on the Site settings page."
        />
        {state.stored > 1 && <p className="text-warning text-xs">{multipleSiteEntriesNote(state.stored)}</p>}
        {state.entry.status !== ContentStatus.Published && (
          <p className="text-muted-foreground text-xs">
            This entry is a draft, and the table shows the mode of published entries only.
          </p>
        )}
        <p className="text-muted-foreground text-xs">
          The holding page and share links are in{' '}
          <Link href="/site" className={linkClass}>
            Site settings
          </Link>
          .
        </p>
      </div>
    );
  } else {
    const reason = !inSession
      ? siteModeElsewhere
      : state.kind === 'entry'
        ? READ_ONLY_REASON['no-field']
        : state.kind === 'error'
          ? null
          : READ_ONLY_REASON[state.kind];
    const note = listedMode ? modeNote(listedMode) : 'This tenant has no site mode yet.';
    body = (
      <div className="grid gap-1.5">
        <div className="flex items-center gap-2">
          <span className={mono} data-testid="site-mode">
            {listedLabel}
          </span>
          {inSession && (
            <Link href="/site" className={`${linkClass} text-xs`}>
              Change in Site settings
            </Link>
          )}
        </div>
        {note && <p className="text-muted-foreground text-xs">{note}</p>}
        {inSession && state.kind === 'error' ? (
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
 * shown or sent from here. For the tenant the session is in, the card is left out where the API has
 * no such route or the caller may not use it. For any other tenant nothing is asked and the card
 * says why it cannot be changed here, so it is never taken for a tenant with no sender.
 */
export function MailSenderCard({
  inSession,
  state,
  failed,
  retry,
  value,
  onChange,
}: {
  /** True when the tenant in the rail is the tenant the session is in. */
  inSession: boolean;
  state: TenantEmailState | undefined;
  failed: boolean;
  retry: () => void;
  /** What the input holds: the draft, or the stored sender. */
  value: string;
  onChange: (value: string) => void;
}) {
  if (inSession && !state && !failed) return null;
  if (inSession && state?.kind === 'unavailable') return null;

  let body: React.ReactNode = null;
  if (!inSession) {
    body = <p className="text-muted-foreground text-xs">{mailSenderElsewhere}</p>;
  } else if (!state) {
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
          <Link href="/settings/email" className={linkClass}>
            Change the host default
          </Link>
        </p>
      </>
    );
  } else if (state.kind === 'ready') {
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
          Account mail (codes, resets) always uses the host sender. Only workflow emails use this one.
        </p>
      </div>
    </div>
  );
}
