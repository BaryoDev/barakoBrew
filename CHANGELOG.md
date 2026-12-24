# Changelog

Notable changes to barakoBrew, the operator console for [barakoCMS](https://github.com/BaryoDev/barakoCMS).

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions are
[semantic](https://semver.org/spec/v2.0.0.html) and **independent of the API's**, because the two
release separately now and a shared number would force empty releases on whichever half had not
moved. Which API a console works against is stated per release instead.

## [Unreleased]

### Added

- The blocks field shows a block's id on its row and lets you set, change or clear it, with a button that copies the `{{block:ID}}` line a post body places it by. The id follows the site's rule (a letter or digit first, then letters, digits, `_` and `-`, up to 64) and a second block cannot take an id another one has. A block with no id is saved with no `id` key, an entry that already holds a repeated or invalid id shows it as stored and is not rewritten, and blocks inside another block's slots show none.
- The request editor picks a named query from the tenant's queries, with None to clear it. A saved slug that is not in the list stays selected and is marked not found. Where the query list cannot be read the saved slug is shown read-only and goes back unchanged. The notes saying a template cannot read a query are gone.
- The workflow builder lets an action keep named outputs, insert an earlier action's output into a parameter from a picker, and declare what undoes it. A name the API would refuse is refused before the save. Removing an action, or a kept name, that later ones read asks first and leaves their text as it is. A saved workflow shows what each action keeps and what undoes it. An API before contract 8 leaves all of it out.
- The tenant rail sets the site mode (Live, Holding or Private) and the mail sender of the tenant you are signed in to, and shows both read only for any other tenant, with a line saying a session in that tenant is needed. The site mode is written to the tenant's site entry and the sender through `/api/tenant-settings/email`. One Save sends only the parts that changed, the status change last when it switches the tenant off, and a save that half worked says which part failed and keeps its draft. The default tenant shows no override, an API without the route (or a caller who cannot use it) leaves the sender card out, and the card never shows or takes an API key. The Domains list marks the first domain Primary. The tenants table shows an initial tile beside each tenant and the site mode as a chip.
- On an API at contract 17 or later (barakoCMS 6.0), the tenant rail sets the site mode and the mail sender of the tenant it shows, not only the one you are signed in to, and the line telling you to switch to that tenant first is gone. Both are read and written by handle, through `GET` and `PUT /api/tenants/{handle}/site-mode` and `/api/tenants/{handle}/email`, and a save sends the mode (with the entry's `If-Match` when the read had an ETag, and its version when that is above zero) or the address. A refused write (412 or 409) reads the entry again before the next save. A tenant with more than one published site entry shows its mode read only, because the API refuses the write, and a tenant the API does not find, or a caller who may not manage it, gets a line saying so in place of the control. The default tenant's site mode is not read by handle, because the API answers 400 for it: from a session in the default tenant the rail keeps the session routes, and from any other session it shows the mode the list reported, read only. The default tenant still shows no override for mail, and account mail still uses the host sender. An API before contract 17 keeps the session routes and the switch-first line. `SUPPORTED_CONTRACT` does not move.
- The Workflow runs screen shows a run that waits (barakoCMS 6.0, status `Parked`, which the console reads as Waiting). A Waiting chip with its count sits in the status filter and asks `status=Parked`; it appears only when the list's counts carry a `Parked` key, so an API before 6.0, which sends none and answers that filter with a 400, shows no chip, and `?status=Parked` in the address is ignored. The run and each waiting action show what they wait for, what they expect, until when (with "deadline passed" once it has, not "failed") and since when, and an action keeps its wait after it ended, with how it ended, when and a Decision's answer. The badge, the timeline node and the progress bar use the accent tone without the pulse, and the progress summary says "waiting". Cancel run is offered on a waiting run, with a confirm that says the wait ends, and the note under the run says nothing is running and to cancel to end the wait, instead of talking about the idempotency key. Everything from the wait is shown as text, cut at 300 characters, and never as markup or a link. A wait with no dates, an unknown kind or extra members shows what it has. `SUPPORTED_CONTRACT` does not move.

### Changed

- The Analytics screen follows the r3 design, and drops nothing. The stats read Visitors, Page views, Bounce rate, Avg. visit, still with their change against the previous period (a change that rounds to 0 shows no arrow). Pageviews over time is a bar chart with one bar for each hour or day of the window. The service sends only the buckets that had traffic, so the console works the buckets out from the window the series answers with (`from` and `to`) and draws a quiet one as a bar of 0. Day buckets are labelled by their UTC day wherever you are. Where the API sends the window before (`compare=previous`, API 5.0 and later) each bar has the bucket at the same place in that window beside it, drawn outlined and hatched so it reads without colour. With no previous window it draws the bars alone and says so, and an API that sends no `from` and `to` is drawn as it sends it, paired by position. The chart scrolls sideways inside its card when the bars would be under 12px wide (the 90 day range on a phone), as a labelled region you can focus. It has a text alternative: a label with the highest bar and a table of every bar. A failed request for the chart says it could not load, with Try again, instead of saying there were no visits. Each breakdown row shows its count and its percentage, and each card says the percentages are a share of the top 8 rows it lists. A row with traffic that rounds to 0 reads <1%, and the percentages in a card add up to 100. The range reads 24 hours, 7 days, 30 days and 90 days, and Add website and all six breakdown cards stay. The chart is plain SVG, with no charting library.
- The Published and Drafts cards on the Overview read the entry counts for the range you pick from `GET /api/contents/counts` (barakoCMS 5.6.0 and later), with bars from its daily series when it sends one bucket for each day of the range. A card counts the entries you may read that were created in the range and have that status now, and says so on the card and in its tooltip, not the entries published or changed in it. Scheduled entries are not Drafts. The cards draw no change against the range before, because that earlier group has had more time to be published. When core could not count some types, the card says how many and the tooltip names them. A card reads Unknown, with the reason, on an older core, where the route is missing or refused, or when the answer has no number for its status; a malformed series or list of types is ignored and the numbers stay. The cards still open the full Published and Draft lists. `SUPPORTED_CONTRACT` does not move.
- The Workflow runs and Failures cards on the Overview read the run counts for the range you pick from `GET /api/workflow-runs` (barakoCMS 5.6.0 and later), with bars from its daily series and the change against the range before, and each card says where its number comes from. A card reads Unknown, with the reason when there is one, on an older core, where the route is missing or refused, or when the range reaches past the runs core keeps (by default 7 days of succeeded runs and 90 of failed ones). `SUPPORTED_CONTRACT` does not move.
- The Overview verdict line shows only what the API says. When the API does not answer (no route, not allowed, an error), it reads "Status unknown" with a grey dot instead of a sentence the console worked out itself, and it shows nothing while the first answer is pending.
- The tenants table lists Tenant first, then Status, and its Site mode column is now Mode. The rail's Save stays disabled until something has changed.
- The quickstart starts console 1.16.0 by default.

### Fixed

- Device approval works on a tenant whose sign-in methods list password but not email-code. barakoCMS 6.0 returns an `approvalChallenge` with the emailed code and spends that code only when it comes back with it, so the sign-in page now keeps the challenge from the password answer and sends it with the approval code to `/api/auth/otp/verify`. A code the user asked for by email never carries one, the challenge is dropped on going back or on moving to the authenticator step, and an API that sends none (before 6.0) gets the same request as before. It is held in the page only, never logged, stored or put in a URL. `SUPPORTED_CONTRACT` does not move.
- Switching tenant empties everything the console had cached for the tenant you left, except your list of tenants, the module list and the reachability check, which belong to the person or the deployment. Before, the Requests list and the connector picker kept showing the previous tenant's rows until the new answer arrived, and for as long as it took to fail. What is on screen is read again once the new tenant has taken over, an answer still on its way for the old tenant is dropped when it lands, and a module list that cannot be read again in the new tenant is treated as unreadable rather than kept.
- A session refresh that started before a tenant switch no longer writes the old tenant's token back when it finishes, and a refusal of it no longer signs the tab out of the tenant it moved to.
- A save that finishes after a tenant switch, a sign-out or another person's session arriving no longer writes its answer into the cache. The saved query, its preview rows and a content type's lifecycle are cached under keys that do not name the tenant, so a late answer could show one tenant's record in the next. The tenant mail sender and site mode are keyed by the tenant but not the person, so a late answer could bring back what the previous person read. A save that finishes with the same tenant and person still writes as before.
- The upload tray is emptied when you switch tenant, sign out or another person's session arrives: waiting files are dropped, uploads in flight are stopped, and finished and failed rows go too. A file queued in one tenant is never sent with the token of the next, because each file also remembers the tenant and person it was queued under and is not sent under any other.
- When a session refresh returns a different person's session (another tab signed in as someone else), the console empties its cache, including the person's own list of tenants, and reads what is on screen again as the new person. A request sent as one tenant or person is not sent again under another's token after a refresh, and the run list's poll, its counts read and a module card's refresh drop an answer that arrives after the session changed.

### Security

- The image builds on `node:22.24.0-alpine` and installs the fixed busybox (CVE-2026-124747), which that base does not carry yet.

## [1.16.0] - 2026-12-05

**Speaks API contracts 1 to 17, which covers barakoCMS 4.0.1 to 5.10.0.** On barakoCMS 5.0.0 and later, Settings export and import go through the config routes and need the `manage_config` capability (import also needs `import_content`), so a role that could import in 1.15.0 may see the buttons disabled.

### Added

- A content type's page lists its field changes (renames, conversions, removals and recomputes), newest first. A change that finished with skips shows the entries it passed over and can be retried. The list refreshes while a change is running, and an API without the route (or a caller who cannot manage types) leaves the panel out.
- A content type can have lines: another type whose entries point back at it, such as the lines of an order. The content type screen has a Lines panel to set or clear them, with an optional total that has to equal the sum of a line amount. A new entry of such a type, and the first save of a single-entry type, take its lines in a grid under the form with a running sum and a warning when the total differs, and the entry's own page lists its lines. An API without these routes (before barakoCMS 5.3.0, contract 12) leaves the Lines panel out. `SUPPORTED_CONTRACT` does not move.

### Changed

- The quickstart starts console 1.15.0 by default.
- Settings, Export and import uses the config routes on a core that has them (API contract 8 or above, barakoCMS 5.0.0 and later). On those cores the buttons need the `manage_config` capability (import also needs `import_content`), so a role that could import before may now see them disabled, with the reason beside them. A file saved by the config export can be imported, including one with a section left out, and an export that could not hold every entry says so. Errors now show as a list of lines. Older cores keep the portability routes.

### Security

- The image builds on `node:22.23.5-alpine` (Alpine 3.25). The 1.15.0 image's base carries openssl (CVE-2026-107494, CVE-2026-124709) and busybox (CVE-2026-140044) versions with High findings that Alpine has fixed.

## [1.15.0] - 2026-11-26

**Speaks API contracts 1 to 17, which covers barakoCMS 4.0.1 to 5.10.0.** Visual parts and the
question box draw only when a module card sends them. A card without them looks as it did in 1.14.0.

### Added

- Module cards can show visual parts: stat tiles with the change from the previous period, a daily chart against the previous period, bars, and a watch list. The rows move behind a closed disclosure when a card has any of them. A card without them looks as before. Every string is drawn as text.
- Module cards can show a question box. The card content names the route, and the console sends the question with the earlier answered turns and the browser time zone. Enter sends, Shift+Enter adds a line, one question goes out at a time, and the conversation lives in the page for the current tenant only. The question route must share the card route's first two segments (such as `/api/reports`) and cannot be an auth route, or the box is not drawn.

### Changed

- The quickstart starts console 1.14.0 by default instead of `latest`, with a read-only filesystem: `CONSOLE_READ_ONLY` now defaults to `true`. A `.env` that pins a console older than 1.14.0 needs `CONSOLE_READ_ONLY=false`: those write into their own image at start, so read-only they exit and restart in a loop. CI runs `scripts/check-quickstart.sh`, which fails when a default tag differs between the compose file, `.env.example` and `README.md`, when the console is too old to run read-only, or when a default image is not published. A release moves the quickstart only after its image is out.

### Security

- The published console image no longer allows `http://localhost:5005` in `connect-src` when it is started with `NEXT_PUBLIC_API_URL`. It allows that address only when no API address is set at start, which is the only case where the console calls it. Builds without the image's placeholder (`npm run dev`, `next start`) keep the fallback.

## [1.14.0] - 2026-11-24

**Speaks API contracts 1 to 17, which covers barakoCMS 4.0.1 to 5.10.0.** No release sends 17 yet;
it is the contract 6.0.0 will send. Module cards on the Overview need barakoCMS 5.10.0, the first
release that lists `cards` in `GET /api/modules`. Against an older API the Overview has no cards.

### Added

- A module card can carry an optional `refreshLabel` (1 to 24 UTF-16 units, no control, format or separator characters). The card then shows a button with that label. Clicking it sends `POST` to the card's route with no body, and the route answers with the same body as its GET, which replaces what the card shows. A 429 shows "Try again in N seconds." from `Retry-After` (1 to 3600), and any other error or a body the console does not recognise keeps the old content and shows "Could not refresh.". A card with no valid label has no button. `SUPPORTED_CONTRACT` does not move. See `docs/extension-slots.md`.
- Module cards on the Overview. An enabled module can declare `cards` in `GET /api/modules` (`id`, `title`, `route`), and the console draws each as a text-only card from the route's `{ state, text, rows, note, updatedAt }`, after the rest of the Overview. Routes, ids and content are checked and capped in the console, and a card is hidden on any error or content it does not recognise. An API that sends no `cards` changes nothing. `SUPPORTED_CONTRACT` does not move. See `docs/extension-slots.md`.
- Edit lifecycle on a content type's page (#146). It opens the lifecycle editor on the stored lifecycle. Check runs a dry run against `PUT /api/content-types/{name}/lifecycle` and lists what the edit would strand, with a count where core gives one, and any warnings. Save is offered only for a draft whose last check says it can be applied, and sends the type's `version` as `If-Match`. A 409 lists the blockers, and a 412 says someone changed the lifecycle and offers to start again from the stored one. A type with no `version` (an account type, or a core older than 5.9.0) keeps the read-only view. `SUPPORTED_CONTRACT` does not move, because the route is an addition.
- A Sessions page at `/settings/sessions` lists where the signed-in account is signed in, with the device, how it signed in, the sign-in and last seen IPs and the times, and signs out one session or every other one. A SuperAdmin gets a Sessions panel per user on the Users page, and Block and Unblock with a confirm step and a Blocked badge. The API keys table shows the last used IP when the API sends it. An API without these routes answers 404, and the page, panel and actions are left out with no error. `SUPPORTED_CONTRACT` does not move.
- A Performance budget job on every pull request builds the production image, boots it with a dummy API address and fails when image size (uncompressed and compressed), startup to `/login` or memory at rest passes the budget in `perf-budget.json`. It runs on amd64 and arm64 and keeps the measured numbers as an artifact (#853).
- Two more extension slots, `settings-section` and `module-screen`, with `registerSlot`. A section shows on Settings and a screen shows in the module page template, both only for a module `GET /api/modules` reports as enabled. The rail lists a module screen only when the module is present and a screen is registered. Slot components get `{ tenant, modules, queryClient }`. The public build registers none, so nothing changes.
- A package installed next to the console can add a sign-in tab with `registerSlot('sign-in-method', name, entry)`. The page draws the tab only when `GET /api/auth/methods` lists its id. The public build registers none, so the page is unchanged.
- `SignInFlow.completeSession(tokens)` lets a package panel hand tokens to the page, which starts the session and redirects as it does after a password. A panel never touches the token store.
- `QrApprovalPanel`, a reusable panel that shows a QR and a match number, counts down to expiry and polls until a signed-in device approves. The browser secret stays in memory and is sent only in a poll body.

### Changed

- The console accepts API contract 17 (barakoCMS 6.0.0, which refuses a name, slug or code that ends with a line feed). It still works against 1 to 16.
- Overview cards now get a required `queryClient` prop (`OverviewCardProps` is the shared slot props), so a card must render inside a `QueryClientProvider`. Existing overview card authors need to accept the prop and make sure their card is mounted under one.
- Role editor (#146): each content type is a tab showing its name and a `CRUD` summary in mono (for
  example `CR.D`), with the four actions as pressed chips. Which fields is a grid with each field's
  sensitivity chip, a Read column, and one Write column per write action that is on (Update,
  Create). Read and Write are independent, as they are in core. The last ticked box in a column
  cannot be unticked, because an empty list means every field. The saved `readableFields` and
  `writableFields` are unchanged.
- A transition's condition is a select: On any entry, Only their own, Only in their department, or
  Custom. Only their own writes `{ "$createdBy": { "_eq": "$CURRENT_USER" } }`, and the department
  preset writes `{ field: { _eq: "$CURRENT_USER.department" } }`. A stored condition of any other
  shape opens on Custom with the builder, unchanged.
- **Existing deploys, entrypoint.** `entrypoint.sh` no longer rewrites files inside the image. When `BARAKO_RUNTIME_DIR` is set (the image sets it to `/tmp/barako-app`) it copies the server and build output there and runs from the copy, so the image runs with `read_only: true` and a tmpfs on `/tmp`. `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_PRESS_URL` and `BARAKO_BASE_PATH` are read at start and behave as before, with or without a read-only filesystem. If you override `ENTRYPOINT` or `CMD`, run `node server.js` from the working directory the entrypoint leaves you in. The image has a `HEALTHCHECK`. The entrypoint refuses a `BARAKO_RUNTIME_DIR` that resolves to `/`, the app directory, a directory above it or one inside it, and a `BARAKO_BASE_PATH` that spans lines. With `BARAKO_RUNTIME_DIR` unset it rewrites in place, and stops with a message naming the setting when the app directory is not writable, as in the published image.
- **Existing deploys, quickstart.** `quickstart/docker-compose.yml` defaults `AllowedHosts` to `localhost;127.0.0.1` where it was `*`, because barakoCMS 6.0 refuses to start in Production with `*` or empty. Set `ALLOWED_HOSTS` in `.env` to your domain if you serve the API from one. Ports are bound to `127.0.0.1`, the API image defaults to 5.8.0 in place of `latest`, and the console and Postgres run read-only with all capabilities dropped (Postgres keeps the five it needs). The console needs a release that includes the entrypoint change to run read-only.

### Security

- The console's script policy is now `script-src 'self' 'nonce-<per request>' 'strict-dynamic'` with no `'unsafe-inline'`, so a script injected into a page does not run. `src/proxy.ts` makes a nonce for each request and sets the policy on the request (so Next nonces its own scripts) and on the response, and the layout puts the nonce on the env-config script and the theme script. Every page now renders per request. The policy moved out of `next.config.ts` so a page sends one header, built by `src/lib/csp.ts`. `style-src` still allows `'unsafe-inline'`. The API and press origins at runtime still come from `entrypoint.sh` swapping the placeholder, now in the proxy's compiled output. The smoke job checks the nonce in the header appears on a script in the page.
- The published image is signed with cosign (keyless) and given a build provenance attestation, by digest, under both `barako-brew` and the old `barako-admin` name. `publish.yml` creates the manifest under `:dev-<sha>` or `:<version>`, signs it, verifies the signature and the attestation against this workflow on `master` or a `v*` tag, and only then moves `:dev` or `:latest`, copied from the verified digest. A tag is signed when the Publish run that made it passed, so a failed run can leave `:<version>` or `:dev-<sha>` on a digest that is not signed, and the verify commands in the README show which. A failed verify leaves the floating tags where they were. A `v*` tag must be on `master` or the run fails before it builds. A prerelease version keeps its `:<version>` tag and signature and does not move `:latest`, on GHCR or Docker Hub. The Docker Hub mirror copies the verified digest. Only the `publish` job holds `id-token: write` and `attestations: write`. The README has the commands to verify an image. The playground tags, the Docker Hub mirror and tags published before this are not signed. `src/test/image-signing-workflow.test.ts` checks the workflow follows these rules.
- The image is scanned for known vulnerabilities with Trivy, in the CI `image` job and in `publish.yml` right after each architecture is pushed, by digest and as that architecture's platform, and before it is tagged. A High or Critical finding that has a fix fails the run, and a failing image is never tagged (the untagged digest can stay in the registry). A finding with no fix yet is reported and does not fail. An exception is an entry in `.github/audit-allowlist.json` with a reason and an expiry date, the same file and rule the npm audit gate uses (`scripts/image-scan-gate.sh`, cases in `scripts/test-audit-gate.sh`). The nightly run scans the latest published image too, fails on a finding and uploads the result to code scanning. It never opens or comments on an issue.
- The scan gate fails on a report that found no operating system packages, since Trivy exits 0 on an image it could not read, and it no longer prints any of a report it cannot use. A self-test in the CI `image` job proves the reports it must refuse. The SBOM tool is pinned to `@cyclonedx/cyclonedx-npm@7.0.0`.
- The runtime image no longer carries npm, corepack or yarn. The server needs only node, and their dependency trees were what the first scan found.
- The base image is pinned by digest, and Dependabot has `docker` and `docker-compose` entries to move it.
- The console sends `Strict-Transport-Security: max-age=31536000` when a proxy says the request came over HTTPS (`X-Forwarded-Proto: https`, or a chain of proxies that each say `https`), and never on plain http. A proxy that does not send that header gets no HSTS from the console.
- `react/no-danger`, `no-eval` and `no-implied-eval` are lint errors. The markdown preview is the one reviewed exception.
- A gitleaks scan runs in CI with a planted-secret self-test, and CodeQL scans the workflow files (`actions`) as well as the source.
- The console image's CI start-up test now reads the `Content-Security-Policy` header from the running container and fails when `connect-src` lacks the API origin it was started with, or when the `__BARAKO_CONNECT_ORIGINS__` placeholder is still in it.

### Fixed

- The quickstart console starts again on the released image: `read_only` is now `${CONSOLE_READ_ONLY:-false}`, because 1.13.0 and older write into their own image at start. Set `CONSOLE_READ_ONLY=true` with a console released after 1.13.0.

## [1.13.0] - 2026-11-17

**Speaks API contracts 1 to 16, which covers barakoCMS 4.0.1 to 5.8.0.** barakoCMS 5.8.0 moves the
admin contract to 16. A console that stops at 15 reports that API as newer than it supports, so deploy
this console before or with 5.8.0.

### Changed

- The console accepts API contract 16 (barakoCMS 5.8.0, which refuses a computed field that would show
  more than its inputs and a member profile value the caller does not hold). It still works against 1 to 15.

## [1.12.0] - 2026-11-16

**Speaks API contracts 1 to 15, which covers barakoCMS 4.0.1 to 5.7.0.** barakoCMS 5.7.0 moves the
admin contract to 15. A console that stops at 14 reports that API as newer than it supports, so deploy
this console before or with 5.7.0.

### Added

- The role editor has a "Preview as" panel. Pick a user and a content type, and it lists entries of that
  type with whether the user would see each one under the rules on screen, before you save the role. A
  hidden entry shows the reason and the condition that failed. A visible one shows the fields the user can
  read. Nothing is saved. The panel shows only when the API reports contract 15 or later.
- The role editor reads the role back as sentences in a "Reads back as" rail beside the form. It updates as
  you edit, unsaved changes included. A rule with conditions the editor cannot draw never reads as "every",
  and a condition that cannot be saved yet says so.
- Site settings offers Private mode next to Live and Holding. Private answers 404 on every public route
  unless the visitor has a site share key or is signed in and may read the site. It is offered only when the
  site type's Mode field lists it, and it applies once the site entry is published.
- Modules has a Browse view of published modules on nuget.org, with search, a publisher filter and
  category chips. A module this deployment lacks shows its install line and a Copy install button.
- Entries has real status counts, a selection column and a bulk bar to publish or archive several entries
  at once, with one undo. Each content type shows an icon, which you can pick from 20 glyphs or set with a
  custom SVG.
- The content type page can add a field and change a field's sensitivity.
- The module screen shows real data for feature flags, forms, files, errors and accounts, in a shared table
  with sort, filter, an enable switch, a row drawer, and list and grid views.

### Changed

- Round 3 console design, screen by screen.
  - Sign in: a split layout, tabs for each sign-in method the API offers, and one code step for a new
    device, an emailed code or an authenticator code.
  - Shell: the full barakoBrew wordmark, a new nav order and icons, one-line page subtitles and sentence
    case table heads. What's new sits in the footer.
  - Overview: a verdict line, a system strip, and Needs you and Live activity read from the API.
  - Entries: content type tabs and status chips replace the selects, and times read as "3h ago" or
    "Yesterday".
  - Content types: a list beside the field detail.
  - Workflows and Workflow runs: a live switch and status filter, the first run opens on load, and run
    times read as Today and Yesterday.
  - Activity and API keys: the key state and the Activity header follow the design. Key rotation is
    redrawn.
  - Modules: All modules shows categories, states and install lines, and the console draws first-party
    modules the API does not list as Not installed.
  - Tenants: create, edit and domains open in a right rail instead of a dialog.
- The console accepts API contract 15 (barakoCMS 5.7.0, which adds the role preview route). It still
  works against 1 to 14.
- The Entries list has a column for the last editor, headed **Edited by**. It shows who last
  changed the entry, which sits next to Updated.

### Fixed

- The console now reads `packageId`, `packageVersion` and `glyph` from `GET /api/modules`, which is what
  core sends. Module cards show the installed version, and the API glyph is used when it names a known
  one. Older cores that sent `package` and `version` show no version.
- The configuration card on All modules no longer crashes on a reply it cannot read. It says so instead.

## [1.11.5] - 2026-11-01

**Speaks API contracts 1 to 14, which covers barakoCMS 4.0.1 to 5.5.0.** barakoCMS 5.5.0 moves the
admin contract to 14. A console that stops at 13 reports that API as newer than it supports, so deploy
this console before or with 5.5.0.

### Fixed

- Admin contract 14 is no longer refused as a newer API. 5.5.0 answers 403 when `X-Tenant` disagrees
  with a verified custom domain. The console sends the tenant from its token, so that only matters if
  it reaches the API through one tenant's custom domain while working in another tenant.

### Security

- `follow-redirects` 1.16.2, to clear a high advisory the audit gate refuses.

## [1.11.4] - 2026-10-27

**Speaks API contracts 1 to 13, which covers barakoCMS 4.0.1 to 5.4.0.** barakoCMS 5.4.0 moves the
admin contract to 13. A console that stops at 12 reports that API as newer than it supports, so deploy
this console before or with 5.4.0.

### Fixed

- Admin contract 13 is no longer refused as a newer API. Nothing the console calls changed.

## [1.11.3] - 2026-10-25

**Speaks API contracts 1 to 12, which covers barakoCMS 4.0.1 to 5.3.0.** barakoCMS 5.3.0 moves the
admin contract to 12. A console that stops at 11 reports that API as newer than it supports, so deploy
this console before or with 5.3.0.

### Fixed

- Admin contract 12 is no longer refused as a newer API. Contract 12 drops the Accounting routes from the Suite image, and the Accounting screen already hides itself when the module is not installed. Its other changes are status codes on the admin password reset, which the console does not call. Nothing in the console changes.

## [1.11.2] - 2026-10-23

**Speaks API contracts 1 to 11, which covers barakoCMS 4.0.1 to 5.2.0.** barakoCMS 5.2.0 moves the
admin contract to 11. A console that stops at 9 reports that API as newer than it supports, so deploy
this console before or with 5.2.0.

### Fixed

- Admin contracts 10 and 11 are no longer refused as a newer API. Contract 10 makes `POST /api/stations` answer 400 for platform capabilities, and the console has no stations screen. Contract 11 stops the server reading `Resend:ApiKey`, `Resend:From` and `RESEND_API_KEY`, which is server config and not a shape the console reads. Nothing in the console changes.

## [1.11.1] - 2026-10-23

**Security patch. Speaks API contracts 1 to 9, same as 1.11.0.**

### Security

- The image builds on `node:22.23.4-alpine` instead of the floating `node:22-alpine`. Node 22.23.4 fixes 10 CVEs, including a Brotli remote code execution, and a floating tag lets a cached older base layer ship.
- CodeQL alert `js/xss-through-dom` on `BlobImage` is a false positive and the code is unchanged. The element is an `<img>` fed a `blob:` URL the browser mints, and SVG uploads are refused before a preview is drawn. The reasoning is in the comment above `BlobImage`.

## [1.11.0] - 2026-10-21

**Speaks API contracts 1 to 9, which covers barakoCMS 4.0.1 to 5.1.0.** No contract change since
1.10.0, so it runs against the same APIs.

### Added

- Analytics draws the previous period as a dashed line behind the trend, using `compare=previous` on the series route (barakoCMS 5.0 and later). Against an older API the chart says there is no previous period. (#14)
- The role screen sets which named transitions of a content type's lifecycle a role may run, each with its own conditions, and reads the rule back as a sentence. (#146)

### Changed

- Overview is rebuilt: tenant name and greeting with a 7, 30 and 90 day switch, four stat cards
  (Published, Drafts, Workflow runs, Failures) with a sparkline and change figure, quick actions, a
  status strip, workflow health and a Needs you card. Every figure comes from one bounded request
  (newest 100 rows). Live activity says it is not available yet (barakoCMS#677).
- Sidebar shows counts beside Entries, Workflows and Workflow runs, and a dot on Modules that need
  attention. Cards and links lift on hover and press, and none of it moves under reduced motion.
- Sidebar matches the design prototype: a tenant card (initials, name, your role) under the search
  box, a short core list (Overview, Entries, Content types, Workflows, Workflow runs, Analytics,
  Site), a collapsible Modules group with its count, and Dark mode and Sign out in the footer.
  Theme and Style recipes sit under Site. Everything else is still in the rail, in Tools,
  Access and System groups that fold, with the same role and capability gating as before. The Dark
  mode switch is shown off until a dark palette exists. A folded group opens when you go to a
  screen inside it, and a folded group shows a dot when something inside needs you, red with the
  count in its title when Errors has unresolved items.
- Motion follows the prototype: cards rise, menus pop, drawers slide in, toasts rise, and attention
  dots pulse. Buttons lift a pixel on hover and shrink on press, icon buttons grow slightly. All of
  it stops under reduced motion.

### Fixed

- The Theme screen lists the colour slots and font roles barakoPress publishes. The console read `theme.colors` and `theme.fonts`, but the site sends `theme.colorSlots` and `theme.fontRoles`, so it always fell back to its built-in list. (#166)

## [1.10.0] - 2026-10-20

**Speaks API contracts 1 to 9, which covers barakoCMS 4.0.1 to 5.1.0.** barakoCMS 5.1.0 moves the
contract to 9. A console that stops at 8 refuses that API outright, so deploy this console before or
with barakoCMS 5.1.0. Every change below keys on the field the API sends, not on the number, so
against older APIs the screens behave as they did. (#237)

### Added

- **The design rules are written down, and every undrawn route is audited against them.** `docs/design-rules.md` holds the philosophy screen's six principles, the shell tokens, the 44px row minimum, the mono rule and the status vocabulary as numbered rules a reviewer can cite, plus a table giving each route without a drawing a verdict and a reason. The pull request template and CONTRIBUTING.md point at it. Conforming the routes is not done yet. (#54)

- **A Storage screen under Settings to choose Database or S3 and test the connection.** For an S3 bucket it takes bucket, region, an optional endpoint and public base URL, and the public-read ACL (off by default). The secret key is a password box that is never filled from the API: a stored one shows as "Secret set" with Replace, and a blank box keeps it. Test connection sends the values on the form and names the step that failed (put, get or delete) with the provider's error code. Save stays disabled until a test passes for the values currently on the form. When the deployment sets storage through `FILES__S3__*`, the form is read-only and names the keys. Needs `manage_storage` and the Files module. (#121)

- **A lifecycle editor on new content types, and the lifecycle shown on existing ones.** Declare a type's states in order, the state a new entry starts in, and named transitions from one state to another, with a small diagram beside the list. It checks the API's own rules as you type (PascalCase names, no repeats, known states, no move to itself), and a state a transition uses cannot be removed until the transition is. An empty lifecycle sends nothing, so the type keeps Draft, Published and Archived. A saved type's page shows its lifecycle read-only, because the API takes a lifecycle only on create. Transition permissions and row rules on the role screen come next. (#146)

- **Block limits and theme slots come from the site's schema when it publishes them.** The block editor's warnings use the site's `limits.maxBlocks` and `limits.maxDepth`, and the Theme screen lists the colour and font slots from `theme.colors` and `theme.fonts`. Without them, or without a site address, it uses 100 blocks, 4 levels and its built-in slots as before. barakoPress does not publish these yet, so nothing changes until it does; the names are in docs/blocks.md. (#166)

- **The Analytics tracking snippet carries `data-domains`.** The snippet shown after adding a site now limits the tracker to that site's domain, so visits from localhost and preview hosts are not counted. The dialog also says a local build should leave the tracker URL empty. Brew only reads stats from Umami, so it cannot filter a visit that was already sent. (#229)

- **An All modules page and one screen template for module pages.** `/modules` shows a card per module from `GET /api/modules`, grouped by category, in three states: enabled, installed but not enabled, and not installed (with Copy install line). A module screen has a header, its status, a read only Configuration card from `GET /api/modules/{name}/configuration` (barakoCMS#1166, a redacted value shows as "Redacted" and never as an empty field) and the module's own content below. Package, version, category and description are shown when the API sends them. (#46)

- **The console works against barakoCMS 4.0.1 to 5.1.0 (admin contract 9) and shows Members.** Contract 9 is no longer refused as a newer API. Members is a sensitivity level for fields and entries: delivered to a caller holding a viewer token, never to an anonymous one, and read by staff like Public. It shows on field rows and entries, and can be picked in the field editor and on a new entry, only against an API on contract 9 or later. A sensitivity the console does not know is shown by its own name instead of breaking the screen. (#237)

- **The Overview shows a system strip and workflow health.** The strip has the API version, the contract version, and database and storage health; each part falls back to a dash or Unknown when its own call fails. Workflow health lists the last outcomes per workflow and hides against an API without barakoCMS#1165. (#9)

- **The entry editor has two panes and a Permissions tab.** The Content tab sits beside a 290px rail of version cards (type, who, when), the current one outlined, with Restore this version on older versions that carry a document and only for callers who hold the rollback capability. Choosing a card previews its document. Tabs are Content, Scheduling, History, Permissions, Share. A mono line under the title gives type, version, publish time and the public route, field labels show their type in mono, and a Workflows watching panel lists the workflows triggered on the type with when each fires (created, updated, published or a named transition). Permissions shows each field's sensitivity, visible roles and mask, read only. Editable sensitivity needs barakoCMS#163, and Lexical rich text is #45. (#11)

- **Analytics cards show device glyphs and vendor monograms.** Devices get a glyph for desktop, laptop, mobile and tablet. Browsers and operating systems get an 18px monogram in the vendor's colour, and a grey question mark when the name is not known. No favicons and no charting library. The dashed previous-period line and referrer favicons need API work and are not in this change. (#14)

- **Tenant switcher is a popover in the rail.** It has a find field, a check on the current tenant, each tenant's slug and your roles there in mono (roles show when the API sends them), Home below a divider, and a Create a tenant link for SuperAdmin. It left the header. (#15)

- **Workflow runs update while you watch.** The list polls every 2 seconds, using the API's cursor when it sends one and reading the page again when it does not. It stops in a hidden tab, backs off up to 60 seconds on errors, and stops on a 401 or 403. Status filters are chips with the API's own counts. A run's panel lists every try of an action when the API sends them, and `?run=<id>` opens a run. Abandon is a button on the run, and Retry, Cancel and Abandon show only to callers who hold the capability. Needs barakoCMS#1167 for the cursor, counts and tries; against older APIs the screen reads the page again each time. (#231)

- **Workflows show their health and can be run by hand.** Each workflow in the list has a tile with its success rate over the last seven days and the sample it was taken over ("3 of 3"), or "No runs yet". The workflow's recent runs come from the run list and each opens on the runs page. Run now picks an entry of the workflow's type (searched and paged), asks for confirmation naming the entry, starts the run and opens it, with Dry run beside it on the workflow page. It needs the `run_workflows` capability and a switched-on workflow, and the tiles and the button are hidden against an API without barakoCMS#1165. (#232)

### Changed

- **The console's fonts are Bricolage Grotesque, Instrument Sans and JetBrains Mono.** Bricolage
  Grotesque (500 to 700, with its optical size axis) sets headings, the wordmark and the big
  numbers on stat cards. Instrument Sans (400 to 700) is the body text. JetBrains Mono is limited to
  400 to 500, so mono text that asked for bold now renders medium. Sora and Manrope are gone, files
  and licence texts included. The vendored files are Google's `latin` subset, so ñ and most of Latin-1
  render in the console fonts. Instrument Sans lacks ¤ ¦ ¬ ± ² ³ µ ¹ ¼ ½ ¾ and Bricolage Grotesque lacks
  ¤ and the soft hyphen; those come from the system font. `font-extrabold` (800) now renders at 700,
  since Instrument Sans stops there (devices, content, schemas and files pages, the sidebar). On Site, Theme,
  typing `Sora` or `Manrope` in a font field no longer previews in the console's own copy, and
  `Bricolage Grotesque` or `Instrument Sans` only preview on a machine that has them installed.

## [1.9.0] - 2026-10-13

**Speaks API contracts 1 to 8, which covers barakoCMS 4.0.1 to 5.0.0.** barakoCMS 5.0.0 moves the
contract to 8. A console that stops at 7 refuses that API outright, so deploy this console before or
with barakoCMS 5.0.0. Every change below keys on the field the API sends, not on the number, so
against 4.x the screens behave as they did. (#224)

### Added

- **The content type builder edits fields in their rows, and the rows can be dragged.** Every row
  shows the field's sensitivity, and its mask and the roles that see it when it is not Public, so
  none of that is behind a dialog any more. Edit opens the field's form inside its row, and Add field
  opens one below the list. Drag a row by its handle to reorder it, or use its move buttons from the
  keyboard; each move is announced to screen readers, and the focus stays on the field that moved.
  Enter inside an open field no longer submits the whole type, and Create content type waits while a
  field is open, so edits that were never saved are not sent without them. The Sensitivity and Mask
  pickers are now named by their labels. (#12)
- **The workflow builder is laid out as a timeline: When, Only when, Then do.** A Request action
  picks its request from the ones already configured instead of taking a typed name, and the Email
  action offers the optional parameters its metadata lists. (#13)
- **An Email templates screen** lists, creates and edits templates with placeholders and a preview
  against a chosen content type and entry. The Email action in a workflow can pick a template;
  choosing none brings back the typed subject and body. (#13)
- **A file field uploads an image from inside the entry form** and asks for its alt text. If saving
  the alt text fails, the field keeps the uploaded file and asks for the words again. (#13)
- **The Site screen is drawn from the site type when that type names its sections**, and the links
  setting has its own editor. Style recipes stay on the Recipes screen. (#13)
- **`docs/` is published to the GitHub wiki on every push to master that changes it**, by the same
  sync barakoCMS uses. The wiki needs its first page saved on GitHub before the first run can
  succeed. (BaryoDev/barakoCMS#995)

### Changed

- **Speaks API contracts 1 to 8.** barakoCMS 5.0.0 moves the contract to 8. (#224)
- **The Roles screen names who owns each role.** From contract 8 a role belongs to one tenant or is
  a platform role every tenant shares. The list shows Platform or the tenant's handle, and a platform
  role is neither deletable nor saveable for a caller without `manage_platform_roles`, which the API
  answers 403 to; the editor says why. `manage_platform_roles` is in the capability list. For such a
  caller the editor also does not let a platform capability be added to a role, which contract 8
  refuses, and keeps one the role already holds. (#224)
- **The Users screen offers only platform roles as global roles against contract 8**, which answers
  400 to a tenant's role there. A tenant's role is given under Members on the Tenants screen. Against
  an older API every role stays on offer. (#224)
- **The Tenants list shows a tenant's status, Active, Suspended or Archived**, when the API reports
  one, and saving a tenant's domains sends that status back in place of the obsolete `isActive`.
  (#224)
- **A refusal because a field change is running on the type reads as that.** The option, currency
  and uniqueness dialogs offered to resend any 409 with `force`; contract 8 also answers 409 while a
  field change runs, which `force` does not get past, so that one is shown as a message with nothing
  to press. (#224)
- **The workflow runs screen reads a run's rollback.** Against contract 8 it shows when a run was
  abandoned, how its rollback went, what undid each action and which outputs it kept, and offers no
  retry on a run being rolled back, which the API refuses. (#224)
- **`scripts/smoke-check.sh` takes `BARAKO_API_IMAGE`**, a whole image name, so the unmocked pack can
  run against an API built locally before it is published. (#224)
- **The entry history and the workflow runs are checked as they arrive.** A body in a shape the
  console does not read (the history under `versions` instead of `items`, a run status the filter
  does not offer, a status sent as a number) now shows an error saying so, instead of an empty
  history or a run the filter cannot find. The History panel had no error state at all and showed
  "No earlier versions recorded." for a failed read; it has one now. (#40)
- **The field editor in the content type designer is built on react-hook-form and zod**, as the
  pattern for the console's forms. Nothing about what it accepts or saves changed. (#40)
- **The entries list renders through TanStack Table**, keeping the existing table styling, and
  paging, search and the filters stay on the server and in the URL. Nothing on the screen changed;
  it is the base the search, status and version work on that list builds on. (#41)

## [1.8.0] - 2026-10-09

**Speaks API contracts 1 to 7, which covers barakoCMS 4.0.1 to 4.8.0.** barakoCMS 4.7.0 moves the
contract to 7, and 4.8.0 keeps it. Against 4.7 or later this console also decides what a person may
do by the capabilities the API reports; against an older API it keeps the rule by role name. Deploy
this console before or with barakoCMS 4.7.0. (#216, #217)

### Added

- **The console asks the API what the caller may do.** Against barakoCMS 4.7 it reads `GET /api/me`
  for each access token (so again on every refresh) and tenant, and the rail, rollback, deleting
  another user's file, the tenant list, the email settings buttons and Sensitive and Hidden fields in
  every entry form decide by the capabilities it reports, as the API decides. A custom role granted
  `upload_files` gets Files, one granted `rollback_content` gets Restore, one granted
  `view_sensitive` can edit a Sensitive field. The seeded SuperAdmin role is recognised by its id,
  here and on the Roles screen, which now shows a role holding `*` as all capabilities plus its own
  content types, since `*` does not skip content rules. The Email screen is offered for
  `manage_settings`, which reads it, and its Save and test send need `manage_email_settings`.
  Against an older API, which answers 404, every screen keeps the rule by role name it had. Security
  and Devices, which are the caller's own, are offered to every signed-in caller once capabilities
  are known. (#162)
- **Known gap: `Auth:LegacyRoleFallback`.** A deployment that sets it lets the legacy role names
  through capability gates, and the API does not report the flag, so against 4.7 the rail hides
  screens such a role can still open by name. Grant the capabilities to the role, or reach the
  screen by its address, until the API reports the flag.
- **A link can open a transition.** `/content/{id}?transition=Approve`, which barakoCMS 4.8 builds
  with `{{links.transition "Approve"}}`, opens that transition's dialog on the entry page, asking
  before the move even when it takes no fields. A name the type does not declare is ignored.

### Fixed

- **The entry editor shows a value stored under another case of its field name.** An entry holding
  `title` for the field `Title` showed an empty box, and a save added a second spelling, which
  barakoCMS 4.7 refuses with a 400. The form now reads the stored key and saves under it. An entry
  that already holds both spellings shows the other one under the field with a Remove control, since
  it cannot be saved with both.
- **A connector holding a setting named like a credential can be saved again.** barakoCMS 4.7
  refuses such a setting, and the screen sent the stored settings back whole. The connector form now
  lists them, explains that a secret goes in the secrets fields, and lets each one be removed.

### Changed

- **Speaks API contracts 1 to 7.** barakoCMS 4.7.0 moves the contract to 7. The console sends no
  `Idempotency-Key`, reads no delivery route, and already shows the API's message when a write is
  refused (a malformed email, a field sent twice, a credential-named connector setting, a 403 from a
  rule), so most of 4.7 needs nothing here. A console that stops at 6 refuses that API outright, so
  deploy this console before or with barakoCMS 4.7.0.
- **An entry holding a choice the field stopped offering saves again against contract 7.** From 4.7
  the API checks only a choice that changed, so the editor no longer holds the save while the
  stored value is kept. Against an older API it still waits until another value is picked. The
  field's note now reads only that the value is not offered any more.
- **The content type builder refuses a field name another field holds in another case**, as
  barakoCMS 4.7 does.
- **`authorization` and `bearer` mask a workflow parameter as a credential**, matching the words
  barakoCMS 4.7 checks.
- **The credential words come from the API.** The workflow form and the connector form read
  `credentialNameParts` from `GET /api/meta/describe` when it is there, and keep the console's own
  list for an older API. (#215)

## [1.7.0] - 2026-10-04

**Speaks API contracts 1 to 6, which covers barakoCMS 4.0.1 to 4.6.0.** barakoCMS 4.6.0 moves the
contract to 6. This console reads the new field members, roles and tenant shapes it brings, and still
works against an older API, where the new members are absent. Deploy this console before or with
barakoCMS 4.6.0. (#207, #212)

### Added

- **Content types and entries speak the barakoCMS 4.6 field members.** The type builder sets a
  field's section, editor hint and role, a type's path on the site, a money field's currency and
  decimal places, a token field's length, and a reference that holds several entries; a stored type
  gets the same through their own endpoints, plus its uniqueness rules with the confirmation the API
  asks for when entries already share values, and the list of those entries. The entry editor groups
  fields by section, opens the block, menu or image editor the hint names (the field name stays the
  fallback), shows money with its currency, shows a token read only and never sends it, picks a
  stored file for a file field, takes a PNG, JPEG, GIF or WebP up to 64 KB for an inline image,
  keeps an ordered list of up to 100 entries for a list reference, keeps a refused save's message
  on the page with a retry for "Try again shortly", and moves a type with its own lifecycle by its
  transitions, asking first for the fields a transition requires. Against an older API the new
  members are absent and every screen behaves as before; the new endpoints answer 404 there and
  that message is shown.
- **Role editor: labelled capabilities, reference conditions and field limits.** Core capabilities,
  `view_sensitive`, `view_hidden` and `manage_all_files` are checkboxes with plain labels, and the
  platform ones say that only a SuperAdmin can give a role holding them to a user. Against API
  contract 6 each content type opens to conditions on Read, Update and Delete (a key written
  `Reference.Field` follows a reference, BaryoDev/barakoCMS#827) and to field limits
  (`readableFields`, `writableFields`, BaryoDev/barakoCMS#917). A save sends back every set,
  condition and transition rule the screen does not show, and turning a limit off sends an empty
  list, which is how the API removes it. An older API gets the grid as before. (#146)
- **Site profile fields.** The Site screen edits About, contact email, location, map link, contact
  link and social handle when the site type declares them, which the 4.6 site blueprint does.
  (#211)
- **Audit entries read as sentences.** Role, API key, membership and field access entries show
  role names beside their ids, capped lists with how many were left out, and each permission as
  its content type and actions. The raw metadata is one click away.
- **Sign in through an OpenID Connect provider, and finish any external sign-in.** The sign-in page
  offers each provider the API lists under `oidc` in `/api/auth/providers`, beside the social ones.
  The new `/auth/social` page takes the tokens or the MFA challenge the API puts in the fragment,
  wipes the fragment from the address bar first, and trades the refresh token once for the usual
  httpOnly cookie, so no token is kept in page storage. `/login?fberror=` shows the provider's
  message as plain text. Before this no external sign-in could finish in the console.
- **A Forms screen.** Settings, Forms lists every content type that can be a form, switches public
  submissions on and off, and picks the email field to verify with an emailed code (barakoCMS 4.6).
  Shown where the Forms module runs, to Admin and SuperAdmin.
- **Deliveries.** Settings, Deliveries lists what workflow actions sent, newest first: requests
  through a connector (barakoCMS 4.6) and webhooks, with status, target, attempt count and the
  API's error text. Each connector links to its own.
- **Share one entry or one page, and hand over a preview link.** The entry editor has a Share tab:
  links to that entry (with a page path, a link to that page) are created, listed and revoked
  there, and a 30 minute preview link is issued as `{site}{path}?preview=...`. The panel hides for
  someone who cannot update the entry, and on an API before 4.6.
- **Connectors take OAuth2 client credentials.** Token URL, client id, optional scope, and the
  client secret, which is write only like every other credential. Moving the token URL asks for
  the secret again, as the API does.
- **Workflows can be switched off, deleted and stopped.** The list has an on switch and a delete
  for each workflow, a waiting or running run has Cancel run, and an action can be set to stop the
  actions after it when it fails. A skipped action says which failure skipped it. The placeholder
  help lists the formats and durations the API reports. All of it needs barakoCMS 4.6; on an older
  API the controls are not shown.
- **A 429 says how long to wait** when the API sends `Retry-After`.

- **Workflow runs say whether a failure is temporary or permanent.** A failed action shows
  Temporary or Permanent from the API's `retryable`, and the list marks a run by its worst failure.
  Retry on a permanent failure asks first: "This failure will not fix itself by retrying. Retry
  anyway?" A workflow's recent runs mark a log the API calls `redacted`, with a note that
  credentials and exception messages are not stored. Both fields arrived in barakoCMS 4.2.0; an
  older API shows neither label and retries without asking, as before. A double click on Retry,
  or on "Retry anyway", now sends one request. (#150)

### Changed

- **Field sensitivity can follow capabilities.** `barako-content-form` decides a Sensitive or
  Hidden field by `view_sensitive` and `view_hidden`, with SuperAdmin by its seeded id, when the
  host passes the viewer's capabilities, and by role name as before when it does not. The console
  does not know the caller's capabilities yet, since no API route reports them, so it still
  decides by name. The masked notice no longer blames the viewer's roles. (#162)
- **Tenants no longer carry a profile.** The create dialog has no About box and the tenant type
  has no profile fields, since barakoCMS 4.6 refuses them (BaryoDev/barakoCMS#885). A domain save
  still sends the profile back to an older API that answered with it, so nothing is blanked there.
  (#211)
- **Tenant switch sends `tenant`.** The body carries the handle as `Tenant` and as `Club`, so 4.6
  and older APIs both read it.

- **Speaks API contracts 1 to 6.** The next barakoCMS release moves the contract to 6: an entry
  write that breaks a field's `validationRules` answers 400 naming the field and the rule, and
  saving a content type with a rule the API cannot apply is refused (BaryoDev/barakoCMS#927). The
  console sets no validation rules and already shows the API's message when a save is refused, so
  nothing else changes here. A console that stops at 5 refuses that API outright, so upgrade the
  console before the API.
- **A push to a branch with an open pull request runs CI once, not twice.** `ci.yml` no longer
  listens to `push`. `ci-branch.yml` takes branch pushes and calls it only when no `pull_request`
  run covers the commit, so a branch with no pull request yet still gets every job, reported as
  `Branch push / <job name>`. A merge queue group runs once too. A branch cut before this change
  keeps running twice until it takes master. (#96)

### Security

- **Next.js is 16.3.8, and `brace-expansion` is 1.1.21 and 5.0.12.** Next.js 16.3.6 fixed
  GHSA-vcvr-r3jv-pc5j, which covers 16.2.0 to 16.3.5, and 16.3.8 is the current patch. The
  `brace-expansion` versions fix GHSA-q2hr-2g5m-vwhr, GHSA-qhr7-859c-m2p7 and GHSA-6j4f-fj2g-mc7p.
  `@humanfs/node` moves to 0.16.8 for GHSA-p498-v437-472g. `npm audit` reports nothing. (#204)

### Changed

- **The build no longer downloads its fonts.** Sora, Manrope and JetBrains Mono are files in
  `src/app/fonts/` with their SIL Open Font License texts, loaded with `next/font/local`, so
  `next build` passes with no network. They are the same files Google Fonts served, so ASCII and
  Latin-1 text, ñ included, renders as before. ESLint refuses `next/font/google`, and CI builds the
  image with the two Google Fonts hosts unreachable. (#196)
- **Monospace text loses its non-Latin-1 glyphs.** `next/font/google` also shipped the Latin
  Extended, Cyrillic, Greek and Vietnamese files of each family, and only `latin` is vendored. It
  shows where the console prints user data in the mono face: entry and block JSON, request bodies,
  error messages, page paths. Polish, Turkish, Cyrillic, Greek and Vietnamese characters there now
  come from the system font, mid-word, so columns no longer line up (a 22 character Polish sample
  measured 176px before and 169px now). Body text was already the system font. (#196)
- **The font preview on Site, Theme no longer finds `JetBrains Mono` in the console itself.** The
  bundled mono face is now named `jetbrainsMono`, so typing `JetBrains Mono` previews in that font
  only on a machine that has it installed. `Manrope` and `Sora` still match. (#196)

## [1.6.0] - 2026-09-29

**Speaks API contracts 1 to 5, which covers barakoCMS 4.0.1 to 4.5.0.** barakoCMS 4.5.0 moves the
contract to 5: only a platform administrator changes a user's global roles, removing SuperAdmin takes
a SuperAdmin, and the last SuperAdmin keeps the role (BaryoDev/barakoCMS#1028). A console that stops
at 4 refuses that API outright, so deploy this console before or with barakoCMS 4.5.0. (#200)

### Fixed

- **The markdown preview escapes text after an opening raw tag.** Text written after an opening
  script, pre, style or textarea tag is now escaped like any other text. A link to `//host` or
  `/\host`, or one whose destination holds a character reference, is dropped with its words kept. Every
  preview link that opens a new tab carries `rel="noopener noreferrer"`, relative and anchor links
  included. (#197)
- **`env-config.js` carries only variables whose name starts with `NEXT_PUBLIC_`, and each value is
  a JSON string.** A variable whose name or value only contained `NEXT_PUBLIC_` used to be written
  too, and a quote, backslash or newline in a value broke the file. Newlines are kept as `\n`. A name
  starting `NEXT_PUBLIC_` with characters other than letters, digits and underscores is left out,
  with a line on stderr. `scripts/check-env-config.sh` proves both, in preflight and CI. (#198)
- **Signing out revokes the session on the server even when the access token has expired.** With no
  access token, or an expired one, sign-out refreshes from the cookie once and then calls logout with
  the new token. A 401 on a token that looked live gets the same single retry. If the server still
  does not confirm, this tab is signed out anyway and a notice says the server sign-out could not be
  confirmed. From sign-out until the next sign-in, nothing refreshes on its own, so a query refetching
  after sign-out can no longer sign the tab back in. (#199)

### Changed

- **A refused role change on the Users screen says why.** The toast shows the API's message, such
  as the one for removing the last SuperAdmin. A bare 403, which contract 5 answers to an Admin whose
  role comes from a tenant membership, says that only a platform administrator can change global
  roles and points to Members on the Tenants screen. (#200)
- **Admins get the Tenants screen for its members list.** The rail offers Tenants to Admin as well as
  SuperAdmin. For anyone but a SuperAdmin the screen shows only the members of the current tenant:
  the tenant list and New tenant, which the API answers for SuperAdmin only, are not shown or fetched.
  (#200)
- **The Files screen checks an upload the way the API now does.** The type has to be exactly PNG,
  JPEG, GIF, WebP, AVIF or PDF (parameters and case aside), where a type that only started with one
  used to pass, and the file's first bytes have to match that format. A file that fails says so
  before it is sent, for example "This file's contents are not a PNG image.", in the upload dialog
  and for a dropped file. Pairs with BaryoDev/barakoCMS#1032. (#201)
- **The README and quickstart say what is true at 1.5.0.** The README has a table of which barakoCMS
  releases each console accepts and which contract each release sends, a configuration reference,
  and the rail's screens. The quickstart pins barakoCMS 4.4.1 with console 1.5.0, sets a sub-path with
  `CONSOLE_BASE_PATH` on the published image, passes `PUBLIC_PRESS_URL` through, and runs `db-assert`
  before an upgrade. (#183)

## [1.5.0] - 2026-09-25

**Speaks API contracts 1 to 4, which covers barakoCMS 4.4.0.** That release keeps the contract
at 4. Limiting an API key to content types needs 4.4.0; against an older API the control stays hidden.

### Added

- **Tokens, tones and style recipes.** The Theme screen edits `Tokens` (named colours, lengths and
  font stacks, with a swatch, a length bar or a font sample) and `Tones` (an ink, a background and an
  edge, each a token, a colour slot or a colour, with a preview chip). A new Style recipes screen
  edits `StyleRecipes`: a name, optional classes, and properties picked from barakoPress's allowed
  list, each a value that can name `{token}` or `{colors.surface}` and the like, with a live preview
  of a sample block. Names and values are checked with barakoPress's own patterns, and a save that
  would store something the site drops is refused. In the block form, every tone field offers the
  tenant's tones, and a `recipe` field suggests its recipe names while still taking a bound value.
  The site type needs the three JSON fields; without one the screen says so. Recipes need
  barakoPress with style recipes (barakoPress#131). (#182)

- **The block form edits list and group fields.** barakoPress publishes `list` and `group` fields in
  its version 2 block schema, and 1.4.0 edited them as JSON. A list is now its entries, each edited
  as its kind: a box per text, link or number, and a row that opens to a sub-form for a group. Add,
  Remove, Move up and Move down work from the keyboard, focus stays on the entry that moved, and the
  list's `min` and `max` hold Add and Remove back. A group is a sub-form. They nest three deep, as the
  site reads them, the Use data control is on every text box inside them, and a list or group bound
  whole to data shows its placeholder. What is wrong is said where it is: a list with too few
  entries on the list, a missing part on the entry, and the row counts it. A schema with no list or
  group draws the form as before. (#181)

- **An API key can be limited to content types.** The new key dialog lists the content types beside
  the scopes, with the note that a key limited to types can only use
  `POST /api/collections/{type}/push`, and the list shows each key's types, or Any. That is the key a
  repository's CI holds to push a changelog or a contributor list. A key with no type chosen is sent
  with the body it always was. The control shows only against an API that knows the field: a listed
  key carrying `contentTypes` says so, and with no key to read, barakoCMS 4.4.0 or later. An older API
  ignores a field it does not know and would mint a key with no limit, so if one ever answers without
  the types, the console revokes that key before it can be copied and says why. (#184)

## [1.4.0] - 2026-09-21

**Speaks API contracts 1 to 4, which covers barakoCMS 4.3.0.** That release keeps the contract at 4.

### Added

- **Content types are where writing starts, and a type opens its entries.** A content type card
  used to lead to the field designer, which is the one screen an editor has no use for. Opening a
  type now opens its entries, with the fields a second link beside it, and a type holding a single
  entry opens that entry. The screen shows cards or a compact list, remembered per browser, with a
  search and a sort by name, field count or last edited, and Single entry and Public badges on each
  type. The entries screen keeps the type, the search, the status and the page in the URL, so the
  link opens the same screen it was copied from, and names the type with a way back to the list of
  them. The crumb above an entry now reads the entry's title instead of its uuid. The markdown
  toolbar gained Quote, which it had always been documented as having. (#138)
- **The content form is a package.** `packages/content-form` draws the form from a content type
  definition and imports nothing from the console, so the portal in #4 renders the same form without
  a copy of it. Field sensitivity moved into the package and is decided before any host control
  runs: a field a viewer's roles cannot read is drawn read only with a line saying why, rather than
  as an editable box whose edits the API silently discards. The console keeps the controls that need
  data the package does not fetch, and hands them in. A `string` field is a single line now, which
  is what the type means; it was a two row textarea. MIT, with its own LICENSE, because a package is
  bundled into its consumers' builds. (#5)

- **Uploads run in the background, with a tray that follows you.** Pressing Upload used to hold the
  dialog open until the API answered, so a 10 MB image on a slow connection took the screen with it.
  The dialog now hands the files to a queue and closes, and a tray in the corner of every screen
  lists what is queued, what is uploading with its progress, what finished and what failed. A
  refusal keeps the API's own reason on its row, with Retry and Dismiss beside it. Two files upload
  at a time, so a batch does not saturate the connection, and several can be chosen at once or
  dropped anywhere on the Files screen. Closing or reloading the tab while an upload is in flight
  asks first, since an upload dies with its page, and each finished file appears in the list without
  a reload. (#133)
- **An image can be checked before it is uploaded and looked at afterwards.** The upload dialog
  draws the image you chose, from the file on your machine, before anything is sent; a PDF still
  shows its name and size. On the Files screen a thumbnail is now a button that opens the image
  fitted to the screen, with its name, its size, the size of the copy on screen and the public link
  when it has one. The viewer asks the API for the resized copy that covers the screen rather than
  the original, so opening a 4 MB photo does not download 4 MB, and a private file loads through the
  same signed-in request the thumbnail already used. (#132)
- **The rail lists the modules the deployment actually runs.** The Modules group was a fixed list of
  six items shown to everyone, so a deployment without Accounting still offered an Accounting link
  that led to an empty screen. The console now reads `GET /api/modules` and leaves out the item for
  any module the API does not report as running. Until that call answers, and for a caller it
  refuses (it needs SuperAdmin or Admin) or that it fails for, the rail is exactly what it was, so
  nothing flickers or disappears on a slow or unreadable response. The Pages screen learns the same
  way instead of reading a 404 as an answer, and keeps the 404 as its fallback. (#161)
- **The block editor picks data bindings, and saves blocks for reuse.** Beside any block field a
  site says takes one, a Use data control builds `{{scope.Field | format ?? fallback}}` from a scope,
  a field, a format and a fallback, so nobody types a brace. The scopes and formats come from the
  site's own `/api/blocks`, and the fields from `GET /api/content-types`, so a deployment that adds
  either gets it without a console release. Removing a bound field from a content type marks every
  block that uses it and says what the page will show instead. The palette groups blocks by the
  layer the site publishes, and a block can be saved as a named block for the tenant, stored in the
  `Presets` site setting and offered on every page. Needs a barakoPress publishing schema version 2
  (BaryoDev/barakoPress#33); against one that publishes version 1 the editor is exactly what it was,
  with no picker, no marks and no extra API reads. (#140)

### Changed

- **One save flow for a refused write, not three.** A 412 was answered in three places in three
  ways: the entry editor raised a banner and stopped, the Site and Theme screens merged each edited
  key by hand, and Pages threw and reloaded the tree. Entries, Site, Theme and Pages now write
  through one flow: write, and if the server refuses, read what is stored, move the edit onto it key
  by key, and write again. So a change somebody else made to a field you did not touch survives your
  save instead of costing you a round of copy and paste. A field you both changed is named and the
  save is refused, with the same two answers everywhere: take their version, or keep yours over it.
  Saving a reusable block turned out to be a fourth answer to the same refusal, and goes the same
  way now. `rebaseMapEdit` moves out of the site library to `lib/rebase.ts`, where every screen can
  reach it. (#164)
- **The share links panel takes a scope, and reads the maximum expiry from the API.** The panel
  used to know only the whole site and to own the expiry rules itself: the day choices, the 30 day
  default and the 90 day clamp were console constants. It now takes a scope that carries the
  endpoint, the wording and how to build the link, and the Site screen passes the site scope, so the
  entry and page scopes in BaryoDev/barakoCMS#857 need a builder beside `siteShareScope` and no
  second panel. The longest expiry is read from `maxExpiryDays` on the list response, and the
  choices, the starting value and the clamp all follow it. No barakoCMS reports that field yet, so
  the 90 days its create validator enforces is the fallback and is what runs today. (#163)
- **The base path is set at container start, not at build.** `BARAKO_BASE_PATH=/barakocms` on the
  published image serves the console under that prefix; leave it unset and it serves the domain root
  as before. Next resolves `basePath` and `assetPrefix` during the build, so the image is built
  against a placeholder prefix and `entrypoint.sh` writes the real one into the build output before
  the server starts. Serving a console under a path no longer needs its own image. The value has to
  be `/segments` of letters, digits, dot, underscore, tilde or hyphen; anything else is refused at
  start rather than written into the bundle. Building with `--build-arg NEXT_BASE_PATH=/path` still
  bakes it in, and an image built that way ignores `BARAKO_BASE_PATH` and says so in its log. (#167)
- **The playground image is the published image with configuration on it**, not a second build of
  the console. `Dockerfile.playground` adds two `ENV` lines to the digest the release just pushed,
  so `:playground` and `:latest` hold the same code. It goes away when the playground's own deploy
  sets `BARAKO_BASE_PATH` itself. (#167)

### Fixed

- **A save could write over somebody else's, with the banner on screen saying it had not.** The
  entry editor sent the version and the ETag of its latest read rather than of the read its edit was
  built from. So after the conflict banner appeared, pressing Save wrote this editor's older
  document under a precondition the server was happy with, and the other change went with no error
  anywhere. It sends what it read now, which is what lets the server refuse it. The Site and Theme
  screens had the same hole through a different door: edits were laid over the freshest read and the
  save carried that read's version, so a field both people changed was written with nothing to
  notice it. (#164)
- **The entries list showed version 0 as if it were a version.** The API sends 0 for an entry with
  no event stream behind it, which is every seeded row on a fresh deployment, and that means the
  server has no version rather than the entry being at version zero. The V column now leaves the
  cell empty for 0, the same as for an API too old to send a version at all. (#10)
- **A secret shown once outlived the dialog that showed it.** The API key, the two-factor setup key
  and the recovery codes were left in the TanStack mutation cache for five minutes after the screen
  closed, where anything else in the page could read them back and a navigation did not clear them.
  Every mutation that returns a secret now spreads `SECRET_MUTATION` (`gcTime: 0`) and the screen
  resets it as soon as the value is in component state, so the only copy left is the one on screen
  and closing the panel is what removes it. Share links already did this; the other three did not.
  All four now render through one `RevealOnce` component, so the copy button, the "cannot be shown
  again" wording and the dismiss behaviour are the same on each. (#165)
- **A route rendered on demand under a base path asked for `/env-config.js` at the domain root.**
  The root layout read `NEXT_BASE_PATH`, which only the builder stage ever set, so prerendered pages
  carried the prefix and pages rendered per request did not. It reads `NEXT_PUBLIC_BASE_PATH` now,
  which is compiled into the output and rewritten at start with everything else. (#167)

## [1.3.0] - 2026-09-18

### Changed

- **Speaks API contracts 1 to 4.** barakoCMS 4.2.0 moves the contract to 4: a locked account is answered
  like a wrong password (BaryoDev/barakoCMS#640) and a content type holds at most 200 fields
  (BaryoDev/barakoCMS#650). This console works against 4.1.x and 4.2.0, so upgrade the console before
  the API.

### Added

- **API keys offer the `content:destructive` scope.** Erasing an entry and rolling one back now need
  it, and `content:write` says it does not cover them. The new key dialog warns when that scope or
  `*` is picked. Needs BaryoDev/barakoCMS#863; an older API refuses the scope with its own message.
- **Site mode, the holding page and share links on the Site screen.** A Mode select (Live or
  Holding, unset reads as Live, a choice field's own options when it has them) with a note that
  Holding changes what visitors see and hides nothing at the API. A holding page picker from the page
  tree, empty for the default holding page, typed as a path when the Pages module is off. A Share
  links panel creates a link with a label and an expiry of 1, 7, 30 or 90 days, shows
  `{site address}/_share#{key}` once with a copy button, lists each link as active, expired or
  revoked with when it was last used, and revokes after a confirmation. Mode and holding page show
  only when the site type has those fields, and the panel is hidden when
  `/api/site/share-links` answers 404. Needs BaryoDev/barakoCMS#850. (#147)
- **Pages has a tree.** `/pages` shows the page tree from `GET /api/pages/tree`: drag a page, or use
  its move buttons, to reorder it or put it under another page, with the new path shown while
  dragging. Each move saves through the ordinary content update with `If-Match`, writing
  `NavigationOrder` and `ParentPage`. The API's refusal (a cycle, too deep, a reserved slug) is shown
  on the row, and a 412 reloads the tree and says someone else changed the page. Rows show status and
  path, switch the navigation flag, change the slug, add a page under a page, and open the entry.
  After a move or slug change that changes addresses, the screen offers a redirect from each old
  path. A 404 says the Pages module is not enabled, and a contract other than 1 lists the pages flat.
  Needs BaryoDev/barakoCMS#826. See `docs/pages.md`. (#91)
- **A page's blocks are edited as blocks.** A json field named `Blocks` gets a list built from the
  block schema the site publishes at `/api/blocks`: add from a palette, drag or use Move up and Move
  down to reorder, remove, and a form per block using the same controls as entry fields, with blocks
  nested in a `slots` field such as columns. What the site would refuse to render is marked on the
  row and the field. A block of a type the site does not list is shown read-only and saved as it was.
  Set `NEXT_PUBLIC_PRESS_URL` to turn it on; without it, or when the schema cannot be read, the field
  stays the JSON editor. See `docs/blocks.md`. (#90)

- **Choice fields.** The content type designer offers a Choice type: options with a value and a
  label, reordered by dragging or with the move buttons, and whether the field holds several values.
  Values that differ only in case are flagged before the API refuses them. In the entry editor a
  single choice is a radio group up to five options and a select beyond that, and a multiple choice
  is checkboxes. Clearing an optional choice leaves the value out of the save. A stored value the
  field no longer offers is marked "not offered any more" and the save waits until it is changed.
  A type's detail screen edits a choice field's options later through
  `PUT /api/content-types/{name}/fields/{field}/options`; when entries hold an option being removed,
  the API's message and entry count are shown with a Remove anyway button that resends with `force`.
  A saved query filters a choice by option; the entries list waits on BaryoDev/barakoCMS#825 for a
  field filter. Needs BaryoDev/barakoCMS#820; an API without the choice
  type refuses the content type and the page shows its message. (#136)

- **Site and Theme screens.** Site edits a tenant's name, tagline, address, locale, logo, footer logo,
  favicon, share image, top bar, header links, footer columns and social links; image fields can pick a
  public image from Files. Theme edits the colour slots and site colours, fonts, corner radii, widths,
  visitor variants and colours per option, with a preview of a header, card, dark band and prose block.
  Each text colour is measured against its background, and a pair below WCAG AA is flagged but never
  blocks the save. Both edit the one entry of the `site` type and send the whole stored document back,
  so neither wipes what the other saved. A tenant without the type is offered the site blueprint, which
  needs barakoCMS after 4.1.0 (BaryoDev/barakoCMS#797). A link the renderer would drop is flagged, and a
  stored value not in the documented shape is shown as JSON rather than trimmed to fit. (#134)
- **Tenants shows and edits each tenant's domains.** A domain another tenant holds is refused inline with
  the API's own sentence naming that tenant. The save sends the rest of the tenant back unchanged, since
  the endpoint overwrites every profile field. Needs BaryoDev/barakoCMS#796; an API that reports no
  domains shows that instead of an edit button. (#134)
- **Resolving an error asks for a reference and remarks.** Resolve on the Errors screen opens a dialog
  with an optional reference (a pull request or ticket link, or a number such as `AB#1234` or
  `PROJ-42`) and optional remarks. The error details show who resolved it, when, and both fields, with
  an http or https reference as a link. Needs BaryoDev/barakoCMS#790 to store them; an older API
  ignores the extra fields and resolves as before. (#130)

### Changed

- **barakoBrew is MIT.** `LICENSE`, the `license` field in `package.json` and the image's
  `org.opencontainers.image.licenses` label say MIT from this release. Releases up to and including
  1.2.0 keep MPL-2.0. The contributor terms in `CLA.md` now name barakoBrew rather than barakoCMS,
  state MIT, and grant a patent licence of their own, since MIT carries none. Follows the licence
  rule in BaryoDev/barakoCMS#815. (#135)

### Fixed

- **An expired session keeps the base path.** When a token refresh failed, the console sent the
  browser to `/login` at the domain root, so a build with `NEXT_BASE_PATH` (the playground and
  barakocms.com) left the console. It now goes to `{base path}/login`.
- **The PWA installs screen crashed on load** with `filter is not a function`. It read
  `GET /api/pwa/installs` as a bare list, but the API returns the paged envelope and has since
  barakoCMS 4.0.0. The screen now reads `items`, asks for the largest page the API serves (100), and
  takes the device count from `totalItems`, saying so when there are more devices than the table
  shows. (#128)
- **Import says when a large sheet cannot be imported in full.** The analyze step returns at most 500
  rows and the import is built from those, so the rows after them were never imported while the page
  said a large sheet was imported in full. The Import step now names how many rows will be left out
  and asks for a confirmation first. Importing a whole sheet on the server is BaryoDev/barakoCMS#870.

- **The Kubernetes health panel is hidden when the API has no Kubernetes endpoint.** A 404 from
  `GET /api/monitoring/k8s` now hides the panel instead of showing an unnecessary error state.
  Other API failures remain visible with a retry action. (#103)

## [1.2.0] - 2026-09-14

**Works against barakoCMS 4.1.0, and speaks API contracts 1 to 3.** The grouped action picker below
needs a barakoCMS release that includes BaryoDev/barakoCMS#783, which reports a group for each
workflow action kind. That is merged and not yet released. On 4.1.0 the picker shows the flat list
it showed before, and nothing else depends on it.

### Added

- **Files shows a thumbnail for each image.** It is the API's 160px copy (`?w=160`), never the
  original, so a page of uploads costs kilobytes rather than megabytes. A public image loads from
  the anonymous route with a srcset; a private one is fetched with the session's token in a header
  and shown from a local object URL, so the token never appears in a URL. PDF, GIF and AVIF files,
  which the API does not resize, show an icon instead of downloading the original. The console
  still has no image optimiser and ships no image binary (#80).
- **A navigation menu is reordered without editing JSON.** The `Items` field of a `menu` entry is
  a list now: add and remove items, move them up and down, nest one under the item above and move it
  back out, all from the keyboard. The saved value keeps each item's keys and casing and changes only
  order and nesting, one level deep, which is what `public.menu()` in the client reads. A value the
  list cannot show without losing part of it stays in the JSON editor. The shape and the naming
  convention are in `docs/menus.md` (#86).
- **Files has a screen.** `/files` lists the tenant's uploads 20 at a time with name, type, size,
  visibility and upload date. Upload states the API's rules (PNG, JPEG, GIF, WebP, AVIF or PDF, up
  to 10 MB) and refuses a file that breaks them before sending it; a refusal from the server, such
  as the virus scanner's, is shown in the dialog. Delete asks first, and when entries still use the
  file it names them and deletes only on "Delete anyway". A public file has a copy link button.
  Delete is offered on a file to its uploader, Admin and SuperAdmin, which is who the API allows.
  An account the API refuses the list to is told so, with no upload control. The rail lists Files
  under Modules for Admin and SuperAdmin (#3).
- **A content type that holds one entry is edited on one screen, not a list.** barakoCMS 4.1.0
  marks such a type with `isSingleton` and refuses a second create. The console now lists each one
  in the rail under Entries and opens it at `/content/singleton/{type}`. With no entry yet, the first
  save creates it; after that the same screen edits it, with schedule and history. Links that used
  to open the list or the new entry form for such a type (the type's own page, `/content?type=`,
  `/content/new?type=`) land on that screen instead, and a type can be created with the flag on
  (#89).
- **A markdown field is a composer with a preview, not a bare textarea.** Write and Preview tabs,
  a toolbar for bold, italic, heading, link, list and code, and a word count. The preview renders
  with barakoPress's rules, so raw HTML shows as text and a link that is not http, https, mailto or
  relative keeps its words and loses its destination. The saved value is the text as typed; toggling
  the preview never writes to it. `text` and `richtext` fields are unchanged (#85).
- **A webhook workflow can be built from the new workflow form.** `Published` is offered as a
  trigger next to Created, Updated and the type's transitions. An action's optional parameters get
  inputs marked "(optional)", read from the example configuration the API publishes with each
  action, which is where the Webhook action names `Secret`. A parameter the API redacts on read
  (secret, token, password, API key and the like) is a password input with a hint that it will not
  be shown again, and a blank optional parameter is left out of the request rather than sent empty.
  The saved workflow says "Secret: set, not shown". The API never returns the value and has no
  update endpoint, so replacing a Secret means recreating the workflow. The trigger selects and the
  action picker have accessible names (part of #87).
- **The action picker groups kinds under Content, Delivery, Comms, Data and Flow.** The console no
  longer keeps its own list of action kinds: it shows what `GET /api/workflows/actions` returns,
  keeps the API's order inside a group, leaves out empty groups, and puts a missing or unknown group
  under Other, last. An API that sends no group, barakoCMS 4.1.0 included, gets the flat list with
  no headings. The Request action is drawn with the connector icon rather than the fallback (part
  of #50).

### Changed

- **The image is published as `ghcr.io/baryodev/barako-brew`.** It was the last place the old name
  survived. Every tag (`latest`, `<version>`, `dev`, `dev-<sha>`, `playground`,
  `playground-<version>`) is also pushed as `ghcr.io/baryodev/barako-admin` pointing at the same
  digest, and the publish job fails if the two names disagree. **`barako-admin` stops at 2.0.0**;
  move compose files and deploy scripts to `barako-brew` before then. Tags already pulled under the
  old name stay resolvable (#84).
- The unmocked pack runs against a pinned API image on pull requests, the merge queue and pushes
  (`barako-cms:4.1.0`, read from `.github/barako-api-version`), and against `barako-cms:master`
  nightly and on demand. A failed nightly opens or comments on one tracking issue.
  `scripts/smoke-check.sh` defaults to the same pin (#58).
- CodeQL runs on merge queue batches and on every pull request, markdown-only ones included, so it
  can be a required check (part of #26).
- Every third-party action in the workflows is pinned to a commit SHA, with its tag in a comment
  (#59).
- Every accessibility scan checks that reduced motion is on and waits for animations to settle
  before it audits the page (#92).
- CodeRabbit no longer reviews every pull request on its own, matching barakoCMS. Commenting
  `@coderabbitai full review` still asks for one (#60).

### Fixed

- **Import a spreadsheet sends the file.** The shared API client defaults to a JSON content type,
  and axios turned the upload form into JSON, so the analyze request reached the API with no file.
  The client now drops that default for any form body, so the browser sends multipart form data
  with its boundary. File uploads used to work around this on their own request and now rely on the
  same rule (#119).

## [1.1.0] - 2026-09-12

### Changed

- **The console speaks API contract 3, and has to ship with barakoCMS 4.1.0.** That release refuses
  a role named `SuperAdmin`, `Admin`, `HR` or `User` on create and on update, because a custom role
  taking one of those names inherited a full authorisation bypass and, through the role claim in the
  JWT, switched off field-level sensitivity masking as well (GHSA-2522-rpv2-6p99). Refusing a request
  the API used to accept tightens validation, so `X-Api-Contract-Version` moves to 3
  (BaryoDev/barakoCMS#740). Nothing else in the console changed: the refusal arrives as a 400 with a
  ProblemDetails reason, which `apiErrorMessage` already reads, the same path that surfaces the
  slug-uniqueness refusal below. Contracts 1 and 2 stay supported.

- **The console speaks API contract 2 as well as contract 1, and has to ship with the barakoCMS
  release that moves to 2.** That release enforces slug uniqueness within a content type, so a
  create, an update, a rollback or an import row carrying a slug another entry already holds is
  refused with 400. Tightening request validation is a breaking change to the HTTP surface, so the
  API moves `X-Api-Contract-Version` to 2 (BaryoDev/barakoCMS#717). The console refuses to render at
  all against a contract version it does not speak, so a console pinned to 1 shows one page of
  explanation instead of the product the moment that API is deployed. Contract 1 stays supported:
  every released API sends it, and a rolling upgrade answers with both at once. Nothing else about
  the console changes, because contract 2's only behavioural difference is a refusal, and the entry
  form, the version rollback and the importer already render the server's own sentence when a write
  is refused.
- A pull request red only because its base is old now fixes itself. When master moves, any open
  pull request that is behind it and failing gets its branch updated and CI runs again. `minio/minio`
  being removed from Docker Hub failed the API repository's integration suite on every branch at
  once, and after the fix landed there two pull requests stayed red for a reason that was already
  fixed until somebody worked it out by hand. Nothing is merged and no job is retried: a retry hides
  a flake, where rebuilding on a newer base rules out one cause and leaves a real failure visible.
  Green-but-behind is left alone, and the `no-self-heal` label opts a branch out.

### Fixed

- A reference field is a search over the content type it points at, not a box for pasting a GUID
  into. The API has always sent `referenceType` naming that type, and the console's
  `FieldDefinition` dropped it on the way in, so Author, Category and every other relation could
  only be set by typing an id. Entries read as their titles now, the search runs on the server, and
  a definition that names no target type keeps the id box it had. Additive: no contract change, and
  the supported API range does not move. `smoke/reference-fields.spec.ts` holds the server to
  sending the field, since nothing mocked can.
- A reference that could not be read says which of the two things happened. "This id does not
  resolve to an entry" used to be the answer to every failure, including a timeout or a 500, which
  told an editor their data was broken when the connection was. A 404 keeps that sentence, anything
  else renders the server's own and offers a retry, and a failed entry list now says so instead of
  reporting that the target type holds no entries. Closing the picker returns focus to the field
  that opened it, on both exits, rather than dropping a keyboard user at the top of the form.
- The smoke pack refuses to send the seeded administrator's token over plain HTTP to anywhere but
  this machine. `SMOKE_API_URL` is an override four specs read, and it could name any origin, so an
  `http://` value pointing off-box put a working administrator credential on the wire in clear and
  the run passed. `smoke/api-url.ts` checks it once for all four: https anywhere, plain http to
  loopback only, and a failed run naming the reason otherwise.
- `scripts/preflight.sh` runs every gate a laptop can run, in the order CI runs them, and names the
  ones it could not. CI's jobs are independent and the unmocked pack takes twelve minutes to stand up
  a database and build the console, so a mistake the thirty second job could have caught was costing
  a push and a wait. The two Playwright configs now pin `testMatch` to `.spec.ts` and
  `src/test/runner-globs.test.ts` holds that line, because vitest collects `*.test.ts` everywhere and
  Playwright's default collects it too: a unit test written next to a pack's specs was loaded by
  Playwright, which died importing vitest before running one of them.

## [1.0.0] - 2026-09-09

**Works against barakoCMS 4.0.1 and later.** It cannot drive 3.21: 4.0 moved enums to strings, put
lists in an `items` envelope, returns ProblemDetails, answers 401 on a failed sign-in, and serves
content types at `/api/content-types`. It refuses 4.0.0 from a different origin to the API, which is
every ordinary deployment: the console reads the contract version from a response header, and 4.0.0
sends that header without exposing it to script, so the console cannot see it and stops rather than
half-working. 4.0.1 exposes it.

The first release of the console as its own product. The code is not new, it shipped inside the API
repository for a year, but nothing about how it was built, tested or published survived the split
until now. This release is the console becoming something that can be depended on: it has a version,
it says what it is licensed as, its tests run before it ships, and the image it publishes is built
from a commit anyone can point at.

### Added

- A CI suite that actually runs on `master`: lint, typecheck, 291 unit tests, Playwright with an axe
  pass, an image build, an SBOM, and an unmocked run of the console against a real API image.
- CodeQL, Dependabot for npm and Actions, issue and pull request templates.
- `LICENSE` (MPL-2.0), `SECURITY.md`, `CODE_OF_CONDUCT.md`, `CLA.md` and `CONTRIBUTING.md`, with
  `AGENTS.md` as the coding standard both people and agents read.
- `quickstart/`, a compose file that brings up Postgres, the API and the console from published
  images with nothing to build.
- A gate that fails the build when an image in the repository carries provenance or identity
  metadata. The design screenshots each arrived with a 5,758 byte C2PA manifest naming the tool that
  made them, and every text-reading check was green over them.
- `docs/design/barakobrew-2026/`, the redesign handoff, its prototypes and an audit of every screen
  against the code as it stands.
- A gate that refuses to publish a tag serving only one architecture, and a CI job that proves the
  gate can fail. `barako-admin:3.21.0` is `linux/amd64` only, so `docker pull` of the version the
  documentation pins fails on Ampere, Graviton and Apple Silicon. The check reads the pushed
  manifest rather than the build config, because the config being right is not evidence the push
  was, and CI runs it against that known-bad tag on every pull request so its failure has been
  watched rather than assumed.
- The console refuses to start against an API whose contract version it does not speak, naming both
  numbers and which one to change. barakoCMS sends `X-Api-Contract-Version` on every response, 401s
  included, so the check needs no request of its own and covers the sign-in page too. A missing header
  counts as incompatible: it means an API old enough to predate the contract version entirely.
- A test that checks every enum this console mirrors against the server's own declaration, so a value
  added on one side cannot sit unnoticed on the other.
- Two licence gates. `scripts/check-licences.sh` reads the installed tree and fails on anything
  outside the permissive allow list, proven in CI against a scratch install of `ffmpeg-static`, which
  is GPL-3.0-or-later. `scripts/check-image-licences.sh` reads the published image, which is a
  different question: the runtime stage copies Next's traced output rather than `node_modules`, so the
  tree being clean is not evidence the image is. Rules that cannot be automated, no runtime licence
  gates and a maintenance check, are a checklist in `CONTRIBUTING.md` and a line in the pull request
  template.
- `CODEOWNERS`.

### Fixed

- The editor no longer loses an unsaved draft. A newer version of an entry arriving in the
  background (a refetch after `staleTime`, on window focus) replaced every field with the other
  person's values, with no error and no race involved. It now keeps what you typed and asks.
- Two editors no longer overwrite each other. The entry editor sends `If-Match` with the `ETag` it
  loaded, so a save against a version somebody else has already changed is refused and the editor
  says so, rather than the last writer winning in silence. It needs barakoCMS 4.0.1, which is the
  first release to let a browser read that header.
- The image ships no LGPL binary. Next's image optimiser wants `sharp`, whose prebuilt libvips
  binaries are LGPL-3.0-or-later, and it arrives as an optional dependency of Next itself, so 27MB of
  it was traced into the published image while the licence audit read direct dependencies and said
  there was no copyleft. The optimiser is off, because nothing here renders a remote image: the one
  `<img>` is an MFA QR code delivered as a data URL. Turning it off is not sufficient on its own, so
  `sharp` is excluded from output tracing as well, and a CI gate now reads the built image rather than
  the dependency tree, refusing copyleft and anything that does not say what it is licensed as.
  `THIRD-PARTY-NOTICES.md` states the artifact's position and ships at `/app/` inside the image, since
  a claim about what an image redistributes is worth little if it only exists in a repository nobody
  pulls. Where resizing belongs when the redesign needs it is an open spike.
- The field picker carries all 20 field types, grouped, and resolves the registry's aliases. It was
  three short, so three types the API accepts could not be chosen here.
- The five status states live in one module instead of being spelled out per screen, which is what let
  them drift apart.
- The default API URL is port 5005, the port the quickstart actually publishes. It was 5006, so the
  first thing a newcomer saw was a console that could not reach its API.
- Both configured Playwright projects run. They were declared and never selected, so a second browser
  was carried in the config and exercised nowhere.
- A refused save says so on the page rather than only in a toast that has gone in four seconds.
- `scripts/verify-runtime-config.sh` restores `public/env-config.js` when the verification fails.
  It moved the real file aside and exited before the restore, so a failing run left the working tree
  without its config. Fixed by [@kasapdev](https://github.com/kasapdev).
- Both scripts resolve paths from the repository root instead of one developer's home directory.
- ESLint no longer reads the vendored design prototypes, which is what turned the repository setup
  red and got it abandoned.

### Changed

- The npm package is `barakobrew`, not `admin`, and carries a real version. It is what appears in
  `npm audit`, the SBOM, and every CI log line.

[Unreleased]: https://github.com/BaryoDev/barakoBrew/compare/v1.16.0...HEAD
[1.16.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.16.0
[1.15.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.15.0
[1.11.4]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.11.4
[1.14.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.14.0
[1.13.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.13.0
[1.12.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.12.0
[1.11.3]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.11.3
[1.11.2]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.11.2
[1.11.1]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.11.1
[1.11.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.11.0
[1.10.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.10.0
[1.9.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.9.0
[1.8.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.8.0
[1.7.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.7.0
[1.6.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.6.0
[1.5.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.5.0
[1.4.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.4.0
[1.3.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.3.0
[1.2.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.2.0
[1.1.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.1.0
[1.0.0]: https://github.com/BaryoDev/barakoBrew/releases/tag/v1.0.0
