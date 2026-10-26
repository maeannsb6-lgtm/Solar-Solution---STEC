# Solar Solutions PH: free Gmail email transport

This optional zero-new-subscription-cost transport uses Google Apps Script + MailApp. It **does not require clients to register** and does not require a custom email domain. Sender is the authorized Google account.

## One-time Google account authorization (account owner required)
1. Open https://script.google.com using the **business Gmail sender account**.
2. Create a new project and paste `supabase/gmail-bridge/Code.gs`. In **Project Settings**, turn on **Show appsscript.json manifest file in editor**, then copy `supabase/gmail-bridge/appsscript.json` as the manifest. The manifest requests only sending-email and script-property storage permissions.
3. In **Project Settings → Script properties**, add `SOLAR_EMAIL_SHARED_SECRET` containing a securely generated random value of at least 32 characters. Do not paste that secret into GitHub or frontend HTML.
4. Deploy → New deployment → Web app. **Execute as: Me.** Access: **Anyone** (requests are independently authenticated by the shared secret). Authorize the requested Google permissions.
5. Copy the web app **/exec** URL and set these **Supabase Edge Function secrets** for Solar Solutions v2:
   - `GOOGLE_EMAIL_SCRIPT_URL` = web app URL (`https://script.google.com/macros/s/.../exec`)
   - `GOOGLE_EMAIL_SCRIPT_SECRET` = same 32+-character secret.
6. Ask the maintainer to deploy the already-tested `send-proposal-email` Edge Function from `main` to Supabase with JWT verification enabled. Verify the saved function source is Gmail-backed (not the old Resend implementation). Send one consented test proposal to an external recipient and inspect `proposal_email_logs`.

## Operations and limitations
- No individual recipient preregistration. A valid external address can receive email.
- No paid sending service is added, but Google quota and anti-spam limits apply. A consumer Gmail account generally has **100 Apps Script email recipients per day**, not unlimited; Google may suspend abusive mail.
- Do not send unsolicited marketing or bulk mail; this endpoint is designed for requested, saved proposals only.
- Existing Supabase project-token validation, recipient check, PDF integrity and hourly/24h send limits remain in place.
- Secret stays server-side; rotate script and Supabase values together if compromised.
- MailApp quota is checked at delivery time, while duplicate automatic delivery is guarded by the script properties store. Under network failure after Gmail accepts an email, check Gmail's Sent folder before retrying.
- Script Properties have a storage quota; old `delivery_` entries should be periodically pruned by an authorized maintainer only when you can safely discard their replay protection, or replace the store with a durable database at scale.
- Apps Script has an execution size/runtime limit. Large proposal PDFs may need the signed-link-only fallback, not attachments.

**Deployment is not complete until the owner authorizes Apps Script and the two Supabase secrets are configured. Do not claim external email sending works before a real test.**
