'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SegmentedControl, SegmentedControlItem } from '@/components/ui/segmented-control';
import { StatusBadge } from '@/components/patterns/status-badge';
import {
  MAX_TENANT_DOMAINS,
  domainClash,
  domainProblems,
  useCreateTenant,
  useCurrentTenant,
  useUpdateTenant,
  useVerifyDomain,
  TENANT_STATUSES,
  type Tenant,
  type TenantStatus,
} from '@/hooks/use-tenants';
import { useByHandleRoutes } from '@/hooks/use-by-handle-routes';
import {
  useTenantEmail,
  useSaveTenantEmail,
  useTenantEmailByHandle,
  useSaveTenantEmailByHandle,
} from '@/hooks/use-tenant-email';
import {
  useTenantSiteEntry,
  useSaveTenantSiteMode,
  useTenantSiteMode,
  useSaveTenantSiteModeByHandle,
} from '@/hooks/use-tenant-site-mode';
import { apiErrorMessage, isConflict } from '@/lib/api';
import { SITE_MODE_FIELD, modeLabel, readMode, sameMode } from '@/lib/site-mode';
import { MailSenderCard, SiteModeBlock, sectionLabel } from './tenant-rail-site-mail';

// The format mirrors the server (TenantHandles): 3-40 chars, lowercase alphanumerics + hyphens,
// no leading/trailing hyphen. The server also refuses the reserved names below, which would collide
// with app routes. A copy of its list; the server still decides.
export const HANDLE_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

const RESERVED_HANDLES = new Set([
  'login', 'logout', 'signin', 'signout', 'api', 'admin', 'health', 'metrics',
  'dashboard', 'me', 'tenant', 'tenants', 'static', 'assets', 'public',
  '_next', 'www', 'app', 'default', 'favicon.ico', 'robots.txt',
]);

export function isReservedHandle(handle: string): boolean {
  return RESERVED_HANDLES.has(handle.toLowerCase());
}

const mono = 'font-mono text-xs';

/** What each status does, said where it is picked. From the tenants API contract. */
const STATUS_NOTES: Record<TenantStatus, string> = {
  Active: 'Served normally.',
  Suspended:
    'Delivery answers 404 and authoring 403. No token or key is honoured. Scheduled work waits until the tenant is Active again.',
  Archived: 'Refused exactly as Suspended is. The data is kept.',
};

const SIGN_UP_NOTES: Record<string, string> = {
  NotSet: 'Registration creates an account with no membership here. An administrator adds members.',
  Closed: 'Nobody signs up, and an invitation cannot create an account.',
  InviteOnly: "An administrator's invitation is the way in.",
  Open: 'Anyone who signs up joins with the tenant sign-up role. Set from the API, kept as it is here.',
};

const SIGN_UP_LABELS: Record<string, string> = {
  NotSet: 'Not set',
  Closed: 'Closed',
  InviteOnly: 'Invite only',
  Open: 'Open',
};

/** A dash for a value the API did not report, never the word null. */
export function orDash(value: string | number | null | undefined): string {
  return value === null || value === undefined || value === '' ? '–' : String(value);
}

/** The Save button says what saving does when that is more than saving. */
export function saveLabel(isNew: boolean, from: TenantStatus | undefined, to: TenantStatus): string {
  if (isNew) return to === 'Active' ? 'Create tenant' : `Create and ${to === 'Suspended' ? 'suspend' : 'archive'}`;
  if (from === to) return 'Save';
  if (to === 'Suspended') return 'Save and suspend';
  if (to === 'Archived') return 'Save and archive';
  return 'Save and reactivate';
}

function tenantStatus(t: Tenant): TenantStatus {
  return t.status ?? (t.isActive ? 'Active' : 'Suspended');
}

