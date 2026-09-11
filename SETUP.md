# STEC Solar Solutions — Backend Setup

This app is a single static `index.html` (no build step, no `package.json`). Everything
below is manual setup outside the code — nothing here can be automated by an assistant
without your credentials. **No real secret values are written in this file — fill them into
your own `.env`/Supabase secrets/Vercel project settings, never into a committed file.**

---

## 1. Supabase

### 1.1 Create the project
1. Go to https://supabase.com/dashboard → **New project**.
2. Pick a name, a strong database password (save it somewhere safe — you won't need it for
   this app directly, but you'll need it if you ever connect `psql`), and a region close to
   your users.

### 1.2 Find your Project URL and anon key
1. In the project → **Settings → API**.
2. Copy **Project URL** and the **anon / public** key (NOT the `service_role` key).
3. Open `index.html`, find:
   ```html
   window.STEC_SUPABASE_URL = '';
   window.STEC_SUPABASE_ANON_KEY = '';
   ```
   and fill both in. Re-run `cp "index.html" "Solar Proposal Generator.dc.html"` afterward
   to keep the duplicate in sync (or ask your assistant to do it).
4. The anon key is safe to commit — it's Supabase's public client key. The `service_role`
   key is NOT — it only ever goes into Edge Function secrets (step 1.6), never into any file
   in this repo.

### 1.3 Run the migrations
In the Supabase Dashboard → **SQL Editor**, run these files **in order** (copy/paste each,
or use the CLI — see 1.5):
1. `supabase/migrations/0001_proposal_email.sql`
2. `supabase/migrations/0002_proposal_pdf_storage.sql`
3. `supabase/migrations/0003_core_schema.sql`
4. `supabase/migrations/0004_rls_policies.sql`
5. `supabase/migrations/0005_storage_buckets.sql`
6. `supabase/migrations/0006_client_location.sql` — adds the property-location columns
   (`location_lat`, `location_lng`, `google_place_id`, `location_notes`) to
   `client_information` and updates `finalize_project()` to persist them.
7. `supabase/migrations/0007_secure_proposal_finalization.sql` — adds the token-gated proposal
   finalization and PDF-recording functions.
8. `supabase/migrations/0008_fix_proposal_email_logs.sql` — fixes proposal email logging.
9. `supabase/migrations/0009_fix_role_privileges.sql` — grants the required table and storage
   privileges used by the application roles.
10. `supabase/migrations/0009_electrical_runs_critical_loads.sql` — adds the site-survey
   electrical-run distances and total critical load to `technical_inspections`.
11. `supabase/migrations/0010_assistant_conversations.sql` — adds assistant conversation storage.
12. `supabase/migrations/0010_wire_rate_defaults_backfill.sql` — backfills the AC/DC per-metre
    wire rates into `calculation_rules`.
13. `supabase/migrations/0011_assistant_conversation_retention.sql` — applies the one-hour
    assistant-history retention model and cleanup functions.
14. `supabase/migrations/0011_proposal_alternatives.sql` — adds `proposal_alternatives` /
    `proposal_alternative_items` and the token-gated `save_proposal_alternatives()` RPC, so the
    client's saved proposal options persist server-side.
15. `supabase/migrations/0012_function_search_path_hardening.sql` — pins `search_path` on every
    `SECURITY DEFINER` function (Supabase lint `0011_function_search_path_mutable`). Additive and
    data-preserving: function bodies and grants only, no table or policy change.
16. `supabase/migrations/0013_proposal_alternatives_max_three.sql` — **required if you want
    clients to save three proposal options.** Raises the server-side ceiling from two to three in
    both places that enforced it: the `option_index` CHECK constraint on `proposal_alternatives`
    and the array-length guard in `save_proposal_alternatives()`. Additive and data-preserving —
    it widens one CHECK and re-declares one function body, leaving 0011 and 0012 untouched. Every
    existing row still passes, and all of 0012's hardening (empty `search_path`, schema-qualified
    objects, token-gated authorization, RLS, grants) is carried over unchanged. Without it a third
    option saves in the browser but is rejected by the database.
17. `supabase/seed/0001_seed_current_values.sql` — seeds calculation_rules/pricing_packages/
   products with the exact values currently hardcoded in `index.html`, so switching the
   frontend over to Supabase changes nothing until you actually edit something in Admin.
