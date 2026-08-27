# Solar Solutions Client Platform

The repository now contains a modern React/Vite solar-client platform while preserving the previous proposal implementation at `/legacy-proposal.html`. The Vite production build treats that legacy page as a second HTML entry, so its Visual Proposal and Two-Option Visual Proposal remain deployable alongside the new wizard.

## Implemented client flow

1. Client Information
2. Energy Profile with manual entry or document upload
3. Optional Technical Site Information with **Skip for now**
4. System Configuration
5. Before/After Bill Analysis
6. System Recommendation
7. Proposal Review
8. Generate Proposal with a frozen snapshot and PDF export

The calculation engine in `src/lib/calculationEngine.ts` is deterministic. AI never selects kW, price, equipment, bill savings, or BOQ values. `recommendedSystemKw` is produced once in the calculation result and reused by the UI, assistant context, bill comparison, stored recommendation, and proposal snapshot.

## Local development

Requirements: Node.js 22+ and pnpm.

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Without Supabase environment variables, the app runs in clearly labeled demo mode and autosaves only to the current browser. Text/CSV files can be reviewed locally; secure PDF/image/XLSX processing requires Supabase.

## Verification

```bash
pnpm lint:secrets
pnpm typecheck
pnpm test
pnpm build
```

The calculation tests cover bracket boundaries and representative verified 3 kW, 6 kW, and 10 kW hybrid packages.

## Supabase deployment

The timestamped migration under `supabase/migrations/` creates all solar tables, indexes, explicit Data API grants, RLS policies, a private storage bucket, one-admin enforcement, formula publishing/versioning, and admin audit triggers.

1. Create or select the production Supabase project.
2. Link this repository with the current Supabase CLI.
3. Review and deploy the migration:

   ```bash
   supabase link --project-ref YOUR_PROJECT_REF
   supabase db push
   ```

4. Create the first Auth user, then designate exactly one administrator in the SQL editor:

   ```sql
   update public.profiles
   set role = 'admin', updated_at = now()
   where id = (select id from auth.users where email = 'YOUR_ADMIN_EMAIL');
   ```

   The partial unique index prevents a second admin. Clients and engineers cannot change roles through the Data API.

5. Sign in as that admin and publish the initial formula rules from **Formula Management**. This creates the first immutable formula version and audit trail.
6. Deploy both Edge Functions:

   ```bash
   supabase functions deploy extract-document
   supabase functions deploy solar-assistant
   ```

7. Configure the server-only secrets:

   ```bash
   supabase secrets set OPENAI_API_KEY=YOUR_KEY OPENAI_MODEL=gpt-5.6-terra
   ```

8. Add only these browser-safe deployment variables to Vercel/hosting:

   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`

Never expose an OpenAI key, Supabase secret key, or legacy `service_role` key in a `VITE_` variable or frontend file.

## Security cleanup before production

- The target repository currently has no tracked `.env` file and the automated scan checks tracked plus untracked source files.
- If any secret was ever committed in another Solar Solutions repository, rotate/revoke it first; removing the file from the latest commit does not invalidate leaked credentials.
- Keep only `.env.example` in Git. Store production secrets in Supabase Edge Function secrets or the hosting provider’s encrypted environment settings.
- Run Supabase Security and Performance Advisors after deploying, then test RLS as a client, the admin, and a second client account.
- Confirm the project’s Data API settings because grants and RLS are separate controls in current Supabase projects.

## Workbook migration notes

- Sizing thresholds come from `V10_Solar PV Excel Calculator.xlsx`, `System Sizing Calculator!D25`.
- Verified hybrid package components and totals come from the current workbook-aligned 3/6/10 kW proposal logic.
- The workbook contains legacy `#REF!` formulas in some BOM/sizing cells. Those broken formulas were not migrated. Any additional pricing/BOQ rules must be engineer-verified before publishing.
- On-grid pricing rows are explicitly marked unverified because the source workbook uses an assumed ₱27/W material cost rather than the verified package totals used for hybrid packages.
