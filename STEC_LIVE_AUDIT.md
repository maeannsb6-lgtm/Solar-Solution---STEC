# STEC live audit at natitirang ayusin

Website: https://solar-solutions-ph.vercel.app/  
Petsa: 25 October 2026, Pilipinas.

## Kasalukuyang resulta

**Pinakahuling full production run: 30 passed / 1 failed sa 31 checks.** Pumasa na ang hero at package 3D controls sa desktop at mobile, kasama ang 3/6/10 kW choices, utility room, wiring, rotation at reset. Pumasa rin ang form-to-proposal-format flow sa parehong layout. Ang natitirang failed check ay desktop pointer click sa closing “Start assessment” link: nag-timeout ang browser sa paghintay na stable ang target. May hiwalay na focused keyboard-navigation retest; nasa evidence section ang resulta. Hindi ito all-pass pointer/physical-device claim.

Ang huling production audit bago ang recovery fix ay **29 passed / 2 failed** sa 31 checks. Parehong package-3D checks ang failed at may desktop graphics-loss notice; naka-link sa ibaba ang original evidence.

Ang assessment flow sa desktop at mobile ay umabot sa pagpili ng proposal format: contact validation, energy input, optional technical inspection, configuration, finance at recommendation. Gumagana ang interactive fallback location map at manual address field. Hindi pa nito pinatutunayan ang tunay na final PDF/email delivery.