18. `supabase/migrations/0014_admin_table_privileges.sql` — grants the write privileges the
    existing admin RLS policies already assumed (insert/update/delete on
    calculation_rules/pricing_packages/products/app_settings, select on
    admin_profiles/audit_logs). Required before 0015+ below will work from the Admin panel.
19. `supabase/migrations/0015_engineering_config_settings.sql` — seeds `app_settings` with the
    commercial/engineering rate block (VAT, markup, labor rates, wire rates) and the BOQ
    interpolation anchors (`boq_anchor_6`/`boq_anchor_10`), transcribed verbatim from
    `index.html`'s constants so this migration changes nothing until an admin (or the Sheets
    sync) actually edits a value.
20. `supabase/migrations/0016_cable_rules.sql` — new `cable_rules` table (AC/DC included-length
    and excess-rate allowances, per `system_family`/capacity tier), replacing the hardcoded
    `CABLE_ROUTE_RULES` constant, seeded with its exact current STANDARD values.
21. `supabase/migrations/0017_calculation_rule_integrity.sql` — adds CHECK constraints and an
    overlap/priority trigger to `calculation_rules` so a corrupt recommendation rule can't be
    written from any source (Admin form, Excel import, or Sheets sync).
22. `supabase/migrations/0018_proposal_config_versioning.sql` — adds
    `engineering_config_version()` and `proposals.config_version`/`generated_at`/
    `input_fingerprint`, so every generated proposal records which configuration state produced
    it. Replaces `finalize_proposal()` with a 13-argument version (two new arguments both
    default to `null`, so existing callers keep working).
23. `supabase/migrations/0019_audit_provenance.sql` — adds `updated_by`/`updated_source` to the
    config tables (including `cable_rules`) and `audit_logs.source`, and **fixes a real bug**:
    `updated_at` previously had a default but nothing ever advanced it on edit.
24. `supabase/migrations/0020_google_sheets_sync.sql` — `sheet_sync_state`/`sheet_sync_changes`
    tables and the `sync_apply_sheet_update`/`sync_create_sheet_row`/`sync_apply_config_update`
    RPCs the sync Edge Functions write through (see 1.9 below).
25. `supabase/migrations/0021_sheets_auto_sync.sql` — foundation for automatic (webhook-driven)
    sync; `auto_apply` defaults to `false`, so out of the box the webhook only flags that the
    Sheet changed without writing anything.

