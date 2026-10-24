# STEC: status, natitirang ayusin, at paraan ng pag-aayos

Audit: 2026-10-24. Site: https://solar-solutions-ph.vercel.app/  
Google Cloud project: `solar-solution-506903`. Repository: `maeannsb6-lgtm/Solar-Solution---STEC`.

## Ano ang tapos at ano ang hindi pa napapatunayan

| Bahagi | Ebidensiya / status |
| --- | --- |
| Trabaho sa completion branch | Ang apat na file sa `codex/stec-completion-checks` ay kapareho mismo ng mga blob sa `main` at commit `7c301b0f9f877edf9ed5e2fd893ffff675f7ada9`. Naisama na ang CI, static verification file, at browser checks. |
| Tests / build | [Verify STEC run 40096979867](https://github.com/maeannsb6-lgtm/Solar-Solution---STEC/actions/runs/40096979867) passed sa commit na iyon. |
| Deployment | GitHub's Vercel status for that commit reported success. Hindi nito sinusubukan ang private Google account. |
| 3D browser coverage | CI tests desktop/mobile landing package previews for 3/6/10 kW, panel counts, utility room, wiring focus, rotation, reset, overflow, and uncaught exceptions. Hindi pa ito kumpletong live assessment-to-proposal walkthrough test. |
| Website ownership | Ipinakita ng Search Console screenshot ng owner ang “Ownership auto verified” gamit ang HTML file. Panatilihin ang `google1ca39b011efb4d9d.html`. |
| OAuth Branding | Ang Google Cloud screenshot ay may homepage ownership finding pa rin. Hiwalay ito sa Search Console verification at sa kasalukuyang bisa ng server credential. |
| Google monitoring ngayon | Hindi muling na-verify sa authenticated live backend sa audit na ito. Historical results below are dated evidence, not today's connection status. |
| Mga file sa office laptop | Hindi naa-access mula rito ang hindi na-push na local changes. Ang GitHub branch audit ay hindi patunay na na-upload na lahat ng file sa office laptop. |

## Unang gawin: tingnan ang tunay na connection status

1. Buksan ang [app](https://solar-solutions-ph.vercel.app/app.html) at mag-sign in bilang active staff administrator.
2. Sa Admin, piliin ang **Clients & Proposals**. Ito ang totoong pangalan ng tab sa kasalukuyang code.
3. Pindutin ang **Refresh records**. Dapat lumabas ang **Google monitoring connected** at ang destination links.
4. Buksan ang **Open Google Sheet** at **Open proposal folder**. Dapat parehong nabubuksan ng tamang Google account.
5. Kapag kumpleto ang server credential pero wala pang Monitoring tab/sheet, gamitin ang **Set up monitoring sheet**. Gumagawa o nag-aayos ito ng monitoring sheet; hindi ito Google OAuth sign-in.
6. Pagkatapos maayos ang connection, gamitin ang **Retry queued saves**. Hindi nagpapadala ng email ang monitoring retry.

**Mahalagang paglilinaw:** Walang Google OAuth “Connect” / consent callback flow sa kasalukuyang frontend. Ang **Set up monitoring sheet** ay gumagamit ng Google credential na naka-save na sa server. Hindi magbubukas ng Google consent ang button na iyon. Kailangang hiwalay na makuha at ma-store ang refresh token kung kailangan ng reauthorization.

## 1. OAuth access: kailangang i-check / i-renew kapag expired

Para sa kasalukuyang **My Drive** destination, kailangan ng Google user OAuth account na puwedeng mag-edit ng sheet at magdagdag sa proposal folder. May built-in guard ang code: hindi puwedeng ipalit lang ang service account sa ordinaryong My Drive folder.

**Owner / engineer steps:**

1. Sa [Audience](https://console.cloud.google.com/auth/audience?project=solar-solution-506903), i-check ang publishing status. Ang huling screenshot ay **In production**; iwasang paulit-ulit magpalipat-lipat ng status.
2. Kung ikaw lang o iilang personal na kakilala ang gumagamit, tingnan ang personal-use exception ng Google. May unverified-app warning at user cap; hindi ito kapalit ng public app verification. Kung may hard block at walang continue option, sundin ang nakasaad na Google error.
3. Ang grants na galing sa **Testing** ay may seven-day expiry para sa Drive/Sheets access. Kung ito ang lumang credential at pumapalya na, mag-authorize muli at kumuha ng refresh token habang tama na ang publishing status. Hindi nangangahulugang permanenteng valid ang anumang refresh token.
4. Panatilihing enabled ang **Google Drive API** at **Google Sheets API** sa project ng OAuth client.

References: [Google audience status and Testing expiry](https://support.google.com/cloud/answer/15549945?hl=en), [personal-use exception](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification#exceptions_to_verification_requirements).

### One-time token renewal gamit ang official OAuth Playground

Engineer setup; hindi kailangang ilagay ang secrets sa chat o GitHub:

1. Sa [Clients](https://console.cloud.google.com/auth/clients?project=solar-solution-506903), gamitin ang tamang **Web application** OAuth client. Idagdag ang exact authorized redirect URI: `https://developers.google.com/oauthplayground`. Panatilihin ang ibang valid redirect URIs.
2. Buksan ang [Google OAuth Playground](https://developers.google.com/oauthplayground/). Sa gear settings, piliin ang **Use your own OAuth credentials**, ilagay ang client ID at secret ng parehong client, piliin **Server-side**, **Offline**, at **Consent Screen**.
3. I-authorize ang scopes na ginagamit ng kasalukuyang integration:
   - `https://www.googleapis.com/auth/drive`
   - `https://www.googleapis.com/auth/spreadsheets`
4. Mag-sign in gamit ang Google account na may tamang destination access. Kung permitted ang personal-use unverified flow, may **Advanced → Go to app** bago ang consent. Account owner ang magbibigay ng consent.
5. Piliin **Exchange authorization code for tokens** at gamitin ang **refresh token**, hindi ang short-lived access token.
6. I-store ang token sa private server secrets kasama ng client ID at secret. Huwag gamitin ang default Playground client: ang default Playground grants ay nire-revoke pagkatapos ng 24 hours.

Reference: [official OAuth Playground configuration and expiry notes](https://developers.google.com/oauthplayground/), [Google instructions for manual token generation](https://developers.google.com/admob/api/v1/how-tos/playground). Ang API scopes sa guide na ito ay para sa STEC; hindi ang AdMob scope sa reference.

### I-store sa tamang server

Sa Supabase Dashboard, piliin ang existing **Solar Solutions v2** project (`yntqntptdxbqddcwxhgs`), pagkatapos ay **Edge Functions → Secrets**. Confirm project identity bago mag-update.

Ang tatlong magkakatugmang values ay:

- `GOOGLE_MONITORING_CLIENT_ID`
- `GOOGLE_MONITORING_CLIENT_SECRET`
- `GOOGLE_MONITORING_REFRESH_TOKEN`

I-update lamang kung kailangang palitan ang expired/revoked/missing credential. Panatilihin ang existing monitoring Sheet, folder, database settings, at worker secret. Huwag i-paste sa frontend `runtime-config.js`, source files, screenshots, o chat.

Balik sa **Admin → Clients & Proposals → Refresh records** para ma-check ang token, Sheet edit permission, Monitoring tab, at folder upload permission. Ang green CI ay hindi kapalit ng check na ito.

## 2. Branding ownership finding: ayusin kung kailangan ng public verification

1. Panatilihing publicly accessible ang homepage, privacy, terms, at verification file.
2. Sa Search Console, gamitin ang account na may verified ownership ng eksaktong `https://solar-solutions-ph.vercel.app/` property.
3. I-check na ang account na iyon ay **Owner o Editor** ng Google Cloud project.
4. Sundin ang Google's displayed instruction na maghintay ng 24 hours pagkatapos ma-verify ang ownership bago mag-retry.
5. Sa Branding → View issues, piliin ang **I have fixed the issues**, pagkatapos **Proceed**.
6. Kung nananatili ang finding kahit tama at propagated na ang ownership, humingi ng review gamit ang proof ng verified property. Kung iba ang kasunod na finding, ayusin ang mismong finding na iyon.

Hindi sapat na ebidensiya ang lumang finding para sabihing awtomatikong bawal ang lahat ng `vercel.app` subdomains. Sinasabi ng Google na kailangang mapatunayan ang ownership ng homepage/subdomain. Ang custom domain ay opsiyon kung kailangan at hindi matanggap ang kasalukuyang ownership; hindi ito awtomatikong kailangang bilhin para sa limited personal use.

References: [Google homepage ownership remediation](https://support.google.com/cloud/answer/13807376?hl=en), [brand-verification requirements](https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification).

## 3. Mga lumang PDF na pending: kailangan ng original file

Ang committed 2026-10-23 monitoring report ay nagtala ng **18 older proposals** na walang original PDF sa private storage. Historical count ito; i-refresh ang staff panel para sa current list.

1. Hanapin ang records na may `PDF_PENDING` / “PDF pending” sa **Clients & Proposals**.
2. I-match ang proposal number/ID sa orihinal na PDF sa office laptop, downloads, email archive, o backup.
3. Ibalik ang exact original PDF sa existing authorized upload-and-record workflow: `DataService.uploadProposalPdf(proposalId, pdfBlob)`, pagkatapos `DataService.recordProposalPdf(accessToken, proposalId, path)` sa valid session ng mismong project.
4. Canonical private storage location: bucket `proposal-pdfs`, path `proposals/<proposal-id>.pdf`. Kailangan ding ma-record ang path sa proposal sa pamamagitan ng authorized workflow; storage upload lamang ay hindi sapat.
5. Gamitin ang **Retry queued saves** at buksan ang resulting Drive PDF.

Kung walang original, manatiling pending at gumawa ng hiwalay na desisyon kung kailangan ng bagong proposal version. Huwag gumawa ng pekeng historical PDF, palitan ang lumang presyo/snapshot, o mag-resend ng email para lang mawala ang pending status.

## 4. Final acceptance checks

- Sa staff panel, connected ang Google at nabubuksan ang parehong destination.
- Gumamit ng isang malinaw na test assessment, i-save, at kumpirmahin ang matching record sa private Monitoring tab.
- Generate/save ng test proposal PDF. Buksan ang exact Drive PDF, tiyaking tumutugma ang proposal ID/number at laman. Iwasang magpadala ng email kung hindi bahagi ng test.
- Ulitin ang refresh/retry: dapat parehong rows at PDF IDs ang ina-update, walang duplicate.
- Isara ang app at i-check ang scheduled `client-monitoring` invocations sa Supabase logs pagkatapos ng isang five-minute interval. Historical report says enabled; re-check bago tawaging currently healthy.
- Subukan ang live full assessment/3D walkthrough sa desktop at mobile. Kasama sa current CI ang landing 3D preview controls, hindi lahat ng private app scenarios.

Kung scheduler ang sira, tingnan ang committed `supabase/monitoring/enable-scheduler.sql` at existing job bago baguhin. Huwag mag-install ng pangalawang retry job o baguhin ang database nang hindi chine-check ang existing state.

## Error guide

| Mensahe / code | Ayusin |
| --- | --- |
| Staff sign-in / Administrator access required | Sign in bilang active admin; hindi sapat ang public assessment session. |
| `GOOGLE_AUTH_REQUIRED` | Kumpletuhin ang server OAuth credential sa section 1. |
| `GOOGLE_AUTH` / invalid grant | I-check ang matching client ID/secret; mag-renew ng expired/revoked token. |
| `DRIVE_AUTH_MODE` | Para sa My Drive gumamit ng user OAuth. Service account alternative requires a Google Workspace Shared Drive folder. |
| `MONITORING_SHEET_ACCESS` / Google 403 | I-check ang enabled APIs, authorized scopes, at edit permissions ng actual monitoring account. |
| `MONITORING_TAB` / `MONITORING_SHEET_REQUIRED` | Pagkatapos ng credentials, gamitin ang Set up monitoring sheet; huwag gumawa ng duplicate workbook kung existing na. |
| `PDF_PENDING` / `PDF_INCOMPLETE` | Recover/restore the original complete PDF through the authorized workflow. |
| `DRIVE_FILE_CONFLICT` | I-check ang actual file/record identity at checksum; huwag mag-overwrite ng ibang proposal. |
| `GOOGLE_UNAVAILABLE` / Google 429 or 5xx | Naka-queue ang saved record; hintayin ang retry at i-check ang logs kung patuloy. |

## Branch audit at saklaw ng push

Ang current task's completion files ay naisama na sa main via PR #12. Hindi kailangan ng duplicate merge para sa branch na iyon.

May older branches na may sariling commits at malayo na sa current main. Kabilang dito ang `feat/solar-digital-twin`, `feat/solar-client-platform`, `feat/dual-sheet-boq-integration`, `landing-day-of-solar`, `proposal-ui` / `test/new-experiment`, `codex-token-optimization`, at `worktree-engineering-control-center`. Ang open PRs [#3](https://github.com/maeannsb6-lgtm/Solar-Solution---STEC/pull/3) at [#4](https://github.com/maeannsb6-lgtm/Solar-Solution---STEC/pull/4) ay historical engineering changes, 173 main commits behind at audit time, at may lumang migration layouts.

Preserved ang mga branch/PR na ito. Kailangan ng hiwalay na review/port kung may gusto pang feature doon; hindi sila basta isinama sa current 3D/Drive handoff dahil puwedeng maibalik ang obsolete app at conflicting migration files.

Para sa office laptop, i-check ang `git status` at `git diff`; i-commit at i-push ang intended source files sa sariling branch kung may unpushed work. Huwag isama ang private keys, Google client secrets, tokens, o local runtime credentials.

## Limitasyon ng audit na ito

GitHub access worked. Local shell/browser automation repeatedly failed with `MXC launcher / CreateProcessSecurityEnvironment` and Node kernel exits. Dahil dito, walang fresh private account consent, server secret update, live database mutation, o authenticated end-to-end Drive verification sa audit na ito. Ang committed setup report at CI results ay malinaw na hiwalay sa live verification na kailangang matapos.
