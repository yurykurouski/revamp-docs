# API changelog

Changes to the public surface of `/api/v1`, newest first, with the Linear ticket that made each one. The format follows [Keep a Changelog](https://keepachangelog.com/); the specification version (`info.version` in `reference/openapi.yaml`) follows [SemVer](https://semver.org/). Releases before 1.0.0 were not versioned; their entries are grouped by date.

## [2.15.2] — 2026-12-17

### Removed
- **`__v` from every response (REV-287).** Mongoose's version key is no longer sent; the API drops it from every JSON response, lean reads included. `Lot` and `PlatformScan` no longer list it. It was documented in 2.15.1 as optional and not to be relied on.

## [2.15.1] — 2026-12-16

### Fixed
- **Response schemas now match what the API sends (REV-215).** The new contract test compares real responses with this document and found fields and values the schemas did not describe. No response of the API changed; only the document:
  - `GET /health`: `release`.
  - `Lead`, `Audit`, `MvpProject`: `id`, the same value as `_id`, present when the API serializes a document (optional).
  - `Audit`: `updatedAt` (required); `screenshotUrls.desktopOriginal` and `mobileOriginal` may be an empty string until a screenshot exists.
  - `PlatformScan`: `cityKey` and `requestedBy`.
  - `POST /discovery`: `data.params`, the search as it was queued.
  - `Lot` and `PlatformScan`: `__v`, Mongoose's version key (optional; do not rely on it).
  - Purchase simulation: `overpaymentCents` is a number, not an integer (a mean over the runs).

## [2.15.0] — 2026-12-15

### Added
- **`GET /openapi.json` (REV-178).** The API serves this specification, public, cached for five minutes.

### Changed
- **The specification is generated from code (REV-178).** Every operation, parameter, request and response schema now comes from the operation registry in `apps/api/src/openapi/` and the Zod schemas of `@revamp/validation`; `openapi.yaml` is written by `npm run docs:openapi` and is no longer edited by hand. `tools/generate-request-schemas.mjs` and `schemas/requests.yaml` are removed (request schemas are now components of the document).
- Response schemas follow the `shared-types` interfaces exactly, so fields the hand-written ones lacked are now documented: `ownerRequestId`, `ownerConsentEmail`, `ownerConsentedAt` and `generationFailure` on `Lead` and `LeadListItem`; `origin` on `Lot`; `verifiedOwnerRequest` on `MaskedLot`; `requestedProvider`, `requestedModel`, `comparisonBannerUrl` and `versions[].jobId` on `MvpProject`; `Lot.withdrawReason` gains `invalid_business` and `superseded_by_inbound`. Required lists match the interfaces. No response of the API changed.
- Query parameters follow their Zod schemas: `GET /leads` `status` and `niche` are documented as strings (the API never checked them against an enum), `GET /discovery/reverse-geocode` `lat` and `lng` are required.
- `servers` is the relative `/api/v1`, so the served document works on any host.

## [2.14.0] — 2026-12-15

### Added
- **Rate limits (REV-195).** Every operation except `GET /health` and `POST /payments/webhook` counts against a per-client-address limit (600 per 60 s); the `/track` routes add a per-address limit (300 per 60 s, not on unsubscribe) and a per-campaign-token limit (30 per 600 s). Over a limit: `429 RATE_LIMITED` with `Retry-After`. New error code `RATE_LIMIT_UNAVAILABLE` (503), not returned while these limits fail open.

## [2.13.0] — 2026-12-10

### Added
- **Owner check (REV-254 to REV-259).** Nine public operations, tag *Owner check*, no account: the captcha, the view token, the confirmation token and the withdrawal token are the credentials.
  - `POST /public/checks` (REV-254): start a check of the owner's own site; the view token is returned once. `400 CAPTCHA_FAILED`, `503 CAPTCHA_NOT_CONFIGURED`, `503 CAPTCHA_UNAVAILABLE`, `503 AUDIT_QUEUE_UNAVAILABLE`.
  - `GET /public/captcha` (REV-259): the Turnstile site key.
  - `GET /public/checks/{viewToken}` (REV-254 to REV-259): the owner's view of the request.
  - `POST /public/checks/{viewToken}/confirmations` (REV-255): ask for the confirmation email (recorded in the simulated outbox, not delivered). `400 OWNER_ADDRESS_NOT_ALLOWED`, `409 OWNER_REQUEST_WRONG_STATE`.
  - `POST /public/confirm` (REV-255): confirm the address with the single-use token. `400 OWNER_CONFIRMATION_INVALID`.
  - `POST /public/checks/{viewToken}/preview/retry` (REV-256): retry a failed prototype. `409 OWNER_PREVIEW_NOT_RETRYABLE`, `409 OWNER_PREVIEW_RETRY_LIMIT`, `503 OWNER_PREVIEW_QUEUE_UNAVAILABLE`.
  - `POST /public/checks/{viewToken}/consent` (REV-257, text `v2` since REV-259): consent to one studio contacting the owner. `409 OWNER_CONSENT_NOT_ALLOWED`, `409 OWNER_CONSENT_TEXT_OUTDATED`, `409 OWNER_CONSENT_UNAVAILABLE`.
  - `POST /public/withdrawals/lookup` and `POST /public/withdrawals` (REV-258): the state of a consent and its withdrawal; the token of the emailed link goes in the body, the view token cannot withdraw. `400 OWNER_WITHDRAWAL_INVALID`, `409 OWNER_WITHDRAWAL_NOT_ALLOWED`.
- `GET /admin/platform-emails` (REV-255, platform administrators): the platform's simulated outbox, newest first.
- The 18 error codes the reference lacked: `REGISTRATION_CLOSED`, `AUTH_UNAVAILABLE`, `CAPTCHA_NOT_CONFIGURED`, `CAPTCHA_FAILED`, `CAPTCHA_UNAVAILABLE`, `CHECKS_UNAVAILABLE`, `OWNER_REQUEST_NOT_FOUND`, `OWNER_ADDRESS_NOT_ALLOWED`, `OWNER_REQUEST_WRONG_STATE`, `OWNER_CONFIRMATION_INVALID`, `OWNER_PREVIEW_NOT_RETRYABLE`, `OWNER_PREVIEW_RETRY_LIMIT`, `OWNER_PREVIEW_QUEUE_UNAVAILABLE`, `OWNER_CONSENT_NOT_ALLOWED`, `OWNER_CONSENT_TEXT_OUTDATED`, `OWNER_CONSENT_UNAVAILABLE`, `OWNER_WITHDRAWAL_INVALID`, `OWNER_WITHDRAWAL_NOT_ALLOWED`. `ApiErrorCode` now lists all 91 codes of `API_ERROR_CODES`.
- Schemas `OwnerRequestStatus`, `OwnerAuditSummary`, `OwnerPreviewView`, `OwnerCheckView`, `OwnerCheckCreated`, `OwnerCaptchaConfig`, `OwnerConfirmationRecorded`, `OwnerWithdrawalView`, `PlatformEmail`, and the named `AuditScores`, `WebVitals`, `MeasurementError` that `Audit` now references. Request schemas `CreateOwnerCheck`, `OwnerViewTokenParams`, `CreateOwnerConfirmation`, `OwnerConsent`, `OwnerWithdrawalToken`, `ConfirmOwnerAddress`, `AdminPlatformEmailsQuery`; `schemas/requests.yaml` was regenerated with zod 4 (`CreateOwnerConfirmation.email` is a plain string in the schema: the API trims and lowercases the address and converts its domain to punycode before it checks it, which JSON Schema cannot express), which also adds the e-mail `pattern`, the date-time `pattern` and the safe-integer `maximum` its converter writes for the existing schemas (the API's validation is unchanged).
- `guides/errors.md`, `guides/authentication.md` and `guides/concepts.md` describe the public routes, the new codes and the limiters.

### Changed
- `POST /auth/register` and `POST /auth/login` now document the answers REV-211 added: `403 REGISTRATION_CLOSED`, `429 RATE_LIMITED` and `503 AUTH_UNAVAILABLE` on sign-up, `429 RATE_LIMITED` on sign-in. This is documentation only; REV-263 changed no API behavior.
- The `RateLimit-Limit` header text no longer says "per studio": public and auth routes limit per client address.

## [2.12.0] — 2026-11-29

### Changed
- **The current price of a lot falls at each release slot (REV-242).** `GET /lots`: `priceCents` is now the current price of the lot (the audit price lowered by `LOT_PRICE_DECAY_PERCENT`, default 15 %, per release slot since `releaseAt`, rounded to `LOT_PRICE_STEP_CENTS`, never below the floor or one price step); no field was added. `POST /lots/{id}/reserve` charges the current price, and `amountCents` in the response and in the reservation is what was charged.

### Added
- `GET /admin/lots`: optional `currentPriceCents` on `OPEN` lots with `releaseAt` passed; `priceCents` there stays the audit price.

## [2.11.0] — 2026-11-29

### Added
- **Market simulation (REV-239).** `POST /admin/simulations` (platform administrators): a pure, seeded, synthetic model that compares three lot pricing rules over 16 scenarios. Optional body `{ seed, lots, studios, releases }` within bounds (seed 0 to 2147483647, lots 50-2000, studios 2-100, releases 5-200; defaults 42, 600, 20, 60); the same body gives the same report. The response is a `SimulationReport` (currency, per-scenario `rightsLimit`, `meanBudgetCents` and `listingCutOff`, per-rule metrics with `capBoundShare` and `thin`, English assumptions and summary). Nothing is stored; no database, network or model is used. Schemas `SimulationReport`, `SimulationScenario`, `SimulationRuleMetrics`.

## [2.10.1] — 2026-11-29

### Changed
- **PaymentIntents are cards only (REV-238).** `POST /lots/{id}/reserve` creates the PaymentIntent with `allowed_payment_method_types: ['card']`, so a redirect-based payment method can no longer be chosen and the dashboard's payment dialog needs no return URL. No request or response shape changed.
- `GET /auth/me` returns `platformAdmin` as before; the dashboard now reads it to show the Admin page (`/admin`) only to platform administrators. The API is otherwise unchanged by the new Market and Admin pages.

## [2.10.0] — 2026-11-29

### Added
- **Release slots (REV-237).** `GET /lots/releases` (every studio member): the fixed UTC hours lots open at (default 9 and 17) and the next 6 slots. A lot is invisible in `GET /lots` and cannot be reserved before its slot.
- **Platform scans (REV-237).** `POST /admin/scans` (`{ niche, city }`, `201`; `409 SCAN_ALREADY_ACTIVE`; `503 AUDIT_QUEUE_UNAVAILABLE`) and `GET /admin/scans`. Scans also start by themselves when 3 distinct studios want the same niche and city; nothing about that reaches a studio. Schemas `PlatformScan`, `ReleaseSchedule`.
- Error codes `SCAN_ALREADY_ACTIVE`, `SCAN_TOO_RECENT`, `RELEASE_TIME_NOT_ALLOWED`.

### Changed
- `POST /admin/lots/{id}/open`: `releaseAt` must be a release slot and not in the past, else `400 RELEASE_TIME_NOT_ALLOWED`; omitted it is the next slot (it was now).
- `POST /leads` and discovery import of a business whose lot is not released yet (`DRAFT`, or `OPEN` with a future `releaseAt`) give the lead its own audit instead of reusing the platform's, so nothing shows the business was audited before release. The lot is still withdrawn.
- `GET /lots`: the groups of the k threshold are case-insensitive by city.

## [2.9.0] — 2026-11-28

### Changed
- **The site is re-checked before the right is granted (REV-235).** A paid reservation is now `PAID` while the business's site is re-checked (`GET /reservations/{id}`); the right, lead and MVP job follow as `SUCCEEDED`. `Reservation.status` gains `PAID`.
- A business found invalid is refunded in full and its lot withdrawn: the reservation goes to `REFUNDING` and then `REFUNDED` with `refundReason: invalid_business` and the new `invalidReason` (`unreachable`, `closed`, `redesigned`, `blocked`). A re-check that could not finish refunds with `refundReason: verification_failed` and the lot returns to sale.
- `POST /leads` and discovery import of a business whose lot has a `PAID` reservation answer `409 CONTACT_RIGHT_HELD` with `details.expiresAt` of `now + LOT_RESERVATION_MINUTES` when the reservation's own end has already passed.

## [2.8.0] — 2026-11-28

### Added
- **Buying a lot (REV-234).** `POST /lots/{id}/reserve` (owner, operator) reserves an `OPEN` lot for 10 minutes and starts a Stripe PaymentIntent; the client secret is returned once and never stored. `GET /reservations/{id}` (every member; the client secret only to owner and operator while pending) and `POST /reservations/{id}/cancel`.
- `POST /payments/webhook` (public; the `Stripe-Signature` header is the credential, raw body): `payment_intent.succeeded` grants the contact right exactly once; a payment that cannot be granted is refunded; `payment_intent.payment_failed`, `payment_intent.canceled`, `refund.updated` and `refund.failed` are handled.
- Error codes `PAYMENTS_NOT_CONFIGURED`, `PAYMENT_PROVIDER_ERROR`, `LOT_NOT_AVAILABLE`, `RIGHTS_LIMIT_REACHED`, `RESERVATION_NOT_FOUND`, `RESERVATION_NOT_PENDING`, `INVALID_WEBHOOK_SIGNATURE`. Schemas `Reservation`, `ReservationCreated`.

### Changed
- `POST /leads` and discovery import of a business whose lot is `RESERVED` answer `409 CONTACT_RIGHT_HELD` until the reservation ends (the lot is not withdrawn).

## [2.7.0] — 2026-11-28

### Added
- **Studio interests (REV-236).** `GET /interests` (every member, newest first, at most 50), `POST /interests` (owner and operator; `{ niche, city }`) and `DELETE /interests/{id}`. An interest is private to the studio and gives no right, priority or reserved lot. Repeats are found by a normalized city; `409 INTEREST_ALREADY_EXISTS` carries `details.interestId`, `409 INTEREST_LIMIT_REACHED` at 50.
- `GET /admin/demand` (platform administrators): distinct studios per niche and city (`niche`, `minStudios` filters), with no ids.
- Error codes `INTEREST_NOT_FOUND`, `INTEREST_ALREADY_EXISTS`, `INTEREST_LIMIT_REACHED`. Schemas `Interest`, `InterestDemand`.

## [2.6.0] — 2026-11-28

### Added
- **Masked lot listings (REV-233).** `GET /lots` for every studio member (viewers included): open lots with `releaseAt` passed, as `MaskedLot` items (`id`, `niche`, `city`, `band`, `priceCents`, `currency`, `releaseAt` to the minute, signal levels `low`/`medium`/`high`), never anything that identifies the business. Groups of (`niche`, `city`, `band`) with fewer than 3 lots are withheld. Filters `niche`, `city`, `band`, `page`, `limit` (1-50).
- Per-studio rate limit on `GET /lots` (30 per 60 s by default): `RateLimit-Limit` and `RateLimit-Remaining` headers, `429 RATE_LIMITED` with `Retry-After` and `details.retryAfterSeconds`, and `503 LISTINGS_UNAVAILABLE` when the limit store is down (the request is refused, not let through).
- Error codes `RATE_LIMITED`, `LISTINGS_UNAVAILABLE`.

### Changed
- Lot prices are rounded to `LOT_PRICE_STEP_CENTS` (default 500) and kept within the floor and cap, so an exact price cannot identify a business. `need`, signals and band are unchanged.

## [2.5.0] — 2026-11-28

### Added
- **Platform administration (REV-232).** `/admin/*` routes for a platform administrator (an email in `PLATFORM_ADMIN_EMAILS`; anyone else gets `403 FORBIDDEN`): `POST /admin/platform-audits` (`201` queued, `200` an existing audit, `503 AUDIT_QUEUE_UNAVAILABLE`), `GET /admin/platform-audits/{id}`, `POST /admin/lots`, `GET /admin/lots`, `POST /admin/lots/{id}/open`, `POST /admin/lots/{id}/withdraw`. New schemas `Lot`, `LotStatus`, `PlatformAudit`, `PlatformAuditRequest`.
- `GET /auth/me` returns `platformAdmin: boolean`.
- Error codes `LOT_NOT_FOUND`, `LOT_NOT_ELIGIBLE`, `LOT_ALREADY_LIVE`, `LOT_NOT_PRICEABLE`, `LOT_TRANSITION_NOT_ALLOWED`, `PLATFORM_AUDIT_NOT_FOUND`, `NO_COMPLETED_PLATFORM_AUDIT`.

### Changed
- `POST /leads` and discovery import of a business with a `DRAFT` or `OPEN` lot withdraw the lot in the same transaction (reason `claimed_by_studio`); the response does not mention it. A `RESERVED` lot is left as it is. An opt-out withdraws every live lot (reason `opted_out`).
- `Audit.leadId` is optional: a platform audit has none. A later Add lead of the business reuses its `COMPLETED` platform audit (the lead is created `AUDITED`).

## [2.4.0] — 2026-11-28

### Added
- **The lead's contact right (REV-228).** `GET /leads` items and `GET /leads/{id}` carry `contactRight` (`{ expiresAt, active, endedAt?, endReason? }` or `null`): the studio's newest right on the lead's business, never another studio's.

## [2.3.0] — 2026-11-27

### Changed
- **An opt-out applies to every studio (REV-227).** `POST /track/unsubscribe/{token}` answers as before, but now opts the business out for all studios, stores only a SHA-256 hash of the recipient address, ends the business's contact right, moves every studio's lead for the business to `UNSUBSCRIBED` and closes their unsent campaigns.
- `POST /outreach/{id}/approve` answers `409 BUSINESS_OPTED_OUT` when the business opted out or the lead's contact address is suppressed under any business.
- `Lead.outreachError.code` gains `CONTACT_OPTED_OUT`.

## [2.2.0] — 2026-11-27

### Added
- **Outreach needs an active contact right (REV-226).** `POST /outreach/{id}/approve` answers `409 CONTACT_RIGHT_REQUIRED` (`details.expiredAt`) when the studio holds no active right for the lead's business; nothing is written or queued. Test sends need no right.
- `Lead.outreachError` (`{ code: CONTACT_RIGHT_EXPIRED, message, at }`): set when the email worker stops a send because the right ended; cleared by the next approval.

## [2.1.0] — 2026-11-27

### Added
- **Contact rights on Add lead (REV-225).** `POST /leads` and discovery import claim the studio's exclusive right to contact the business (14 days, then a 30-day cooldown for every studio). A 201 carries `data.contactRight.expiresAt`. Codes `CONTACT_RIGHT_HELD` (`details.expiresAt`), `BUSINESS_IN_COOLDOWN` (`details.availableAt`), `BUSINESS_OPTED_OUT`; none names the other studio.
- Discovery candidates carry `unavailable: { reason, until? }`; import outcomes `right_held`, `cooldown`, `opted_out` with `until`.

## [2.0.0] — 2026-11-25

### Added
- **Studio sender (REV-221).** `PUT /organization/sender` (owners) sets the name and address outreach goes out under; `GET /outreach/sender` (every role) reads it. Code `SENDER_NOT_CONFIGURED`.
- **Simulated outbox (REV-221).** `GET /outreach/{id}/outbox` returns the email recorded for a lead (`deliveryMode: SIMULATED`); nothing is delivered outside the platform. Code `OUTBOX_NOT_FOUND`.

### Changed
- **Breaking (REV-221):** `POST /outreach/{id}/test` answers `{ to, from, subject, simulated: true }` instead of `{ to, messageId, provider, sentAt }`, and `409 SENDER_NOT_CONFIGURED` when the studio has no sender.
- `POST /outreach/{id}/approve` answers `409 SENDER_NOT_CONFIGURED` when the studio has no sender; nothing is written or queued (REV-221).

### Removed
- **Breaking (REV-221):** code `EMAIL_PROVIDER_NOT_CONFIGURED` (`503`); the platform-wide email provider is gone.

## [1.0.0] — 2026-11-22

First versioned specification: `reference/openapi.yaml` (OpenAPI 3.0.3), request schemas generated from `@revamp/validation`, guides and examples.

### Added
- **Studios (REV-209, REV-210).** Every lead, MVP, campaign and event belongs to the caller's studio; another studio's record answers `404` like a missing one.
- **One lead per site and studio (REV-208).** `POST /leads` and discovery import answer `409 LEAD_ALREADY_EXISTS` with `details.leadId`. A site already audited for another studio reuses its audit: the lead starts `AUDITED`.
- **Roles and invitations (REV-207).** `/organization/members`, `/organization/invitations`, `/invitations/{token}`, `/invitations/{token}/join`, `/invitations/{token}/accept`; `invitationToken` in `POST /auth/register`. Codes `FORBIDDEN`, `ALREADY_MEMBER`, `LAST_OWNER`, `MEMBER_NOT_FOUND`, `INVITATION_NOT_FOUND`, `INVITATION_EXPIRED`, `INVITATION_EMAIL_MISMATCH`.
- **Sign-in (REV-206).** `POST /auth/register`, `POST /auth/login`, `GET /auth/me`; every non-public route needs `Authorization: Bearer`. Codes `UNAUTHENTICATED`, `INVALID_CREDENTIALS`, `EMAIL_TAKEN`.

### Changed
- **Breaking (REV-206):** routes other than the public ones answer `401` without a token.
- `POST /outreach/{id}/approve` writes the lead and the campaign in one transaction and answers `503 EMAIL_QUEUE_UNAVAILABLE` when the send cannot be queued (REV-203).
- `POST /leads` writes the lead and its audit in one transaction and answers `503 AUDIT_QUEUE_UNAVAILABLE` when the audit cannot be queued (REV-202).

## 2026-10-10

### Added
- `POST /mvp/{id}/edit` (rewritten for the model-designed page), `PATCH /mvp/{id}/tokens`, `POST /mvp/{id}/versions/{n}/restore` (REV-139). Codes `MVP_PREVIOUS_GENERATOR`, `MVP_VERSION_NOT_FOUND`, `MVP_VERSION_UNUSABLE`.

### Removed
- `PATCH /mvp/{id}/layout` and `DELETE /mvp/{id}/design`, with codes `MVP_MODEL_DESIGNED`, `MVP_LAYOUT_CHANGE_NOT_ALLOWED`, `MVP_PALETTE_CHANGE_NOT_ALLOWED`, `MVP_REBUILD_UNAVAILABLE`, `MVP_MODERNIZE_UNAVAILABLE` (REV-139, REV-141). Replacement: `PATCH /mvp/{id}/tokens` for colors and fonts, `POST /mvp/{id}/edit` for structure.

## 2026-09-27 — 2026-10-04

### Added
- SEO and standards checks on audits and MVPs (`standardsChecks`, `MvpProject.standards`) (REV-118); MVP web vitals measured on publish (`MvpProject.performance`) (REV-119).
- `POST /mvp/{id}/edit`: free-text MVP changes (REV-85).

### Changed
- **One error format (REV-63):** every error is `{ success: false, error: { code, message, details? } }` with a code from `API_ERROR_CODES`.
- **One lead state machine (REV-62):** status writes follow `LEAD_TRANSITIONS`; `POST /audits/trigger` answers `409 LEAD_NOT_AUDITABLE` outside `QUEUED`/`AUDIT_FAILED`.

## 2026-09-17 — 2026-09-26

### Added
- Discovery: `POST /discovery`, `GET /discovery/{jobId}`, `GET /discovery/reverse-geocode`, `POST /discovery/{jobId}/import` (REV-26 … REV-29, REV-35).
- `GET /mvp/providers` and `provider` / `model` on `POST /mvp/generate` (REV-32); `forceRegenerate` (REV-31); completeness report (REV-36, REV-37).
- Tracking: `/track/open`, `/track/click`, `/track/mvp-event`, `/track/unsubscribe`, `/track/revamp-tracker.js` (REV-18, REV-73).
- Leads, audits, MVP generation and the outreach approval gate (REV-6, REV-12, REV-16).

## Planned

- `PUT /outreach/{id}/draft`: save a draft without sending.
- `GET /analytics/overview`: funnel metrics, open rate, CTR.
