# Errors

## Structure

Every error, from every route, has one shape (REV-63):

```json
{
  "success": false,
  "error": {
    "code": "LEAD_NOT_AUDITABLE",
    "message": "An audit cannot be started while the lead is NEEDS_APPROVAL",
    "details": { "status": "NEEDS_APPROVAL" }
  }
}
```

| Field | Contract |
| --- | --- |
| `code` | Stable, machine-readable, one of `API_ERROR_CODES` (`@revamp/shared-types`). **Branch on this.** |
| `message` | English text for a person. May change at any time; never parse it. |
| `details` | Optional, machine-readable context; its shape per code is listed below. |

Only `errorHandler` (`apps/api/src/middlewares/errorHandler.ts`) writes error JSON. Routes throw `AppError(status, code, message, details?)`; Zod, Mongoose and body-parser errors are mapped to codes. A new code must be added to `API_ERROR_CODES`, to the `ApiErrorCode` enum in the reference, and to this page.

Two routes answer differently on purpose: `GET /health` returns its status report with `503`, and `/track/unsubscribe/{token}` returns HTML pages, because people open them in a browser.

## How a client should react

| HTTP | Meaning | Recovery |
| --- | --- | --- |
| `400` | The request is wrong | Fix the input; `details.issues` (Zod) says which field |
| `401` | No valid session | Sign in again; the dashboard signs out and goes to `/login` |
| `403` | The role does not allow it | Refresh the session context (`GET /auth/me`): the role may have changed |
| `404` | Not found **or another studio's** | Treat as gone; do not retry |
| `409` | The resource is in the wrong state | Reload it; `details.status` says its current state |
| `410` | The invitation is no longer usable | Ask the owner for a new one |
| `413` | Body over 10 MB | Send less |
| `500` | Unexpected | Retry later; the server logged it (`[Unhandled Error]`) |
| `502` | A provider failed (LLM, email, geocoding) | Retry; nothing was changed |
| `503` | A queue or provider is unavailable | The record was left in a known state; retry the action |
| `504` | A worker did not finish in time | Reload the resource before retrying: the work may still complete |

## Every code

### General (written by the error handler)

| Code | HTTP | When | `details` |
| --- | --- | --- | --- |
| `VALIDATION_ERROR` | 400 | Body, query or params fail the Zod schema; `message` is the first issue as `path: message` | `{ issues: ZodIssue[] }` |
| `INVALID_ID` | 400 | An id is not a 24-character hexadecimal ObjectId | — |
| `INVALID_JSON` | 400 | The body is not valid JSON | — |
| `PAYLOAD_TOO_LARGE` | 413 | The body exceeds 10 MB | — |
| `DUPLICATE` | 409 | A unique index rejected the write (MongoDB code 11000) | — |
| `NOT_FOUND` | 404 | No such route | — |
| `INTERNAL` | 500 | Anything unexpected; in production the message is `Internal server error` | — |

### Accounts, roles and invitations

| Code | HTTP | When |
| --- | --- | --- |
| `UNAUTHENTICATED` | 401 | No token, a wrong or expired token, or the membership/studio in it no longer exists |
| `INVALID_CREDENTIALS` | 401 | Login or join: wrong password or unknown email (indistinguishable on purpose) |
| `REGISTRATION_CLOSED` | 403 | Register: sign-up is by invitation only and the body has no invitation token |
| `AUTH_UNAVAILABLE` | 503 | Register: the rate limit store is unavailable; try again later |
| `EMAIL_TAKEN` | 409 | Register: an account with this email exists (any letter case) |
| `FORBIDDEN` | 403 | A viewer changing data, or a non-owner on `/organization/*` |
| `ALREADY_MEMBER` | 409 | Inviting or accepting for someone who is already a member |
| `LAST_OWNER` | 409 | Demoting or removing the studio's last owner |
| `MEMBER_NOT_FOUND` | 404 | No such member in the studio |
| `INVITATION_NOT_FOUND` | 404 | Unknown invitation token or id |
| `INVITATION_EXPIRED` | 410 | Expired (7 days), used or revoked |
| `INVITATION_EMAIL_MISMATCH` | 403 | The invitation is for another address |

### Leads and audits

