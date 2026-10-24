# Client and proposal monitoring

This is separate from the engineering/pricing Sheet import. It writes client assessment
and proposal records to one private `Monitoring` tab, and archives the exact saved proposal
PDF in the owner's Google Drive folder. No client list, Google credential or service-role
key is returned to public visitors.

## Recorded deployment and verification history

Database capture and the `client-monitoring` function were deployed to the verified active
`Solar Solutions v2` project (`yntqntptdxbqddcwxhgs`) on 2026-10-22. Migration
`20261022092616_client_monitoring` captures existing and future assessment/proposal/email
records. Live transaction checks verified assessment, finalization and proposal capture;
test records were rolled back. Anonymous/list/worker authorization checks passed.
The existing proposal-number sequence search path was repaired after the live verification
found it prevented new proposal finalization. The email function is deployed as version 21;
automatic requests recognize already-sent documents while manual resends retain authorization
and rate limits. `client-monitoring` is deployed as version 5; initialization now supports
imported native Google Tables and preserves their fitted column widths.

The native Google Sheet was created and verified on 2026-10-23:
`1gC-1FZ4Whw5yJNN-UpSjNtrSaXGdxyEpg05QA99WLcQ`. Its `Monitoring` tab has the exact
20-column integration contract and no fabricated records. The Sheet ID is saved in the
private database settings and the Sheet is inside the owner-provided folder. That folder
was changed to Restricted with the owner's explicit approval. Dedicated user OAuth and
the worker credential are configured in private Edge secrets. The retry job is active
every five minutes; its first scheduled call returned HTTP 200 with Google connected.

Live verification found 109 unique records in Sheets (80 assessments and 29 proposals),
11 matching archived PDFs in Drive, and no duplicate record IDs. Eighteen older proposals
have no original PDF uploaded in private storage: their metadata is visible as `PDF pending`
and their archive work remains queued. No replacement PDF or email was fabricated.

**Live re-verification (2026-10-24, 15:30 UTC):** Deployed monitoring version 6 and the
Google helper exactly match repository source. Safe replay of one existing assessment and
one existing proposal succeeded: HTTP 200, Google connected, two records synced, unchanged
business-data digests/versions, and the same Drive PDF ID. The batch also reported one
existing missing-PDF job queued; it was not an auth failure. Monitoring remains at 109
records: 91 synced and 18 `PDF_PENDING`. The five-minute scheduler and recent successful
invocations were verified. No new client/proposal was created and no email was sent.

The Cloud screenshot shows **In production**, with Search Console ownership verified.
Cloud Branding still has a homepage-ownership finding, separate from the working credential.
Do not rotate working credentials merely to clear that warning. Current access does not
prove permanent token validity or completed public OAuth verification.

The owner does not know where the 18 original PDFs are and they may no longer exist.
Storage contains 11 linked originals and two unrelated retry-test fixtures; no matching
original was found for those 18 proposals. Saved snapshots are not original PDF bytes;
missing documents remain visible as pending.

Applied migration `20261024153934_pin_record_proposal_pdf_search_path` pins the PDF-recording
RPC to qualified tables and an empty search path without changing its token authorization
or grants. Live rollback tests passed for table shadowing, missing token, valid owner and
foreign-project isolation. The mutable-search-path advisor finding cleared.

See [STEC status and repair guide](../../STEC_NEXT_STEPS.md) for verified results,
remaining dependencies, missing-original manifest and conditional repair steps.
The actual UI is **Admin → Clients & Proposals**. **Set up monitoring sheet** uses an
existing server credential; the frontend has no Google OAuth Connect/callback flow.

Owner-provided folder: `1JkQ-N2I1qUexZFNqhzE2U9U-hDYvq7jO`.
This folder ID is not a credential. It is the default server-side destination.

## Database and deployment

The active project above is already migrated. These steps are for a fresh environment;
do not apply the staging source twice to the same project.

1. Confirm the active Supabase project matches this repository's schema/migrations.
2. Apply the committed `20261022092616_client_monitoring.sql` and the subsequent sequence-path
   repair through the repository's migration workflow. These add private monitoring settings/outbox, admin-only
   read policy, service-only claim/finish RPCs, and durable triggers. Existing data is queued
   once; public project/proposal authorization functions are unchanged.
3. Deploy `client-monitoring` and updated `send-proposal-email`. The repository config
   specifies `verify_jwt=false` for monitoring because public project tokens and the worker
   secret are verified in the function. Staff modes also validate the caller with
   `auth.getUser()` and active `admin_profiles.role='admin'` before any privileged operation.
4. Configure a Google credential and a long random `MONITORING_WORKER_SECRET` as Supabase
   Edge secrets. Keep all of them out of runtime-config/browser/environment examples.
5. Set up the scheduled retry as described in `enable-scheduler.sql`. Without this job,
   browser saves and email delivery wake the worker, but closed-page retry is not guaranteed.

The CLI was unavailable in this workspace. Supabase's migration tool generated the committed
versioned migrations and applied them only to the verified active project.

## Google authorization

For the supplied **My Drive folder**, use a Google user OAuth refresh token belonging to an
account that can edit that folder:

- `GOOGLE_MONITORING_CLIENT_ID`
- `GOOGLE_MONITORING_CLIENT_SECRET`
- `GOOGLE_MONITORING_REFRESH_TOKEN`

Enable Google Drive API and Sheets API for that OAuth client, use an approved consent screen,
request offline access, and authorize `https://www.googleapis.com/auth/drive` plus
`https://www.googleapis.com/auth/spreadsheets`. Store the resulting refresh token only in Edge
secrets. For production, avoid a consent app left in testing with expiring authorizations.

For a **Google Workspace Shared Drive**, an alternative is
`GOOGLE_MONITORING_SERVICE_ACCOUNT_JSON` (or the existing `GOOGLE_SERVICE_ACCOUNT_JSON`).
Give that account editor access to the monitoring spreadsheet and permission to add files to
the Shared Drive folder. Service accounts have no personal Drive storage quota; sharing a
My Drive folder with a service account does not solve ownership/quota for uploads.

Optional destination settings:

- `GOOGLE_PROPOSALS_FOLDER_ID` overrides the supplied folder.
- `GOOGLE_MONITORING_SHEET_ID` points at an existing imported monitoring workbook.

With credentials available, staff can initialize an existing imported Sheet's `Monitoring`
tab. If no Sheet ID exists, the explicit staff initialize action creates a spreadsheet in
the proposal folder, stores its ID in server-only `client_monitoring_settings`, freezes and
styles the header, and sets a filter. Repeated setup reconciles a prior Sheet by an application
property, including a create response lost before the ID was saved. It does not make the
folder, Sheet or proposal files public and does not email anything.

## Data and retry behavior

- A session becomes an assessment record when saved client details include name, email or
  phone. Empty page visits are excluded. This is lead registration, not a new user account.
- Assessment progress, finalized client details, generated proposal rows, PDF association,
  and every email log change queue durable work in the same database transaction.
- The frontend's normal persistence wakes the worker. Email logs also wake it using the
  server secret. The schedule retries even after a visitor closes the browser.
- One row is allocated per assessment and per generated proposal. Rows are updated at fixed
  addresses; retries do not append duplicates. Keep the `Monitoring` tab as an integration
  tab: use filter views or another dashboard tab; do not sort/move/delete its rows manually.
- PDFs come from private `proposal-pdfs/proposals/<proposal-id>.pdf`. The path is checked
  against the authorized proposal. A Drive ID is reserved and persisted before upload, so
  interrupted uploads retry the same file. Sheets receives a stable private Drive link,
  never an expiring Supabase signed URL. Sharing remains controlled by the folder owner.
- Stored objects must have a PDF header and final EOF marker before archive. Existing and
  newly uploaded Drive files must match the expected file ID, size, PDF type, folder and
  record identity. Google's MD5 checksum must equal the saved bytes; when Google hasn't
  provided a checksum yet, the worker downloads and compares every byte before marking synced.
- Concurrent workers use locked leases; work changed during a sync stays pending.
  Failed jobs back off up to one hour and retain safe error/status/attempt timestamps.
- Monitoring retry never sends an email. A Google failure cannot change an email provider's
  successful result into a failure and cause a duplicate resend.
- Proposals missing their original stored PDF still write their actual metadata to Sheets
  with `PDF pending`; archival remains queued until the original is uploaded.
- Cell values use `RAW`, so client-entered text cannot execute as a Sheet formula.
- The full PDF holds the complete frozen proposal. The monitoring tab contains contact,
  assessment/proposal stage, capacity, total, email state, failure timestamps and PDF link.

## Frontend API

`DataService.syncProjectMonitoring(accessToken, proposalId?)` only processes that token's project.
Existing save/finalize/PDF/email service functions wake it automatically. No UI caller needs
to pass a Google destination or secret.

Staff-only methods:

- `monitoringStatus()` verifies configuration, Google access and returns destination links.
- `monitoringInitialize()` creates/initializes the spreadsheet after explicit staff action.
- `monitoringRetry(limit=10)` processes due queued records, maximum 20.
- `adminListMonitoring(limit=100, offset=0)` returns a page of up to 200 monitoring records,
  plus `total`, `hasMore`, and `nextOffset`. Staff can load all records in bounded pages.

`configured` means required settings are present; `connected` only becomes true after actual
Google checks confirm the Monitoring tab, Sheet edit access, and folder upload permission.
`GOOGLE_AUTH_REQUIRED`, `MONITORING_SHEET_REQUIRED`, `PDF_PENDING`, `PDF_INCOMPLETE`,
and safe transient failure codes explain incomplete setup without pretending success.

## Official references

- [Google Drive upload and retry protocol](https://developers.google.com/workspace/drive/api/guides/manage-uploads)
- [Drive service account ownership limits](https://developers.google.com/workspace/drive/api/guides/about-shareddrives)
- [Sheets values.update and valueInputOption](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/update)
- [Google server OAuth credentials](https://developers.google.com/identity/protocols/oauth2/service-account)
- [Supabase scheduled Edge Functions with Vault](https://supabase.com/docs/guides/functions/schedule-functions)