**Code validation:** [Verify STEC sa main](https://github.com/maeannsb6-lgtm/Solar-Solution---STEC/actions/runs/40119943894) passed: **96 tests**, build, desktop/mobile 3D interactions at forced graphics recovery. Pagkatapos ng restoration, parehong may nonblank rendered pixel at walang WebGL errors. May hiwalay na nonfatal Three.js shadow-mode deprecation warning.

## Mga naayos sa main

[PR #13](https://github.com/maeannsb6-lgtm/Solar-Solution---STEC/pull/13):

- Isinama sa deployment ang apat na existing browser scripts na dating nag-404: navigation standard, roof-age advisory, recommendation cleanup at sidebar cleanup.
- Hinihintay na ang Google Maps SDK callback at usable constructors bago gamitin ang map. May timeout at authorization-failure fallback.
- Nilagyan ng accessible invalid state at error descriptions ang phone/email inputs.

## 3D recovery fix

[PR #14](https://github.com/maeannsb6-lgtm/Solar-Solution---STEC/pull/14), merged at deployed sa main commit `2ea8655a070498c68f0a72b7519872ad8fcdf53a`:

- Ina-activate muna ng explicit scene controls ang explorer; hindi na nakadepende lang sa timing ng scroll observer.
- Dini-disable ang scene controls habang lost ang graphics context.
- Nililinis ang old-context GPU handles habang lost pa ang context. Sa restoration, sinusubukang mag-render bago ibalik ang controls at iisang animation loop. Napapanatili ang napiling package/view.
- Hindi na nire-resize ang canvas/composer kapag hindi naman nagbago ang size o render ratio.
- May regression tests para sa activation, restoration/failure at unchanged-size handling. May browser test na sadyang naglo-lose/nagre-restore ng WebGL context.

## Saklaw at limitasyon ng live checks

Remote full Chromium sa Linux virtual display ang ginamit: desktop 1440×900 at narrow/mobile layout 390×844. Hindi ito physical-phone test o control ng mismong Windows browser mo. Hindi gumagana ang local automation runtime; ang request na buksan ang site panel sa Codex ay bumalik na queued.

Normal animated homepage ang ginagamit, walang QA query flag. May keyboard checks para sa 3D controls; nagkaroon ng intermittent pointer/screenshot timeouts sa software renderer. Hindi patunay ng physical-device performance ang isang passed remote run.

Naka-isolate ang project creation/proposal mutation RPCs gamit ang synthetic responses. Naka-block ang actual email/upload. Production catalogue/config reads at normal BOQ adapter sync ay pinayagan; puwedeng ma-refresh ang existing pricing snapshots gaya ng regular app load. Hindi ito blanket read-only database test. Ang synthetic project ay hindi tunay na backend record, kaya expected na may assistant-history authorization errors.

**Hindi pa live verified:** tunay na final PDF generation/upload/email inbox delivery, AI answers, at logged-in admin CRUD. Hindi sapat ang proposal-format navigation para sabihing passed ang delivery.

## Natitirang ayusin at paano

### Google Maps website restriction

Production error: `RefererNotAllowedMapError`. Gumagana ang alternate Leaflet/OpenStreetMap pin at manual entry; hindi pa gumagana ang normal Google Maps/Places gamit ang browser key na iyon.

1. Buksan ang [Google Cloud API credentials](https://console.cloud.google.com/apis/credentials?project=solar-solution-506903).
2. Piliin ang browser Maps key na ginagamit ng deployed `STEC_GOOGLE_MAPS_API_KEY`. Kung nasa ibang Cloud project ang key, doon ito ayusin.
3. Sa Websites/HTTP referrers, idagdag ang `https://solar-solutions-ph.vercel.app/*`. Panatilihin ang ibang valid production referrers; huwag alisin lahat ng restrictions.
4. I-check ang enabled APIs, key API restrictions at Maps billing para sa ginagamit na Maps/Places/geocoding features.
5. Save, reload at retest. Fixed lang kapag gumagana na ang Google map/Places at wala na ang referrer error.

Hindi ito kapareho ng OAuth Branding o Drive/Sheets authorization. Hindi maa-edit mula sa available tools ang Cloud account setting.

References: [Google Maps error codes](https://developers.google.com/maps/documentation/javascript/error-messages), [API-key restrictions](https://developers.google.com/maps/api-security-best-practices), [SDK callback](https://developers.google.com/maps/documentation/javascript/load-maps-js-api).

### Latest BOQ snapshot / presyo

Sa sampled Standard On-Grid 6 kW review, may estimate pero may “Pricing unavailable” status para sa latest approved snapshot. Pinapayagan ng existing code ang company-pricing fallback na may warning. Hindi ito patunay na approved ang fresh spreadsheet snapshot.

Authorized engineer: i-check ang source workbook at BOQ sync/approval para sa eksaktong package, system type, capacity at critical-load scope. Kumpirmahin ang complete line quantities/prices bago ituring na confirmed customer quotation. Huwag baguhin ang historical saved proposal prices. Walang inimbentong presyo o binagong financial formula sa audit na ito.

### Google monitoring at lumang PDFs

- Na-verify nang live ang Drive/Sheets connection noong 24 October. Nasa [STEC next steps](STEC_NEXT_STEPS.md) ang replay evidence at token-renewal instructions.
- Hiwalay pa ang Google OAuth Branding review. May successful website-ownership screenshot na, pero kailangan ang naaangkop na Google-side review.
- **18 original proposal PDFs ang hindi makita.** Hindi alam ng owner kung nasaan o maaaring wala na. Saved snapshots ay hindi original PDF bytes; mananatiling pending ang exact-original archive hanggang may ma-recover na mismong files.
- Hindi naa-access dito ang hindi na-push na office-laptop files.
- Ang “Explore Energy Flow” sa assessment ay disclosed preview na naghihintay pa ng engineering-data integration. Hiwalay ito sa functional public 3D walkthrough.

## Ebidensiya at rerun

Bago ang 3D recovery fix: [live run 40115216640](https://github.com/maeannsb6-lgtm/Solar-Solution---STEC/actions/runs/40115216640), [screenshots/report artifact](https://github.com/maeannsb6-lgtm/Solar-Solution---STEC/actions/runs/40115216640/artifacts/12568416521). Artifact retention: seven days.

Pagkatapos ng 3D fix: [full live run 40119943828](https://github.com/maeannsb6-lgtm/Solar-Solution---STEC/actions/runs/40119943828), [report/screenshots](https://github.com/maeannsb6-lgtm/Solar-Solution---STEC/actions/runs/40119943828/artifacts/12570697308).

**Focused desktop link retest: passed.** Na-activate ang production closing CTA gamit ang keyboard at bumukas ang `/app.html` na may visible client-name field. Naka-block ang backend writes sa test na ito. [Run 40121555991](https://github.com/maeannsb6-lgtm/Solar-Solution---STEC/actions/runs/40121555991), [navigation evidence](https://github.com/maeannsb6-lgtm/Solar-Solution---STEC/actions/runs/40121555991/artifacts/12571526500). Hiwalay ito sa full run; hindi nito ginagawang passed ang dating pointer-click timeout.

GitHub Actions → **Audit live STEC website** → **Run workflow** on main. Buksan ang `live-site-evidence` artifact para sa `report.json` at captured images. Huwag mag-paste ng credentials sa runner o chat.