| Code | HTTP | When | `details` |
| --- | --- | --- | --- |
| `INVALID_URL` | 400 | `originalUrl` cannot be parsed | — |
| `LEAD_ALREADY_EXISTS` | 409 | The studio already has a lead for this site | `{ leadId }`: open that lead instead |
| `CONTACT_RIGHT_HELD` | 409 | Add lead or import: another studio holds the right to contact this business (REV-225) | `{ expiresAt }`; the other studio is never named |
| `BUSINESS_IN_COOLDOWN` | 409 | Add lead or import: a right for this business ended recently; every studio waits | `{ availableAt }` |
| `BUSINESS_OPTED_OUT` | 409 | Add lead, import or approve: the business, or its contact address under any business, asked not to be contacted (REV-225, REV-227) | — |
| `LEAD_NOT_FOUND` | 404 | No such lead in the studio | — |
| `LEAD_NOT_AUDITABLE` | 409 | Audit requested for a lead not in `QUEUED`/`AUDIT_FAILED`, or it changed meanwhile | `{ status }` |
| `AUDIT_NOT_FOUND` | 404 | No audit the studio may read | — |
| `AUDIT_QUEUE_UNAVAILABLE` | 503 | The lead was saved but the audit job was not queued within 5 s; the lead is now `AUDIT_FAILED` | `{ leadId }`: retry with `POST /audits/trigger` |
| `QUEUE_UNAVAILABLE` | 503 | The queue (Redis) is down or did not answer within 5 s: MVP generation and page changes, test email, business search. `message` says when a page change may still be published; a generation returns the lead to its earlier status | Generation: `{ leadId }`. Try again in a moment |

### MVP

| Code | HTTP | When | `details` |
| --- | --- | --- | --- |
| `LLM_PROVIDER_NOT_ALLOWED` | 400 | A dev-only provider requested in production | — |
| `NO_COMPLETED_AUDIT` | 404 | Generation requested, but the lead has no completed audit | — |
| `MVP_GENERATION_NOT_ALLOWED` | 409 | Generation running, outreach scheduled or sent, or the lead changed meanwhile | `{ status }` |
| `MVP_ALREADY_GENERATED` | 409 | An MVP exists and `forceRegenerate` was not set | `{ status }` |
| `MVP_NOT_FOUND` | 404 | No such MVP in the studio | — |
| `MVP_EDIT_NOT_ALLOWED` | 409 | Change, colors or restore while the lead is not `NEEDS_APPROVAL` | `{ status }` |
| `MVP_PREVIOUS_GENERATOR` | 409 | The MVP was made by the previous generator; only a regeneration applies | — |
| `MVP_VERSION_NOT_FOUND` | 404 | Restore of a version that is not stored | — |
| `MVP_VERSION_UNUSABLE` | 409 | The version no longer passes the page checks against the current audit; nothing published | `{ problems: [{ code, message }] }` |
| `MVP_EDIT_FAILED` | 502 | The worker or the model gave no usable page; nothing published | `{ reason: not_configured \| call_failed \| invalid_page, problems? }` |
| `MVP_EDIT_TIMEOUT` | 504 | No result within 420 s (change) or 120 s (colors, restore); the message says whether it may still publish | — |
| `PREVIEW_NOT_FOUND` | 404 | No published page for this slug | — |

`problems[].code` is one of `MVP_PAGE_CHECKS`: `page:parse`, `page:script`, `page:external`, `page:image`, `page:css`, `page:theme`, `page:placeholder`, `page:contact`, `page:h1`, `page:lang`.

### Outreach

| Code | HTTP | When | `details` |
| --- | --- | --- | --- |
| `LEAD_NOT_AWAITING_APPROVAL` | 409 | Approve while the lead is not `NEEDS_APPROVAL` (including a concurrent second approval) | — |
| `LEAD_NOT_REJECTABLE` | 409 | Reject after approval, or of a closed lead | — |
| `NO_CONTACT_EMAIL` | 409 | Approve a lead with no email; add one first (none is invented) | — |
| `EMAIL_QUEUE_UNAVAILABLE` | 503 | Approval written, but the send was not queued within 5 s; lead and campaign are back in `NEEDS_APPROVAL`, nothing will be sent | `{ leadId }` |
| `CONTACT_RIGHT_REQUIRED` | 409 | Approve while the studio holds no active right to contact the lead's business (expired or ended, REV-226) | `{ expiredAt }` when the studio had a right |
| `SENDER_NOT_CONFIGURED` | 409 | Approve or test send while the studio has no sender; the owner sets it with `PUT /organization/sender` | — |
| `MARKETING_CONSENT_REQUIRED` | 409 | Approve a lead in Poland without the business owner's prior consent (REV-298); a confirmation by the operator does not replace it | `{ country }` |
| `LEGAL_PERSON_CONFIRMATION_REQUIRED` | 409 | Approve a lead in Lithuania without `recipientIsLegalPerson: true`: the operator confirms that the business is a company, not a sole trader (REV-298) | `{ country }` |
| `OUTBOX_NOT_FOUND` | 404 | `GET /outreach/{id}/outbox` for a lead with no recorded email | — |
| `EMAIL_TEST_TIMEOUT` | 504 | The workers did not answer the test send within 30 s | — |
| `EMAIL_SEND_FAILED` | 502 | The workers could not render the simulated test message | — |

### Discovery

