'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SiteModeField } from '@/components/site/site-mode-section';
import type { TenantEmailState } from '@/hooks/use-tenant-email';
import type { TenantSiteModeState, TenantSiteState } from '@/hooks/use-tenant-site-mode';
import { SITE_MODE_FIELD, modeNote, multipleSiteEntriesNote } from '@/lib/site-mode';
import { ContentStatus } from '@/types/content';
import type { ContentTypeDefinition } from '@/types/schema';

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
 * What the by-handle route knows about the site type: nothing but the mode. The control is drawn from
 * this, so it offers the three modes the route takes, and the API holds the tenant's own type to its
 * rules when the write comes.
 */
const BY_HANDLE_SCHEMA: ContentTypeDefinition = {
  name: 'site',
  displayName: 'Site',
  fields: [
    {
      name: SITE_MODE_FIELD,
      displayName: 'Mode',
      type: 'choice',
      isRequired: false,
      options: ['Live', 'Holding', 'Private'].map((value) => ({ value, label: value })),
    },
  ],
} as ContentTypeDefinition;

/** Said where the default tenant's mode is shown from the list: its by-handle route answers 400, so it is never asked. */
export const siteModeDefaultElsewhere = "The default tenant's site mode is set from a session in it.";

const BY_HANDLE_REASON: Record<'forbidden' | 'not-found' | 'no-entry' | 'multiple' | 'loading', string> = {
  forbidden: 'You do not have permission to change the site mode.',
  'not-found': 'This tenant was not found. It may have been erased.',
  'no-entry': 'This tenant has no site entry yet.',
  multiple: 'This tenant holds more than one published site entry. Leave one before its mode can be changed here.',
  loading: 'Reading the site mode.',
};

/**
 * The tenant's site mode. With a by-handle read (contract 17 and later) it is read and set for the
 * tenant the rail shows, whichever tenant the session is in. Without one, it is set for the tenant
 * the session is in by writing the mode to that tenant's site entry. For any other tenant the API
 * would refuse the read and the write, so nothing is asked: the mode the tenants list reported is
 * shown, with the reason it cannot be changed here. Where the mode cannot be written the same list
 * value is shown, with that reason.
 */
export function SiteModeBlock({
  inSession,
  listedMode,
  listedLabel,
  state,
  byHandle = null,
  defaultElsewhere = false,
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
  /** What the by-handle route answered, or null on an API that has none, where `state` is used. */
  byHandle?: TenantSiteModeState | null;
  /** The default tenant on an API with the by-handle routes, seen from another tenant's session. */
  defaultElsewhere?: boolean;
  /** The mode picked and not saved yet, or null. */
  draft: string | null;
  onDraft: (mode: string) => void;
}) {
  const labelId = 'tenant-site-mode-label';
  const hasModeField = state.kind === 'entry' && state.schema.fields.some((f) => f.name === SITE_MODE_FIELD);

  let body: React.ReactNode;
  if (byHandle?.kind === 'ready') {
    body = (
      <div className="grid gap-2">
        <SiteModeField
          labelledBy={labelId}
          fill
          values={{ [SITE_MODE_FIELD]: draft ?? byHandle.mode ?? '' }}
          set={(_, value) => onDraft(String(value))}
          schema={BY_HANDLE_SCHEMA}
          sharePointer={
            inSession
              ? 'Outsiders get in with a site share key. Make one in Share links on the Site settings page.'
              : 'Outsiders get in with a site share key. Make one in Share links on the Site settings page of this tenant.'
          }
        />
        {inSession && (
          <p className="text-muted-foreground text-xs">
            The holding page and share links are in{' '}
            <Link href="/site" className={linkClass}>
              Site settings
            </Link>
            .
          </p>
        )}
      </div>
    );
  } else if (byHandle) {
    const note = listedMode ? modeNote(listedMode) : 'This tenant has no site mode yet.';
    body = (
      <div className="grid gap-1.5">
        <span className={mono} data-testid="site-mode">
          {listedLabel}
        </span>
        {note && <p className="text-muted-foreground text-xs">{note}</p>}
        {byHandle.kind === 'error' ? (
          <p className="text-muted-foreground flex items-center gap-2 text-xs">
            The site mode could not be read.
            <Button type="button" variant="outline" size="xs" onClick={byHandle.retry}>
              Try again
            </Button>
          </p>
        ) : (
          <p className="text-muted-foreground text-xs">{BY_HANDLE_REASON[byHandle.kind]}</p>
        )}
      </div>
    );
  } else if (inSession && state.kind === 'entry' && hasModeField) {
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
      ? defaultElsewhere
        ? siteModeDefaultElsewhere
        : siteModeElsewhere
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
 * no such route or the caller may not use it. Where the tenant's sender cannot be read (an API before
 * contract 17, and a tenant other than the session's), nothing is asked and the card says why it
 * cannot be changed here, so it is never taken for a tenant with no sender.
 */
export function MailSenderCard({
  reads,
  byHandle = false,
  state,
  failed,
  retry,
  value,
  onChange,
}: {
  /** True when the sender of the tenant in the rail can be read: it is the session's, or the API has the by-handle route. */
  reads: boolean;
  /** The sender is read through the by-handle route, which says why when it refuses. The session route's refusal leaves the card out. */
  byHandle?: boolean;
  state: TenantEmailState | undefined;
  failed: boolean;
  retry: () => void;
  /** What the input holds: the draft, or the stored sender. */
  value: string;
  onChange: (value: string) => void;
}) {
  if (reads && !state && !failed) return null;
  if (reads && !byHandle && state?.kind === 'unavailable') return null;

  let body: React.ReactNode = null;
  if (!reads) {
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
  } else if (state.kind === 'unavailable') {
    body = (
      <p className="text-muted-foreground text-xs">
        {state.status === 404
          ? 'This tenant was not found. It may have been erased.'
          : 'You do not have permission to change the mail sender.'}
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