function slugFrom(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

type Part = 'tenant' | 'site' | 'sender';

const PART_NAMES: Record<Part, string> = { tenant: 'Tenant', site: 'Site mode', sender: 'Mail sender' };

/** What a save that did not finish says: which parts landed, which one failed and why, which were never sent. */
interface SaveReport {
  saved: Part[];
  failed: Part;
  message: string;
  /** The words are already shown under the field that caused them. */
  inline: boolean;
  notSent: Part[];
}

/** What a refused write says when the API gave no words of its own. */
const FALLBACKS: Record<Part, string> = {
  tenant: 'Could not save the tenant.',
  site: 'Could not save the site mode.',
  sender: 'Could not save the mail sender.',
};

const names = (parts: Part[]) => parts.map((p) => PART_NAMES[p]).join(', ');

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function Body({ tenant, onClose, onPending }: { tenant: Tenant | null; onClose: () => void; onPending: (p: boolean) => void }) {
  const isNew = tenant === null;
  const handle = tenant?.slug ?? '';
  const create = useCreateTenant();
  const update = useUpdateTenant();
  const verify = useVerifyDomain();
  const saveSender = useSaveTenantEmail();
  const saveMode = useSaveTenantSiteMode();
  const saveSenderByHandle = useSaveTenantEmailByHandle();
  const saveModeByHandle = useSaveTenantSiteModeByHandle();
  // From contract 17 the API reads and writes the site mode and the sender of any tenant the caller
  // manages by its handle, so the rail asks for the tenant it shows. Before that the API reads the
  // tenant from the session and refuses both for any other tenant, so nothing is asked and the rail
  // shows them read only.
  const sessionTenant = useCurrentTenant();
  const inSession = !isNew && sessionTenant === handle;
  const routesByHandle = useByHandleRoutes();
  const byHandle = !isNew && routesByHandle;
  // The by-handle site mode route answers 400 for the default tenant, so that tenant never uses it:
  // a session in it keeps the session routes, and from another session the list's mode is shown.
  const siteByHandleOn = byHandle && handle.toLowerCase() !== 'default';
  const site = useTenantSiteEntry(handle, inSession && !siteByHandleOn);
  const email = useTenantEmail(handle, inSession && !byHandle);
  const siteByHandle = useTenantSiteMode(handle, siteByHandleOn);
  const emailByHandle = useTenantEmailByHandle(handle, byHandle);
  const senderRead = byHandle ? emailByHandle : email;

  const readStatus = tenant ? tenantStatus(tenant) : 'Active';
  const [name, setName] = useState(tenant?.name ?? '');
  const [handleInput, setHandleInput] = useState('');
  const [handleEdited, setHandleEdited] = useState(false);
  const [status, setStatus] = useState<TenantStatus>(readStatus);
  const [signUp, setSignUp] = useState<string | null>(isNew ? 'NotSet' : (tenant?.signUp ?? null));
  const [domains, setDomains] = useState<string[]>(tenant?.domains ?? []);
  const [newDomain, setNewDomain] = useState('');
  const [clash, setClash] = useState<string | null>(null);
  const [verifying, setVerifying] = useState<string | null>(null);
  // What the tenant part of the form is compared with. It moves to what was written when the tenant
  // write lands, so a save that only half worked does not send that part again.
  const [base, setBase] = useState({
    name: tenant?.name ?? '',
    status: readStatus,
    signUp: tenant?.signUp ?? null,
    domains: tenant?.domains ?? [],
  });
  const [modeDraft, setModeDraft] = useState<string | null>(null);
  const [senderDraft, setSenderDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [report, setReport] = useState<SaveReport | null>(null);
  const failureRef = useRef<HTMLParagraphElement>(null);
  // A failed save leaves focus on the button that was pressed, which is disabled while it runs.
  useEffect(() => {
    if (report) failureRef.current?.focus();
  }, [report]);

  const shownHandle = isNew ? (handleEdited ? handleInput : slugFrom(name)) : tenant.slug;
  const handleFormatOk = HANDLE_RE.test(shownHandle);
  const handleReserved = isNew && isReservedHandle(shownHandle);
  const handleValid = handleFormatOk && !handleReserved;
  const pending = saving || create.isPending;
  const problems = domainProblems(domains);
  const reported = tenant?.domains !== undefined || isNew;

  const storedSender = senderRead.data?.kind === 'ready' ? senderRead.data.settings.fromAddress : null;
  const tenantDirty =
    !isNew &&
    (name.trim() !== base.name ||
      status !== base.status ||
      (signUp ?? null) !== base.signUp ||
      !sameList(domains, base.domains));
  const siteDirty = siteByHandleOn
    ? siteByHandle.kind === 'ready' && modeDraft !== null && !sameMode(modeDraft, readMode(siteByHandle.mode))
    : site.kind === 'entry' && modeDraft !== null && !sameMode(modeDraft, readMode(site.entry.data[SITE_MODE_FIELD]));
  const senderDirty = storedSender !== null && senderDraft !== null && senderDraft.trim() !== storedSender;
  const canSave =
    name.trim().length > 0 &&
    (!isNew || handleValid) &&
    problems.length === 0 &&
    !pending &&
    (isNew || tenantDirty || siteDirty || senderDirty);

  function addDomain() {
    const d = newDomain.trim().toLowerCase();
    if (!d || domains.includes(d)) return;
    setDomains([...domains, d]);
    setNewDomain('');
    setClash(null);
  }

  async function checkDomain(domain: string) {
    if (!tenant) return;
    setVerifying(domain);
    try {
      const result = await verify.mutateAsync({ slug: tenant.slug, domain });
      if (result.timedOut) toast.message(`The DNS lookup for ${domain} timed out. Try again.`);
      else if (result.status === 'Verified') toast.success(`${domain} is verified.`);
      else toast.message(`${domain} is still pending. The DNS record was not found yet.`);
    } catch (err) {
      toast.error(apiErrorMessage(err, 'Could not check the domain.'));
    } finally {
      setVerifying(null);
    }
  }

  /**
   * Up to three writes, one after another, each only when its part changed. They can half succeed,
   * so the first one that fails stops the rest and the report says which landed, which failed and
   * which were never sent. Nothing is retried here.
   *
   * The tenant write goes last when it switches an Active tenant off. A suspended or archived
   * tenant refuses every request that names it, so the site mode and the sender have to land
   * first. In every other case it goes first, because reactivating a tenant is what lets the
   * other two through.
   */
  async function saveExisting(current: Tenant) {
    const input = {
      name,
      status,
      signUp,
      legacyFlag: current.status === undefined,
      signUpRoleId: signUp === 'Open' ? current.signUpRoleId : null,
      domains: current.domains === undefined ? [] : domains,
    };
    const others: Part[] = [...(siteDirty ? (['site'] as const) : []), ...(senderDirty ? (['sender'] as const) : [])];
    const switchesOff = status !== 'Active' && base.status === 'Active';
    const order: Part[] = !tenantDirty ? others : switchesOff ? [...others, 'tenant'] : ['tenant', ...others];

    const writes: Record<Part, () => Promise<void>> = {
      tenant: async () => {
        await update.mutateAsync({ slug: current.slug, input });
        setBase({ name: name.trim(), status, signUp: signUp ?? null, domains: input.domains.slice() });
      },
      site: async () => {
        if (modeDraft === null) return;
        if (siteByHandleOn) {
          if (siteByHandle.kind !== 'ready') return;
          await saveModeByHandle.mutateAsync({
            handle: current.slug,
            mode: modeDraft,
            etag: siteByHandle.etag,
            version: siteByHandle.version,
          });
        } else {
          if (site.kind !== 'entry') return;
          await saveMode.mutateAsync({ handle: current.slug, entry: site.entry, mode: modeDraft });
        }
        setModeDraft(null);
      },
      sender: async () => {
        const fromAddress = (senderDraft ?? '').trim();
        if (byHandle) await saveSenderByHandle.mutateAsync({ handle: current.slug, fromAddress });
        else await saveSender.mutateAsync({ handle: current.slug, fromAddress });
        setSenderDraft(null);
      },
    };

    const saved: Part[] = [];
    for (const [i, part] of order.entries()) {
      try {
        await writes[part]();
        saved.push(part);
      } catch (err) {
        const clashMessage = part === 'tenant' ? domainClash(err) : null;
        if (clashMessage) setClash(clashMessage);
        const message =
          clashMessage ??
          (part === 'site' && isConflict(err)
            ? 'Someone else changed the site entry. It was read again, so check the mode and save again.'
            : apiErrorMessage(err, FALLBACKS[part]));
        // The words are announced once, in the report. A domain clash is also shown under Domains.
        setReport({
          saved,
          failed: part,
          message: clashMessage ? 'See the domain error above.' : message,
          inline: clashMessage !== null,
          notSent: order.slice(i + 1),
        });
        return;
      }
    }
    toast.success(`Saved ${name.trim()}`);
    onClose();
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    setClash(null);
    setReport(null);
    setSaving(true);
    onPending(true);
    try {
      if (!tenant) {
        await create.mutateAsync({
          name,
          status,
          // A new tenant starts NotSet on the server, so the create does not name it.
          signUp: signUp === 'NotSet' ? null : signUp,
          legacyFlag: false,
          signUpRoleId: signUp === 'Open' ? undefined : null,
          domains,
          handle: shownHandle,
        });
        toast.success(`Tenant "${name.trim()}" created`, {
          description: 'You were added as an admin member, so you can switch to it right away.',
        });
        onClose();
      } else {
        await saveExisting(tenant);
      }
    } catch (err) {
      const message = domainClash(err);
      if (message) setClash(message);
      else toast.error(apiErrorMessage(err, 'Could not create the tenant.'));
    } finally {
      setSaving(false);
      onPending(false);
    }
  }

  const signUpOptions = ['NotSet', 'Closed', 'InviteOnly', ...(tenant?.signUp === 'Open' ? ['Open'] : [])];

  return (
    <form onSubmit={save} className="grid h-full grid-rows-[auto_1fr_auto]">
      <div className="border-border grid gap-0.5 border-b px-5 py-[18px] pr-14">
        <SheetDescription className="text-xs">Tenants / {isNew ? 'New' : tenant.name}</SheetDescription>
        <SheetTitle className="font-display text-[22px] font-semibold tracking-[-0.02em]">
          {isNew ? 'New tenant' : tenant.name}
        </SheetTitle>
      </div>

      <div className="grid content-start gap-5 overflow-auto p-5">
        <div className="grid gap-1.5">
          <Label htmlFor="tenant-name">Name</Label>
          <Input
            id="tenant-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Acme Corporation"
            // eslint-disable-next-line jsx-a11y/no-autofocus -- focus belongs in a rail the moment it opens for a new tenant.
            autoFocus={isNew}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="tenant-handle">Handle</Label>
          <Input
            id="tenant-handle"
            className={mono}
            value={shownHandle}
            readOnly={!isNew}
            onChange={(e) => {
              setHandleEdited(true);
              setHandleInput(e.target.value.toLowerCase());
            }}
            placeholder="acme"
            aria-invalid={isNew && shownHandle.length > 0 && !handleValid ? true : undefined}
          />
          <p className="text-muted-foreground text-xs">
            {handleReserved && handleFormatOk
              ? 'That handle is reserved.'
              : isNew && shownHandle.length > 0 && !handleValid
                ? '3–40 characters, lowercase letters, numbers and hyphens; no leading or trailing hyphen.'
                : 'Used in URLs and the X-Tenant header. Cannot be changed later.'}
          </p>
        </div>

        <fieldset className="grid gap-2">
          <legend className={`${sectionLabel} mb-1`}>Status</legend>
          <div className="grid gap-2">
            {TENANT_STATUSES.map((s) => (
              <label
                key={s}
                className={`grid cursor-pointer gap-0.5 rounded-[10px] border px-3.5 py-3 has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50 ${
                  status === s ? 'border-primary bg-accent' : 'border-border'
                }`}
              >
                <span className="flex items-center gap-2 text-[13px] font-semibold">
                  <input
                    type="radio"
                    aria-label={s}
                    name="tenant-status"
                    value={s}
                    checked={status === s}
                    onChange={() => setStatus(s)}
                    className="accent-primary"
                  />
                  {s}
                </span>
                <span className="text-muted-foreground pl-6 text-[12.5px] leading-normal">{STATUS_NOTES[s]}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {!isNew && (
          <SiteModeBlock
            inSession={inSession}
            listedMode={tenant.siteMode ?? null}
            listedLabel={orDash(tenant.siteMode ? modeLabel(tenant.siteMode) : null)}
            state={site}
            byHandle={siteByHandleOn ? siteByHandle : null}
            defaultElsewhere={byHandle && !siteByHandleOn && !inSession}
            draft={modeDraft}
            onDraft={setModeDraft}
          />
        )}

        <div className="grid gap-2">
          <span className={sectionLabel}>Domains</span>
          {!reported ? (
            <p className="text-muted-foreground text-xs">Not reported by this API.</p>
          ) : (
            <>
              {domains.length === 0 && <p className="text-muted-foreground text-xs">None. Add a host the tenant answers on.</p>}
              <ul className="grid gap-1.5">
                {domains.map((d, index) => {
                  const state = tenant?.domainStates?.find((s) => s.domain === d);
                  const saved = tenant?.domains?.includes(d) ?? false;
                  return (
                    <li key={d} className="border-border grid gap-1.5 rounded-[10px] border px-3 py-2">
                      <div className="flex items-center gap-2">
                        <span className={`${mono} flex-1 truncate`}>{d}</span>
                        {saved && index === 0 && <StatusBadge tone="accent">Primary</StatusBadge>}
                        {!saved ? (
                          <StatusBadge tone="subtle">Unsaved</StatusBadge>
                        ) : state?.status === 'Verified' ? (
                          <StatusBadge tone="success">Verified</StatusBadge>
                        ) : (
                          <StatusBadge tone="warning">Pending</StatusBadge>
                        )}
                        {saved && state?.status !== 'Verified' && (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={verifying !== null}
                            onClick={() => void checkDomain(d)}
                          >
                            {verifying === d ? 'Checking...' : 'Verify'}
                            <span className="sr-only"> {d}</span>
                          </Button>
                        )}
                        <Button type="button" variant="ghost" size="xs" onClick={() => setDomains(domains.filter((x) => x !== d))}>
                          Remove<span className="sr-only"> {d}</span>
                        </Button>
                      </div>
                      {saved && state?.status !== 'Verified' && state?.txtName && (
                        <p className="text-muted-foreground font-mono text-[11px] break-all">
                          TXT {state.txtName} {state.txtValue}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
              <div className="flex gap-2">
                <Input
                  aria-label="Add a domain"
                  className={mono}
                  value={newDomain}
                  placeholder="example.com"
                  disabled={domains.length >= MAX_TENANT_DOMAINS}
                  onChange={(e) => setNewDomain(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addDomain();
                    }
                  }}
                />
                <Button type="button" variant="outline" onClick={addDomain} disabled={!newDomain.trim()}>
                  Add
                </Button>
              </div>
              {problems.map((p) => (
                <p key={p} className="text-warning text-xs">
                  {p}
                </p>
              ))}
              {clash && (
                <p role="alert" className="text-destructive text-xs">
                  {clash}
                </p>
              )}
            </>
          )}
        </div>

        {!isNew && (
          <MailSenderCard
            reads={inSession || byHandle}
            byHandle={byHandle}
            state={senderRead.data}
            failed={senderRead.isError && !senderRead.data}
            retry={() => void senderRead.refetch()}
            value={senderDraft ?? storedSender ?? ''}
            onChange={setSenderDraft}
          />
        )}

        <div className="grid gap-2">
          <span className={sectionLabel} id="tenant-signup-label">
            Sign-up policy
          </span>
          <SegmentedControl aria-labelledby="tenant-signup-label" value={signUp ?? undefined} onValueChange={setSignUp}>
            {signUpOptions.map((o) => (
              <SegmentedControlItem key={o} value={o} disabled={o === 'Open'}>
                {SIGN_UP_LABELS[o]}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
          <p className="text-muted-foreground text-xs">{signUp ? (SIGN_UP_NOTES[signUp] ?? '') : 'Not reported by this API.'}</p>
        </div>
      </div>

      <div className="border-border grid gap-2 border-t px-5 py-3.5">
        {report && (
          <div data-testid="save-report" className="text-xs leading-normal">
            {report.saved.length > 0 && <p className="text-muted-foreground">Saved: {names(report.saved)}.</p>}
            <p
              ref={failureRef}
              tabIndex={-1}
              role={report.inline ? undefined : 'alert'}
              className="text-destructive outline-none"
            >
              Not saved: {PART_NAMES[report.failed]}. {report.message}
            </p>
            {report.notSent.length > 0 && <p className="text-muted-foreground">Not sent yet: {names(report.notSent)}.</p>}
          </div>
        )}
        <div className="flex items-center gap-2">
          <span className="text-muted-foreground flex-1 font-mono text-[11px]">
            {isNew ? 'POST /api/tenants' : `PUT /api/tenants/${tenant.slug}`}
          </span>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant={status !== 'Active' && (isNew || status !== base.status) ? 'destructive' : 'default'}
            disabled={!canSave}
          >
            {pending ? 'Saving...' : saveLabel(isNew, isNew ? undefined : base.status, status)}
          </Button>
        </div>
      </div>
    </form>
  );
}

/** The 440px rail for one tenant. `target` is a tenant to edit, `'new'` for an empty one, null when closed. */
export function TenantRail({ target, onClose }: { target: Tenant | 'new' | null; onClose: () => void }) {
  const [pending, setPending] = useState(false);
  // The Sheet slides out after `target` goes null, so keep drawing the last one until it is gone.
  const [last, setLast] = useState(target);
  if (target !== null && target !== last) setLast(target);
  const shown = target ?? last;
  return (
    <Sheet open={target !== null} onOpenChange={(open) => !open && !pending && onClose()}>
      <SheetContent
        showCloseButton={!pending}
        onEscapeKeyDown={(e) => pending && e.preventDefault()}
        onPointerDownOutside={(e) => pending && e.preventDefault()}
        onInteractOutside={(e) => pending && e.preventDefault()}
        className="w-[min(440px,100%)] gap-0 p-0 sm:max-w-[440px]"
      >
        {shown && (
          <Body key={shown === 'new' ? 'new' : shown.slug} tenant={shown === 'new' ? null : shown} onClose={onClose} onPending={setPending} />
        )}
      </SheetContent>
    </Sheet>
  );
}