| Code | HTTP | When |
| --- | --- | --- |
| `DISCOVERY_JOB_NOT_FOUND` | 404 | Unknown job, or another studio's |
| `DISCOVERY_JOB_NOT_COMPLETED` | 409 | Import before the search finished; poll the job first |
| `GEOCODING_UNAVAILABLE` | 502 | Nominatim failed |
| `PLACE_NOT_FOUND` | 404 | No city at these coordinates |

### Lot listings (REV-233)

| Code | HTTP | When |
| --- | --- | --- |
| `RATE_LIMITED` | 429 | A limiter refused the request: `GET /lots` (per studio), `POST /auth/register` and `POST /auth/login` (REV-211) and every public owner-check call (REV-254, per client address; a confirmation also per request and per address). Wait `details.retryAfterSeconds` (also `Retry-After`) |
| `LISTINGS_UNAVAILABLE` | 503 | `GET /lots`: the limit store did not answer; retry shortly. The request is refused, not let through |

### Buying a lot (REV-234)

| Code | HTTP | When |
| --- | --- | --- |
| `LOT_NOT_AVAILABLE` | 409 | `POST /lots/{id}/reserve`: the lot is missing, not released, reserved, sold or withdrawn, or its business cannot be bought; one answer for every reason |
| `RIGHTS_LIMIT_REACHED` | 409 | `POST /lots/{id}/reserve`: the studio already holds 10 purchased rights and pending reservations |
| `RESERVATION_NOT_FOUND` | 404 | No such reservation in the studio (another studio's answers the same) |
| `RESERVATION_NOT_PENDING` | 409 | `POST /reservations/{id}/cancel`: the reservation already ended or was paid |
| `PAYMENT_PROVIDER_ERROR` | 502 | Stripe could not start the payment or return its secret; a failed start cancels the reservation, so retry |
| `PAYMENTS_NOT_CONFIGURED` | 503 | The server has no Stripe keys (also for the webhook); there is no stand-in payment |
| `INVALID_WEBHOOK_SIGNATURE` | 400 | `POST /payments/webhook`: the `Stripe-Signature` is missing or does not match the raw body |

### Scans and release slots (REV-237)

| Code | HTTP | When |
| --- | --- | --- |
| `SCAN_ALREADY_ACTIVE` | 409 | `POST /admin/scans`: this niche and city already has a queued or running scan |
| `SCAN_TOO_RECENT` | 409 | A scan of the area was made within the repeat window. Only the automatic demand trigger meets it (and skips quietly); an admin request has no repeat window |
| `RELEASE_TIME_NOT_ALLOWED` | 400 | `POST /admin/lots/{id}/open`: `releaseAt` is not a release slot, or is in the past; see `GET /lots/releases` |

### Studio interests (REV-236)

| Code | HTTP | When |
| --- | --- | --- |
| `INTEREST_NOT_FOUND` | 404 | `DELETE /interests/{id}`: no such interest in the studio (another studio's answers the same) |
| `INTEREST_ALREADY_EXISTS` | 409 | `POST /interests`: the studio already has this niche and city; `details.interestId` is its own interest |
| `INTEREST_LIMIT_REACHED` | 409 | `POST /interests`: the studio already keeps 50 interests |

### Platform administration (REV-232)

Every `/admin/*` route answers `403 FORBIDDEN` to a user who is not a platform administrator.

| Code | HTTP | When |
| --- | --- | --- |
| `PLATFORM_AUDIT_NOT_FOUND` | 404 | No platform audit with this id (a lead's audit answers the same) |
| `NO_COMPLETED_PLATFORM_AUDIT` | 409 | `POST /admin/lots`: the business has no completed audit; request a platform audit first |
| `LOT_NOT_PRICEABLE` | 409 | `POST /admin/lots`: the audit measured no price signal |
| `LOT_NOT_ELIGIBLE` | 409 | `POST /admin/lots` or `/open`: the business opted out, is held by a studio or in cooldown, or has no city |
| `LOT_ALREADY_LIVE` | 409 | `POST /admin/lots`: the business already has a `DRAFT`, `OPEN` or `RESERVED` lot |
| `LOT_NOT_FOUND` | 404 | No lot with this id |
| `LOT_TRANSITION_NOT_ALLOWED` | 409 | The lot's status does not allow the change (`open` needs `DRAFT`; `SOLD` and `WITHDRAWN` are final) |
| `PRIVACY_ERASE_BLOCKED` | 409 | `POST /admin/privacy/erase`: some accounts cannot be erased yet; nothing was changed. `details.blockers` lists each `userId` with its `reason`: `sole_owner_with_members`, `live_reservations` or `self` (REV-295) |

### Public owner check (REV-254 to REV-259)

The nine `/public/*` routes need no token; the captcha, the view token, the single-use confirmation token and the withdrawal token of the emailed link are the credentials. A malformed token is a plain `VALIDATION_ERROR`. An unknown (or expired) view token answers `404 OWNER_REQUEST_NOT_FOUND`, so a view token cannot be probed; an unknown confirmation or withdrawal token answers `400` (`OWNER_CONFIRMATION_INVALID`, `OWNER_WITHDRAWAL_INVALID`) instead. Only body and parameter validation runs before the limiters, so a request that fails it uses no budget; the refusals that come later do count (a failed captcha, a service-level `VALIDATION_ERROR`, `OWNER_ADDRESS_NOT_ALLOWED`, and the two invalid-link codes), see [concepts.md](concepts.md#rate-limits).

| Code | HTTP | When | `details` |
| --- | --- | --- | --- |
| `CAPTCHA_FAILED` | 400 | `POST /public/checks`: Turnstile refused the token. Get a new token from the widget and send again | — |
| `CAPTCHA_NOT_CONFIGURED` | 503 | `POST /public/checks`: the secret (`TURNSTILE_SECRET_KEY`) is missing; `GET /public/captcha`: the site key **or** the secret is missing. The captcha is never skipped. Not retryable until the server is configured | — |
| `CAPTCHA_UNAVAILABLE` | 503 | `POST /public/checks`: Turnstile could not be reached; try again shortly | — |
| `CHECKS_UNAVAILABLE` | 503 | Any `/public/*` call: the limit store (Redis) did not answer in 500 ms. The request is refused, not let through; retry shortly | — |
| `RATE_LIMIT_UNAVAILABLE` | 503 | The store behind the API-wide and `/track` limits (REV-195) is down and a limiter that fails closed refused the request. Those limits fail open today, so it is not returned | — |
| `OWNER_REQUEST_NOT_FOUND` | 404 | The view token is unknown or the request expired (the same answer for both) | — |
| `OWNER_ADDRESS_NOT_ALLOWED` | 400 | `POST /public/checks/{viewToken}/confirmations`: the address is neither the one found on the site nor an address at the business domain or a subdomain of it. A free-mail domain never counts as the business domain. Send an address the page offers | — |
| `OWNER_REQUEST_WRONG_STATE` | 409 | The same call: a confirmation is taken only from `AUDITED` and `CONFIRMATION_SENT`. Reload the request | `{ status }` |
| `OWNER_CONFIRMATION_INVALID` | 400 | `POST /public/confirm`: the link is unknown, expired, already used or in the wrong state (one answer for all). Ask for a new confirmation email | — |
| `OWNER_PREVIEW_NOT_RETRYABLE` | 409 | `POST /public/checks/{viewToken}/preview/retry`: only a `FAILED` preview is retried, and never one that failed on demo data; a second call while it is `QUEUED` is also refused | `{ status }`; none when the request is `WITHDRAWN` |
| `OWNER_PREVIEW_RETRY_LIMIT` | 409 | The same call: 3 generations were already used. Do not retry | `{ attempts }` |
| `OWNER_PREVIEW_QUEUE_UNAVAILABLE` | 503 | The same call: the prototype was not queued and the attempt is not counted; retry in a moment | — |

### Owner consent and withdrawal (REV-257, REV-258)

| Code | HTTP | When | `details` |
| --- | --- | --- | --- |
| `OWNER_CONSENT_NOT_ALLOWED` | 409 | `POST /public/checks/{viewToken}/consent`: consent is allowed only from `CONFIRMED` (a repeat on `CONSENTED` is the same `200`). Reload the request | `{ status }` |
| `OWNER_CONSENT_TEXT_OUTDATED` | 409 | The same call: `textVersion` is not the current text. Read the current `consentOffer` and ask again | `{ textVersion }` (the current one) |
| `OWNER_CONSENT_UNAVAILABLE` | 409 | The same call: the check cannot be offered to a studio. The answer never says why | — |
| `OWNER_WITHDRAWAL_INVALID` | 400 | `POST /public/withdrawals/lookup` and `POST /public/withdrawals`: the token is unknown or replaced (one answer for both). The view token is not a withdrawal token. Use the link in the confirmation email | — |
| `OWNER_WITHDRAWAL_NOT_ALLOWED` | 409 | `POST /public/withdrawals`: the request has no consent to withdraw (a repeat on a withdrawn consent is the same `200`) | `{ status }` |

## Validation errors in detail

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "originalUrl: Invalid url",
    "details": {
      "issues": [
        { "validation": "url", "code": "invalid_string", "message": "Invalid url", "path": ["originalUrl"] }
      ]
    }
  }
}
```

`issues` is Zod's list: `path` names the field (array indices included), `code` the kind of failure (`invalid_type`, `too_small`, `too_big`, `invalid_string`, `invalid_enum_value`, `unrecognized_keys`, `custom`, …). A form can map each issue to its field by `path[0]`.