### 1.4 Create your first admin user
1. Dashboard → **Authentication → Users → Add user** (or have them sign up once the app
   supports it — currently there's no public sign-up flow, admins are provisioned manually).
2. Set an email + password. Copy the generated **User UID**.
3. In **SQL Editor**, run (replace the UUID and name):
   ```sql
   insert into admin_profiles (user_id, full_name, role, active)
   values ('PASTE-USER-UID-HERE', 'Your Name', 'admin', true);
   ```
4. That user can now sign in from the app's Admin / Engineering panel (sidebar → "Admin /
   Engineering" → sign in).

### 1.5 Link the Supabase CLI (needed for 1.6)
```
npm install -g supabase
supabase login
supabase link --project-ref YOUR-PROJECT-REF   # find this in Settings -> General
```
You can also run the migrations from 1.3 via `supabase db push` instead of the SQL Editor,
once linked.

### 1.6 Deploy the email Edge Function
```
supabase functions deploy send-proposal-email
```

### 1.7 Set Edge Function secrets
```
supabase secrets set RESEND_API_KEY=your_resend_api_key_here
supabase secrets set PROPOSAL_FROM_EMAIL="Solar Solutions <proposals@yourdomain.com>"
```
`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are injected automatically by the Supabase
runtime into every Edge Function — you don't set those yourself.

### 1.8 Deploy the Solar Engineer Assistant Edge Function

The floating "Solar Engineer Assistant" chat widget (bottom-right of the app) calls this
function instead of talking to any AI provider directly from the browser. It authorizes the
request against the project's `access_token`, reads only that project's data from Supabase,
retrieves a few relevant engineering-knowledge facts (see 1.8.1 below), and calls Gemini.
`graphify-out/graph.json` (the repo-development graph — internal code structure, screenshots,
dev artifacts) is never deployed with this function and never exposed to the browser.

Chat history (`assistant_conversations` / `assistant_messages`, see migration 0011) expires 1
hour after the conversation's last activity, enforced server-side by database timestamps — see
0011's own comments for the exact mechanism. Nothing about that retention window is
configurable from the browser.

```
supabase functions deploy assistant-chat
supabase secrets set GEMINI_API_KEY=your_gemini_api_key_here
```
Optional — override the model (defaults to `gemini-2.0-flash` if unset):
```
supabase secrets set GEMINI_MODEL=gemini-2.0-flash
```
Get a Gemini API key from https://aistudio.google.com/apikey. It is never written to any file
in this repo and never sent to the browser — it only ever lives in this function's Supabase
secrets, read server-side via `Deno.env.get('GEMINI_API_KEY')`.

If this secret is left unset, the assistant panel still opens and the suggestion chips still
show, but asking a question returns a friendly "isn't fully configured yet" message instead of
failing silently or fabricating an answer.

#### 1.8.1 Engineering knowledge sources (curated fallback vs. Graphify export)

Two distinct knowledge sources feed the assistant's answers, both retrieved in small, targeted
excerpts per question — never sent to Gemini in full:

- **`supabase/functions/assistant-chat/knowledge.json`** — a small, hand-curated fallback
  (sizing methodology, equipment basics, savings/payback explanation, etc.). Always present,
  used whenever the Graphify export below doesn't yield a relevant match.
- **`supabase/functions/assistant-chat/graphify-knowledge.json`** — a GENERATED, sanitized
  export (nodes + relationships: product `compatible_with` inverter, system size
  `recommended_component` product, technical condition `requires` engineering rule, etc.) built
  from the approved source tree at the repo root, `assistant-knowledge/**/*.md`. This is
  preferred over the curated fallback whenever it matches. It is a **separate build step**, not
  something Edge Functions or the browser runs — regenerate it after editing
  `assistant-knowledge/`:
  ```
  node scripts/build-assistant-knowledge.cjs
  ```
  then redeploy: `supabase functions deploy assistant-chat`. Deploying does NOT read from your
  working directory beyond what's bundled at deploy time — editing `assistant-knowledge/`
  alone does not update an already-deployed function; you must rebuild and redeploy.
  `graphify-knowledge.json` is not gitignored — commit it like any other generated-but-tracked
  artifact (similar to how a compiled asset is checked in for a build-less static site) so a
  fresh clone + `supabase functions deploy` works without an extra build step, though running
  the generator after any `assistant-knowledge/` edit is still required to keep it in sync.
  If it's missing or fails to parse, the function logs `graphify-knowledge.json not available`
  and falls back to `knowledge.json` only — never a hard failure.

`supabase/config.toml`'s `[functions.assistant-chat]` block lists both JSON files under
`static_files` — required so the Supabase CLI's bundler (which otherwise only includes files
statically imported by the entrypoint) actually ships them with the deployed function.

#### 1.8.2 Diagnosing "Solar Assistant isn't available"

If the widget shows a generic unavailable/error message, check (in order):
1. **Browser console** — `[SolarAssistant] <CODE>` lines distinguish `SUPABASE_NOT_CONFIGURED`
   (STEC_SUPABASE_URL/STEC_SUPABASE_ANON_KEY unset — see section 1.2), `NO_PROJECT_SESSION`
   (Supabase configured but the project session hasn't initialized yet), `NETWORK_ERROR`, or an
   Edge Function `code` (see next).
2. **Supabase Dashboard → Edge Functions → assistant-chat → Logs** — `[assistant-chat] <CATEGORY>
   — <detail>` lines: `AUTHORIZATION ERROR`, `DATABASE / MIGRATION ERROR` (a query/RPC failed
   outright — almost always migration 0010/0011 not applied), `GEMINI CONFIGURATION ERROR`
   (`GEMINI_API_KEY` unset), or `GEMINI API ERROR` (Gemini reachable but rejected the request, or
   was unreachable). A `knowledge source used: ...` line on every successful answer shows whether
   `graphify` or the `curated fallback` actually answered that question.

### 1.9 Deploy the Google Sheets sync Edge Functions

Lets engineers edit pricing/cable-rate/VAT/markup/BOQ-anchor values in a Google Sheet instead
of `index.html`. Supabase stays the runtime source of truth — the Sheet is a secondary editing
surface, and nothing it contains reaches the live site until an admin reviews and approves each
change in Admin / Engineering → **Google Sheets**. See `supabase/functions/sheets-sync/index.ts`
and `supabase/functions/sheets-webhook/index.ts` for the full preview/apply contract.

1. **Create (or reuse) a Google Cloud service account:**
   - Google Cloud Console → **IAM & Admin → Service Accounts → Create Service Account**.
   - **Keys → Add Key → Create new key → JSON** — download it. This file's contents are the
     value for `GOOGLE_SERVICE_ACCOUNT_JSON` below. Treat it like any other server secret —
     never commit it, never paste it into `index.html`.
   - Enable the **Google Sheets API** on that Cloud project (APIs & Services → Library).
2. **Create the Engineering Master Sheet** (see the workbook structure your engineering team
   uses — tabs `CONFIG`, `Cable Rules`, `Products`, `Pricing`, `Recommendation Rules`) and share
   it with the service account's `client_email` (from the JSON key) as **Viewer**. Viewer is
   correct and sufficient — this integration only ever reads the Sheet; it never writes back to
   Google.
3. **Set the Edge Function secrets** (server-side only — never in frontend code):
   ```
   supabase secrets set GOOGLE_SHEET_ID=the_spreadsheet_id_from_its_url
   supabase secrets set GOOGLE_SERVICE_ACCOUNT_JSON='paste the full downloaded JSON key here'
   supabase secrets set GOOGLE_SYNC_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
   ```
   `GOOGLE_SYNC_SECRET` is only needed if you'll use the automatic webhook trigger (step 5) —
   the manual "Sync Now" button in Admin works with just the first two.
4. **Deploy both functions:**
   ```
   supabase functions deploy sheets-sync
   supabase functions deploy sheets-webhook --no-verify-jwt
   ```
   `sheets-webhook` MUST be deployed with `--no-verify-jwt` — it's called by Google Apps Script,
   which has no Supabase session to present a JWT with. Its own authentication is the
   `GOOGLE_SYNC_SECRET` shared secret, checked in constant time before anything else runs.
5. **Optional — automatic sync on every Sheet edit:** open the Sheet's **Extensions → Apps
   Script**, paste in `supabase/functions/sheets-webhook/apps-script-template.gs`, set its
   `Script Properties` (`WEBHOOK_URL` = your deployed `sheets-webhook` function URL,
   `SYNC_SECRET` = the same `GOOGLE_SYNC_SECRET` from step 3), and install the `onEdit` trigger
   the template sets up. Out of the box this only flags "Needs Review" in Admin — it does not
   write anything automatically. To let validated Sheet edits apply themselves without an admin
   click (only do this once you trust the Sheet as a controlled document):
   ```sql
   update sheet_sync_state set auto_apply = true where id;
   ```
6. In the app: **Admin / Engineering → Google Sheets** shows connection status, a **Sync Now**
   button (previews every difference between the Sheet and Supabase — read-only until you
   approve), per-row **Use Sheet / Keep Database / Skip** choices, **Apply Selected Changes**,
   and a recent-changes history. If Google Sheets is ever unreachable, the site keeps
   calculating off the last successfully synced Supabase values — proposal generation never
   depends on Google's availability.

---

## 2. Resend (email provider)

1. Create an account at https://resend.com.
2. **Domains → Add Domain**, add the DNS records it gives you (SPF/DKIM) at your DNS
   provider, and wait for it to verify. Sending from an unverified domain will fail or land
   in spam.
3. **API Keys → Create API Key** — this is the value for `RESEND_API_KEY` in step 1.7.
4. Set `PROPOSAL_FROM_EMAIL` (step 1.7) to an address on your verified domain, e.g.
   `Solar Solutions <proposals@yourdomain.com>`. Until a domain is verified, you can test
   with Resend's shared `onboarding@resend.dev` sender (already the code's default if
   `PROPOSAL_FROM_EMAIL` is unset), but real production sending needs your own domain.

---

## 3. Google Maps (optional — property location picker in Client Information)

Unlike the Supabase anon key, this key is **not** hardcoded into `index.html` — it's injected
at deploy time from a Vercel environment variable by a small generator script
(`generate-runtime-config.cjs`, run via `vercel.json`'s `buildCommand`), which writes a
gitignored `runtime-config.js` that `index.html` loads before `google-maps-loader.js`. See
`generate-runtime-config.cjs` for exactly how this works.

1. In Google Cloud Console, create/select a project and enable **Maps JavaScript API**,
   **Places API**, and **Geocoding API**.
2. **Credentials → Create Credentials → API Key**. This is a browser key by design (same
   trust level as the Supabase anon key) — restrict it to **HTTP referrers** for your
   deployed domain(s) (e.g. `https://your-domain.com/*`) so it can't be used from elsewhere.
   Do not treat it like a server secret; the referrer restriction is what protects it.
3. In Vercel → **Settings → Environment Variables**, add:
   - Name: `STEC_GOOGLE_MAPS_API_KEY`
   - Value: the key from step 2
   - Environments: Production (and Preview/Development if you want Maps working there too)
4. Redeploy. The build runs `node generate-runtime-config.cjs`, which reads that env var and
   writes `runtime-config.js` (`window.STEC_GOOGLE_MAPS_API_KEY = "..."`) into the deployed
   static output, alongside `index.html`.
5. If this variable is left unset, or the Maps SDK fails to load, Client Information still
   works — the address/notes fields are plain text input and nothing blocks the wizard.
6. Run `supabase/migrations/0006_client_location.sql` (see 1.3, step 6) so the location
   fields persist to `client_information`.

### Local development

Either:
- Run the generator yourself: `STEC_GOOGLE_MAPS_API_KEY=your_key_here node generate-runtime-config.cjs`
  (omit the env var for a blank key / manual-fallback mode), or
- Copy the template: `cp runtime-config.example.js runtime-config.js` and edit the copy.

`runtime-config.js` is gitignored either way — never commit a real key into it.

---

## 4. Vercel

1. Import this repository into Vercel (no framework preset needed — it's detected as a
   static site; `vercel.json` in the repo root pins `/` to `index.html`).
2. **Settings → Environment Variables**: the Supabase URL/anon key are still hardcoded
   directly into `index.html` (step 1.2) — nothing to add here for those. The **one**
   build-time variable this app uses is `STEC_GOOGLE_MAPS_API_KEY` (see section 3) — add it
   here if you want the property-location map to work.
3. **Settings → Git**: confirm the **Production Branch** is `main`. Confirm no other branch
   is set to deploy to the production domain.
4. **Deployments** tab: identify which deployment is bound to your primary production
   domain (Settings → Domains shows which deployment a domain points to). If you're seeing
   an old/different UI at your production URL, it's almost always because the domain is
   still pointed at an old deployment, or a preview-branch deployment was promoted to
   production by mistake — re-promote the latest `main` deployment from the Deployments tab.
5. There is still no `package.json`/framework — do not add one (React/Next/Vite) just to
   wire in Supabase or Maps; the CDN-script approach used here (`supabase-js`, `xlsx`,
   `html2canvas`, `jspdf`, Google Maps, all loaded via `<script>` tags) keeps this a
   zero-framework static site. The **only** build step is `vercel.json`'s
   `buildCommand: "node generate-runtime-config.cjs"`, a single dependency-free script that
   writes `runtime-config.js` from the environment variable in step 2 — it does not bundle,
   transpile, or touch anything else in the deploy.

---

## Verifying it all works

1. Open the deployed site → fill in Client Information with a real email you can check →
   go through Energy Profile → (skip or complete) Technical Inspection → System
   Configuration → Financial Analysis → System Recommendation → Continue to Review →
   Generate Proposal.
2. On the Generate Proposal step → Preview Proposal → **Download PDF** → confirm it opens
   as landscape A4 with nothing clipped.
3. From the same preview screen → **Email My Proposal** → confirm your email is pre-filled
   → Send → confirm you receive it (check spam if using `onboarding@resend.dev`) and that
   the attached/linked PDF is the same landscape document.
4. Sign in to Admin / Engineering (sidebar) with the account from step 1.4 → Recommendation
   Rules tab → edit one rule → Save → start a **new** browser session (or clear
   localStorage) → confirm the new value is reflected in System Recommendation immediately,
   while a proposal generated *before* the edit still shows its original price if you reopen
   it (this is the historical-snapshot behavior — see `proposals.snapshot`).
5. **Google Sheets sync** (only if you completed 1.9): note the current AC cable excess rate
   (Advanced Settings, or a BOQ line with a measured route beyond 30 m — default ₱80/m). In the
   Sheet's `Cable Rules` tab, change the `STANDARD`/`AC` row's `Extra Rate` from `80` to `85` —
   do not touch any source file, do not commit, do not redeploy. In Admin / Engineering →
   Google Sheets, click **Sync Now**, review the one difference shown, choose **Use Sheet**,
   **Apply Selected Changes**. Start a **new** proposal with a measured cable run over 30 m and
   confirm the excess now prices at ₱85/m. Reopen a proposal generated *before* the sync and
   confirm it still shows ₱80/m — its frozen snapshot and `config_version` are untouched.
