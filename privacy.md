# Privacy and data protection: working document (REV-176)

Internal working document. Reviewed with the operator's lawyer and native speakers on 2026-12-19 (REV-300): the Privacy Notice, the DPA and consent text v3 were approved as they are, and the points of section 6 and the transfer safeguards were confirmed. Placeholders stay until a real launch: `[Operator legal name]`, `[Operator address]`, `[privacy contact email]`.

## 1. Purpose and public documents

Two public documents live in the Revamp-dev repository and are the canonical texts:

* Privacy Notice, version 1.0, effective 2026-12-19: [docs/legal/privacy-notice.md](https://github.com/yurykurouski/Revamp-dev/blob/main/docs/legal/privacy-notice.md). The dashboard bundles this file and shows it at `/privacy` (public, no sign-in).
* Data Processing Agreement (platform and studio), version 1.0: [docs/legal/dpa.md](https://github.com/yurykurouski/Revamp-dev/blob/main/docs/legal/dpa.md).

This file is the working layer behind them: the data inventory, the retention schedule with what the code enforces, the opt-out process, the Poland and Lithuania research and the open gaps. Facts below were checked in the code on 2026-12-19.

## 2. Data inventory

"Enforced" means the code deletes or stops using the data by itself. Since REV-294 three collections have TTL indexes (`analyticsevents` 365 days, `platformemails` 90 days, `privacyrequests` 3 years) and a daily `retention-sweep` worker job erases unconfirmed owner requests, ended consents and inactive leads through the REV-295 erase functions.

| Store | Data | Subjects | Source | Purpose | Lawful basis | Retention (proposed) | Deletion mechanism | Enforced in code? |
|---|---|---|---|---|---|---|---|---|
| `leads` | business name, `contactEmail`, `contactPhone`, `phoneE164`, `ownerName`, address, site URL | business contacts, sole traders | public sites, OSM, Google Places, operator input | prospecting | legitimate interest (Art. 6(1)(f)) plus national e-marketing rules | while the studio keeps it, at most 24 months after last activity | daily `retention-sweep` (REV-294), admin erase (REV-295) | yes (REV-294) |
| `audits` | `extractedContacts`, site content, screenshots (S3), measurements | same | crawl of the public site by deterministic code | audit, prototype | same | with the lead | daily `retention-sweep` (REV-294), admin erase (REV-295) | yes (REV-294) |
| `mvpprojects` | generated page (placeholders only), files in `revamp-demos` | same | generated | prototype | same | with the lead | daily `retention-sweep` (REV-294), admin erase (REV-295) | yes (REV-294) |
| `emailcampaigns` | `recipientEmail`, draft, simulated outbox | recipients | lead | outreach (delivery is simulated, REV-221) | same | with the lead | daily `retention-sweep` (REV-294), admin erase (REV-295) | yes (REV-294) |
| `analyticsevents` | `ipHash` (HMAC-SHA-256 of the IP with a key derived from `JWT_SECRET`, 32 hex; REV-296), raw `userAgent`, event type, time | recipients | pixel and links | measuring opens and clicks | legitimate interest | 12 months | TTL index on `timestamp` | yes (REV-294) |
| `businesses` | domain, niche, city, `optedOutAt` | businesses | public | shared registry | legitimate interest, legal obligation (opt-out) | while needed; opt-out entry indefinitely | none | opt-out is enforced for every studio |
| `suppressedaddresses` | SHA-256 of the opted-out address (no plain address) | recipients | unsubscribe click | keep an opt-out | legal obligation, legitimate interest | indefinitely | lifted only by the owner's later consent | yes (consent lifts it, nothing else) |
| `privacyrequests` | HMAC of the subject (never the address or domain), actor user id, kind, counts and ids, storage failures | data subjects, platform admins | admin Privacy tab (REV-295) | record of data-subject requests | legal obligation (Art. 5(2) accountability) | 3 years | TTL index on `createdAt` | yes (REV-294) |
| `ownerrequests` | domain, city, `requesterIpHash` (HMAC), `confirmation.email`, token hashes, `consent` (text, version, language, time, HMAC of IP), prototype | owners | the public check | owner request, consent | consent (Art. 6(1)(a)); security: legitimate interest | unconfirmed: link expiry plus 30 days; consent: while active plus 3 years | daily `retention-sweep` (REV-294), admin erase (REV-295) | yes (REV-294) |
| `platformemails` | simulated confirmation emails (address, links) | owners | platform | confirmation | consent / contract | 90 days | TTL index on `createdAt` | yes (REV-294) |
| `users`, `memberships`, `invitations`, `organizations` | email, name, scrypt hash, role, invitation token hash and address, studio name and sender | studio users | sign-up | accounts | contract (Art. 6(1)(b)) | until deletion, then 30 days | none | invitations expire after 7 days (status only); no account deletion |
| `interests`, `lots`, `contactrights`, `rightrefunds` | niche and city of interest, prices, rights | studios | studio | market | contract | with the account | none | no |
| `lotreservations`, `ledgerentries` | Stripe ids, amounts, statuses (no card data) | studio users | Stripe | payments | contract, legal obligation (Art. 6(1)(c)) | 5 years from the end of the financial year | none | no |
| Logs | request logs (token segments redacted), worker lines | all | runtime | security | legitimate interest | see the retention table | rotation, Loki compactor | yes (see section 4) |
| Backups | MongoDB dump and MinIO archive, daily 03:15 | all | `deploy/backup.sh` | recovery | legitimate interest | newest 7 | the script keeps 7 | yes; no copy outside the server (decision of REV-299); `deploy/restore.sh` applies erasures, suppressions and opt-outs made after the backup again |

## 3. Roles

| Data | Studio | Platform |
|---|---|---|
| Leads, audits, MVPs, campaigns, outbox, events of the studio's campaigns | controller | processor (DPA clause 3) |
| Registry of businesses, opt-out list, owner check and consent, market (lots, demand), platform accounts | none | independent controller |
| A studio's own outreach after a right is bought or an owner consents | controller (Art. 14 information in its first email) | none |

Not joint controllers (Art. 26): the studio does not decide the purposes or means of the registry, the check or the market, and the platform does not decide how a studio uses its leads. The platform only builds the tool.

## 4. Retention schedule

| Data | Period | Status |
|---|---|---|
| Lead contacts and audits of a studio | while kept, at most 24 months after last activity (latest of the lead, its campaign and its newest event); unusable at once after opt-out | enforced (REV-294: daily `retention-sweep`, `RETENTION_LEAD_INACTIVE_MONTHS`; skips `demo-seed`; a lead a right or lot depends on stays without personal data) |
| Tracking events | 12 months | enforced (REV-294: TTL index on `analyticsevents.timestamp`) |
| Owner request never confirmed | until the link expires (`OWNER_CONFIRMATION_HOURS`, 24 h) plus 30 days | enforced (REV-294: daily sweep, `RETENTION_UNCONFIRMED_REQUEST_DAYS`) |
| Consent record | while active, then 3 years after withdrawal or end (end of the linked right, else the consent time) | enforced (REV-294: daily sweep, `RETENTION_CONSENT_YEARS`) |
| Suppression / opt-out entry | indefinitely, hash only | enforced (nothing deletes it) |
| Studio user account | until deletion, then 30 days | planned (no deletion function) |
| Payment and ledger records | 5 years from the end of the financial year | kept: no sweep, erase or TTL touches them (REV-294, REV-295); deletion after 5 years is not automated |
| Owner prototype | until withdrawal or expiry | enforced (hourly sweep `sweepOwnerPreviews`) |
| Container logs (production) | json-file driver, 5 files of 20 MB per container (`docker-compose.prod.yml`) | enforced |
| Loki (monitoring profile, `deploy/loki/loki.yml`) | `retention_period: 72h`, compactor deletes older chunks | enforced; the profile is optional and is not in the production compose |
| Prometheus (monitoring profile) | no `--storage.tsdb.retention.time` flag, so the Prometheus default of 15 days; metrics carry bounded route labels, no personal data | enforced by default |
| Backups | daily at 03:15, newest 7 of each kind (`BACKUP_KEEP`), then overwritten | enforced; deleted data stays in a backup for up to 7 days, and a restore re-applies later erasures and opt-outs (REV-299); stated in the notice and DPA Annex II |

## 5. Opt-out and consent withdrawal process

* **Recipient (unsubscribe).** Every outreach email has `List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058 one click) and a footer link `/api/v1/track/unsubscribe/<token>`. One click: the business gets `optedOutAt`, the address hash goes to `suppressedaddresses`, every lead of the business becomes `UNSUBSCRIBED` (terminal), open campaigns close, live lots are withdrawn and the studios' rights end (with a partial refund where paid). It applies to every studio.
* **Owner (withdrawal link).** The confirmation email carries `/check/withdraw#<token>`; it never expires. Withdrawing moves the request to `WITHDRAWN`, ends the right, opts the business out, suppresses the address and writes a pro-rata refund to the studio (REV-258). The prototype is deleted by the sweep.
* **Data-subject request by email** (access, rectification, erasure, restriction, portability). The operator reads the request at `[privacy contact email]`, verifies the sender controls the address, and answers within one month (Art. 12(3)) with the **Privacy** tab of the admin page (REV-295; platform admins only): **Look up** an email address or domain (counts per collection, plus what is always kept), **Export JSON** for access and portability, **Erase** (typed confirmation) for erasure. Erase deletes leads with their audits, prototype pages, campaigns and tracking events, owner requests with their emails, and invitations, and anonymises accounts; it keeps ledger entries, reservations, refunds, contact rights, lots, the opt-out list and the business record, and keeps a lead, audit or owner request that a right or lot in force depends on with its personal data removed. It refuses the only owner of a studio with other members, an account with a payment in flight, and the admin's own account. Every action writes a `privacyrequests` record with an HMAC of the subject, the actor, counts and ids. Rectification is still done in the normal screens.
* **What each step changes:** statuses (`UNSUBSCRIBED`, `WITHDRAWN`), `Business.optedOutAt`, `SuppressedAddress`, `ContactRight.endedAt`, `RightRefund`.

## 6. Marketing email rules: Poland and Lithuania

Confirmed by the operator's lawyer on 2026-12-19 (REV-300). Poland art. 398 was also read in the official Sejm text (api.sejm.gov.pl, Dz.U. 2024 poz. 1221): prior consent for every subscriber or end user, businesses included. The sources below are kept as found.

### 6.1 Common EU base

* GDPR Art. 6(1)(f) and recital 47: direct marketing may be a legitimate interest. Art. 21(2) and (3): the right to object to direct marketing is absolute and the processing must stop. Art. 13 and 14: information duties. [EUR-Lex: Regulation (EU) 2016/679](https://eur-lex.europa.eu/eli/reg/2016/679/oj).
* ePrivacy Directive 2002/58/EC Art. 13: prior consent for email marketing to natural persons, an existing-customer exception, and Art. 13(5): Member States must ensure the legitimate interests of legal persons are sufficiently protected (so B2B is left to national law). [EUR-Lex: Directive 2002/58/EC](https://eur-lex.europa.eu/eli/dir/2002/58/oj). (Read from memory of the text, not re-fetched in this session: not confirmed on the page.)

### 6.2 Poland

* The Electronic Communications Law (Prawo komunikacji elektronicznej, Dz.U. 2024 poz. 1221, in force 10 Nov 2024) took over the former Act on Providing Electronic Services art. 10 and Telecommunications Law art. 172. Art. 398 forbids using automated calling systems or telecommunications terminal equipment to send commercial information, including direct marketing, to a subscriber or end user without their prior consent. Article number 398 confirmed by several commentaries: [lexlege.pl art. 398](https://lexlege.pl/komunik-elektr/art-398/), [Wolters Kluwer commentary](https://www.wolterskluwer.com/pl-pl/expert-insights/jak-prowadzic-dzialania-marketingowe-zgodnie-z-rodo), [iFirma](https://www.ifirma.pl/blog/prawo-komunikacji-elektronicznej-juz-opublikowane-nowe-zasady-zgod-marketingowych-w-2024-roku/). The exact text on ISAP (isap.sejm.gov.pl) could not be fetched: not confirmed word for word.
* Scope: a law-firm commentary says the law does not distinguish consumers and businesses, so B2B contact needs prior consent too ([prawo.pl](https://www.prawo.pl/biznes/zgody-marketingowe-i-kontakty-handlowe-co-mowi-prawo-komunikacji-elektronicznej,530981.html), secondary source, page not readable here). The statutory definition of "użytkownik końcowy" and an official UKE or UODO statement on companies: not confirmed. A Sejm interpellation reply cites a UKE letter of 23 September 2025 on art. 398, 421 and 423 ([api.sejm.gov.pl](https://api.sejm.gov.pl/sejm/term10/interpellations/attachment/ATTDMGHNP/i12337-o1.pdf)); the document could not be read: not confirmed.
* Exception: when the recipient started the contact, one commentary says legitimate interest suffices and art. 398 consent is not needed (Wolters Kluwer, above). This matches Revamp's inbound flow, where the owner asks for contact.
* Consent given before 10 Nov 2024 may not satisfy the new information duties (Wolters Kluwer). Sanctions: art. 445(5) lets the President of UKE impose a fine (iFirma); the amount (up to 3% of revenue or PLN 1,000,000) is from a secondary source: not confirmed. Regulators: UKE for the law; UODO for personal data ([uodo.gov.pl](https://uodo.gov.pl), [uke.gov.pl](https://uke.gov.pl)).
* **Consequence for Revamp:** outbound email to a Polish business (including a sole trader) only after prior consent. The inbound owner flow (the owner asks, confirms the address and consents) is the compliant channel. The code does not yet block a studio from emailing a Polish lead without consent: a gap (section 7).

### 6.3 Lithuania

* The plan expected art. 69; that is wrong. Direct marketing is **art. 81** of the Law on Electronic Communications (Elektroninių ryšių įstatymas, No IX-2135), "Tiesioginė rinkodara" (the 2011-2012 draft bill that numbered it 69 was withdrawn, so the number 69 comes from the draft).
* Text as printed on [infolex.lt](https://www.infolex.lt/ta/1105589:str10) (the replacement of art. 81 by Article 10 of the amending act, marked in force from 2026-07-01, page printed 2026-12-19): para 1: electronic communications services, including email, may be used for direct marketing only with the prior consent of the subscriber or registered recipient; **such consent is not needed when the subscriber or registered recipient is a legal person**, who must get a clear, free and easily usable way to refuse. Para 2: existing-customer exception for a natural-person customer's email obtained when selling goods or services, for the sender's own similar goods or services, with a free opt-out on every message. Para 3: forbidden to send marketing email that hides the sender, lacks a valid address to stop it, or encourages visiting non-compliant sites.
* The State Data Protection Inspectorate (VDAI) FAQ of 19 May 2026 says the art. 81 amendment simplifying direct marketing to legal persons took effect on **22 April 2026** ([vdai.lrv.lt FAQ PDF](https://vdai.lrv.lt/public/canonical/1779182967/1405/05-19_DUK_Tiesiogin%C4%97%20rinkodara_juridiniai_asm_svetainei.pdf), seen only through a search summary; the page returned 403). The two sources disagree on the date (22 April 2026 versus 1 July 2026): not confirmed which; both are in the past on 2026-12-19. The official consolidated text on e-seimas.lrs.lt / e-tar.lt could not be read: not confirmed word for word.
* Sole traders (individualios veiklos) are natural persons, so the consent rule applies to them; the text above names "juridinis asmuo" only. Whether a sole trader's business address is treated as a legal person's: not confirmed.
* Regulators: VDAI for personal data ([vdai.lrv.lt](https://vdai.lrv.lt)); the Communications Regulatory Authority RRT for electronic communications ([rrt.lt](https://www.rrt.lt)).
* **Consequence for Revamp:** email to a legal person (UAB, AB, MB when a legal person) is allowed without consent with an opt-out in every message, which the one-click unsubscribe already gives; email to a sole trader or other natural person needs prior consent or the existing-customer exception. A studio cannot tell the two apart from the data Revamp holds today (no legal form field): a gap.

### 6.4 Other markets

Belarus and Russia are out of scope for outreach. Every new market needs this review before any email goes there.

## 7. Known gaps and follow-ups

Re-checked in code on 2026-12-19. Follow-up ticket numbers are added after the merge.

1. **`IP_SALT` default.** Done (REV-296): tracking IPs are HMACs keyed from `JWT_SECRET` under their own label (`apps/api/src/services/ip-hash.ts`); no code default, no `IP_SALT`. Events stored before keep their old hashes.
2. **Recipient address in worker logs.** Done (REV-297): every address in a log goes through `maskEmail` (`@revamp/db`, `j***@example.com`), and `scripts/__tests__/log-guard.spec.ts` fails on an unmasked one in the API, the workers or `packages/db`.
3. **No TTL or sweep.** Done (REV-294): TTL indexes on `analyticsevents`, `platformemails` and `privacyrequests`, and a daily `retention-sweep` for unconfirmed requests, ended consents and inactive leads (Privacy Notice 1.3).
4. **No erase or anonymise a lead, and no export.** Done (REV-295): the admin Privacy tab and `@revamp/db` `privacy` module (lookup, export, erase), logged in `privacyrequests`.
5. **`revamp_read` sees contacts unmasked.** Still true (database-expertise section 11); keep.
6. **Country rule in code.** Done (REV-298): `Lead.countryCode` (listing country or OSM search area, listing address, audit address, ccTLD; never a model) and the rule table `email-marketing-rules.ts` (`PL` consent required, `LT` legal person or consent, other legitimate interest). Approval answers `409 MARKETING_CONSENT_REQUIRED` / `409 LEGAL_PERSON_CONFIRMATION_REQUIRED`; the campaign stores `legalBasis`.
7. **Studio users cannot be deleted.** Done (REV-295): erase anonymises the account (`erased-<id>@invalid.local`, memberships removed, sign-in refused) and keeps its records.
8. **Backups.** Done (REV-299): retention stated in the notice (1.2) and DPA Annex II; `deploy/restore.sh` takes a safety backup, restores, then runs `privacy-reapply` so erasures, suppressions and opt-outs made after the backup are applied again. No off-server copy, on purpose: it needs an account and key handling not chosen yet; losing the server loses the backups (an encrypted `restic` copy is a possible later ticket).
9. **Translations.** Done (REV-300): native speakers and the lawyer approved v3 in pl, lt, be and ru as it is; a test pins each text by SHA-256, so a change must become v4.
10. **Transfer safeguards.** Done (REV-300): confirmed as the EU-US Data Privacy Framework or Standard Contractual Clauses in each provider's data processing terms (DPA sub-processor table).

## 8. Consent text history

* **v1** (REV-257, draft, English): withdrawal "on my request page". Stored on early consents; refused for new consents.
* **v2** (REV-259, draft, English): withdrawal through the link in the confirmation email. Stored; refused for new consents (`409 OWNER_CONSENT_TEXT_OUTDATED`).
* **v3** (REV-176, final): English master and translations in pl, lt, be and ru (reviewed and approved as they are by native speakers and the lawyer on 2026-12-19, REV-300). It adds the sentence that Revamp processes the data as described in its privacy notice. The stored consent keeps the exact text and its `language`.
