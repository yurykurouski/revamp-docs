# Concepts

How the API fits into the system, and the rules that hold across all endpoints. The diagrams are Mermaid; GitHub and most Markdown viewers render them.

## System context

```mermaid
flowchart LR
  Operator([Studio operator]) -->|HTTPS, Bearer JWT| Dashboard[Dashboard<br/>React 18 + MUI]
  Dashboard -->|REST /api/v1| API[API Gateway<br/>Express + Zod]
  API -->|Mongoose, tenant scope| Mongo[(MongoDB 7<br/>replica set)]
  API -->|BullMQ jobs| Redis[(Redis 7)]
  Redis --> Workers[Workers<br/>audit · ai-gen · deploy · mvp-page · email · discovery]
  Workers --> Mongo
  Workers -->|Playwright| Site[(Business website)]
  Workers -->|LLM calls, Zod-validated| LLM[Anthropic / OpenAI / Gemini]
  Workers -->|static HTML| S3[(MinIO / S3<br/>revamp-demos)]
  Workers -->|after approval only| Mail[Studio mailbox<br/>Gmail or SMTP]
  Owner([Business owner]) -->|opens email, prototype| Track[API /track/*]
  Track --> Mongo
  S3 -->|iframe sandbox| Dashboard
```

Outreach goes out under the studio's own sender (name and address, set by the owner with `PUT /organization/sender`); the platform never writes under its own name. Delivery is simulated ([REV-221](https://linear.app/revamp-proect/issue/REV-221)): the email worker runs every check of a real send, then records the final message in the campaign's outbox (`GET /outreach/{id}/outbox`, `deliveryMode: SIMULATED`). Nothing leaves the platform. Connecting a real studio mailbox (Gmail OAuth or SMTP) is future work.

| Module (tag) | Resources | Owns |
| --- | --- | --- |
| Auth, Organization, Invitations | users, studios, memberships, invitations | Who the caller is and what they may do |
| Leads | `leads`, `businesses` | The business a studio pursues and its pipeline status |
| Audits | `audits` | Deterministic measurements of the site (shared per business) |
| MVP | `mvpprojects`, demos bucket | The prototype page, its versions and the operator's changes |
| Outreach | `emailcampaigns` | The approval gate and the email |
| Discovery | BullMQ job results | Candidate businesses from maps providers |
| Tracking | `analyticsevents` | Opens, clicks, prototype engagement, unsubscribes |

## Request lifecycle

Every request passes the same chain (`apps/api/src/app.ts`, `routes/index.ts`):

```mermaid
sequenceDiagram
  participant C as Client
  participant H as helmet + CORS + express.json (10 MB)
  participant A as requireAuth
  participant W as requireWriter / requireOwner
  participant V as validateBody / validateQuery (Zod)
  participant R as Route / service
  participant E as errorHandler
  C->>H: HTTP request
  H->>A: parsed body
  A->>A: verify JWT, load membership role, set req.tenant
  A->>W: req.auth
  W->>V: role allows the method
  V->>R: req.body replaced by the parsed value
  R-->>C: 2xx { success: true, data }
  Note over A,R: any step may throw AppError / ZodError
  A-->>E: error
  E-->>C: 4xx/5xx { success: false, error: { code, message, details? } }
```

Unknown fields in a body are dropped by Zod, except in the `.strict()` schemas (those marked `additionalProperties: false` in the reference), which answer `400 VALIDATION_ERROR`.

## Lead lifecycle

A lead's `status` moves only along `LEAD_TRANSITIONS` (`@revamp/validation`). Every write uses an atomic filter (`findOneAndUpdate({ _id, status: { $in: leadStatusesInto(to) } })`), so a stale job or a late tracking hit never moves a lead backwards.

```mermaid
stateDiagram-v2
  [*] --> QUEUED: POST /leads
  QUEUED --> AUDITING: audit worker
  AUDITING --> AUDITED
  AUDITING --> AUDIT_FAILED
  QUEUED --> AUDIT_FAILED: queue unavailable (503)
  AUDIT_FAILED --> QUEUED: POST /audits/trigger
  AUDITED --> GENERATING: queued by the audit worker, or POST /mvp/generate
  GENERATING --> NEEDS_APPROVAL: page published
  GENERATING --> AUDITED: generation failed
  NEEDS_APPROVAL --> GENERATING: regenerate
  NEEDS_APPROVAL --> SCHEDULED: POST /outreach/:id/approve (HITL)
  SCHEDULED --> NEEDS_APPROVAL: email queue unavailable (503)
  SCHEDULED --> SENT: email worker
  SENT --> OPENED: /track/open
  SENT --> CLICKED
  OPENED --> CLICKED: /track/click
  SENT --> ENGAGED
  OPENED --> ENGAGED
  CLICKED --> ENGAGED: /track/mvp-event
  QUEUED --> REJECTED: POST /outreach/:id/reject
  NEEDS_APPROVAL --> REJECTED
  ENGAGED --> UNSUBSCRIBED: /track/unsubscribe
```

Not drawn: `REJECTED` is reachable from every status before `SCHEDULED` (and from `SCHEDULED` only by the email worker's MX bounce), and `UNSUBSCRIBED` from every status.

**Human-in-the-Loop.** No worker sends an email on its own. The only way into `SCHEDULED` is `POST /outreach/{id}/approve`, called by a signed-in owner or operator with the final subject and body.

## Asynchronous work: queue, answer, poll

Audits take about 40 s, a generation minutes, so the API never waits for them:

```mermaid
sequenceDiagram
  participant D as Dashboard
  participant API
  participant Q as Redis (BullMQ)
  participant W as Workers
  participant DB as MongoDB
  D->>API: POST /leads {originalUrl, …}
  API->>DB: transaction: lead + audit (QUEUED)
  API->>Q: add audit job (5 s timeout)
  API-->>D: 201 {lead, auditId, jobId}
  W->>Q: take job
  W->>DB: lead AUDITING → AUDITED, audit COMPLETED
  W->>Q: chain the MVP generation job
  W->>DB: GENERATING → NEEDS_APPROVAL (page published)
  loop every few seconds
    D->>API: GET /leads/{id}
    API-->>D: {lead.status, audit}
  end
```

| Pattern | Endpoints | Client behaviour |
| --- | --- | --- |
| **Queue and poll** (`201`/`202`) | `POST /leads`, `/audits/trigger`, `/mvp/generate`, `/discovery`, `/discovery/{jobId}/import` | Poll `GET /leads/{id}` or `GET /discovery/{jobId}` |
| **Wait for the worker** (`200` after the job) | `POST /mvp/{id}/edit` (≤ 420 s), `PATCH /mvp/{id}/tokens` and `.../restore` (≤ 120 s), `POST /outreach/{id}/test` (≤ 30 s) | Show progress; on `504` reload the resource before retrying |
| **Enqueue or revert** | `POST /leads`, `/audits/trigger`, import (→ `AUDIT_FAILED`, `503 AUDIT_QUEUE_UNAVAILABLE`); approve (→ back to `NEEDS_APPROVAL`, `503 EMAIL_QUEUE_UNAVAILABLE`) | The record is in a known state; retry the action |

There are no webhooks or server-sent events; polling is the contract.

## Pagination

Only `GET /leads` is paginated, with **offset pagination**:

| Parameter | Default | Range |
| --- | --- | --- |
| `page` | 1 | ≥ 1 |
| `limit` | 20 | 1–100 |

The response carries `pagination: { total, page, limit, totalPages }`; results are sorted with one-page brochure sites first, then newest first (`LEAD_LIST_SORT`). Filters (`status`, `niche`, `complexity`, `search`) apply before counting. Offset pagination was chosen because a studio has hundreds of leads, not millions, and the dashboard needs `total` for its counters; the cost is that a lead added between two page reads shifts the pages (the dashboard reads all pages at once with `limit=100`). Lists that are bounded by design are not paginated: `/outreach/pending` returns at most 50, discovery at most 100 candidates per search.

## Idempotency and concurrency

There is no `Idempotency-Key` header. Instead, each state-changing call is safe to repeat because of a precondition in the database:

| Call repeated | Result |
| --- | --- |
| `POST /leads` with the same site | `409 LEAD_ALREADY_EXISTS` with `details.leadId` (unique index per studio and business) |
| `POST /outreach/{id}/approve` twice, even at the same moment | One succeeds; the other answers `409 LEAD_NOT_AWAITING_APPROVAL` (transaction filtered on the status). One email at most |
| `POST /mvp/generate` twice | The second answers `409 MVP_GENERATION_NOT_ALLOWED` (the lead is `GENERATING`) |
| `POST /track/unsubscribe/{token}` | `200` every time; the first one changes the status |
| `POST /mvp/{id}/versions/{n}/restore` of the published page | `200 { applied: false, reason: "unchanged" }` |

A lead has at most one `MvpProject` and one `EmailCampaign` (unique `leadId`), written with upserts.

## Rate limits

Every API request counts against a per-client-address limit (REV-195), except the health check and Stripe's webhook; the routes below have their own, stricter limits on top of it. In production nginx also limits each address to 20 requests per second (burst 30). Outgoing email is also throttled: each approved send is delayed 15–45 s at random. A limited route counts requests in a fixed window in Redis. Every answer it lets through carries `RateLimit-Limit` and `RateLimit-Remaining`; over the limit it answers `429 RATE_LIMITED` with `Retry-After` and `details.retryAfterSeconds`. Only body and parameter validation (Zod) runs before the limiters, so a request that fails it uses no budget. Refusals that come later do count: on `POST /public/checks` a `CAPTCHA_FAILED` or a service `VALIDATION_ERROR` (URL not valid, site not found) uses the per-IP budget (the latter also the per-domain one), `OWNER_ADDRESS_NOT_ALLOWED` uses the per-IP budget, `OWNER_CONFIRMATION_INVALID` the view budget and `OWNER_WITHDRAWAL_INVALID` the withdrawal budget.

| Routes | Key | Default | Settings |
| --- | --- | --- | --- |
| Every route except `GET /health` and `POST /payments/webhook` (REV-195) | client address | 600 per 60 s | `API_RATE_LIMIT`, `API_RATE_WINDOW_SECONDS` |
| `GET /track/open/{token}`, `GET /track/click/{token}`, `POST /track/mvp-event` (REV-195) | client address; loose, because mail providers' image proxies fetch the pixel for many recipients from shared addresses | 300 per 60 s | `TRACK_IP_RATE_LIMIT`, `TRACK_RATE_WINDOW_SECONDS` |
| Every `/track` route with a token, unsubscribe included (REV-195) | the campaign token (the event's token for `mvp-event`); unsubscribe has no per-address limit, so a person behind a shared office address can always opt out | 30 per 600 s | `TRACK_TOKEN_RATE_LIMIT`, `TRACK_TOKEN_RATE_WINDOW_SECONDS` |
| `GET /lots` (REV-233) | the studio | 30 per 60 s | `LOT_LISTING_RATE_LIMIT`, `LOT_LISTING_RATE_WINDOW_SECONDS` |
| `POST /auth/register` (REV-211) | client address | 5 per 3600 s | `AUTH_REGISTER_RATE_LIMIT`, `AUTH_REGISTER_RATE_WINDOW_SECONDS` |
| `POST /auth/login` (REV-211) | client address | 20 per 300 s | `AUTH_LOGIN_RATE_LIMIT`, `AUTH_LOGIN_RATE_WINDOW_SECONDS` |
| `POST /public/checks`, the confirmation, retry and consent calls (REV-254 to REV-257) | client address, **one shared budget** | 5 per 3600 s | `PUBLIC_CHECK_RATE_LIMIT`, `PUBLIC_CHECK_RATE_WINDOW_SECONDS` |
| `POST /public/checks`, after the captcha | the site's registrable domain (REV-261: subdomains share it; public suffix list with its private section, so `clinic-a.github.io` is its own) | 3 per 86400 s | `PUBLIC_CHECK_DOMAIN_RATE_LIMIT`, `PUBLIC_CHECK_DOMAIN_RATE_WINDOW_SECONDS` |
| `GET /public/captcha`, `GET /public/checks/{viewToken}`, `POST /public/confirm` | client address | 120 per 3600 s | `PUBLIC_VIEW_RATE_LIMIT`, window `PUBLIC_CHECK_RATE_WINDOW_SECONDS` |
| `POST /public/withdrawals/lookup`, `POST /public/withdrawals` (REV-258) | client address, a separate budget so a withdrawal link keeps working | 120 per 3600 s | `PUBLIC_VIEW_RATE_LIMIT`, window `PUBLIC_CHECK_RATE_WINDOW_SECONDS` |
| `POST /public/checks/{viewToken}/confirmations` | the request, and the address (a hash, never the address); only attempts that passed the state and address rules count | 3 per 86400 s each | `OWNER_CONFIRM_RATE_LIMIT`, `OWNER_CONFIRM_RATE_WINDOW_SECONDS` |

The limiters **fail closed**: when Redis is not ready or does not answer within 500 ms the request is refused with `503` (`LISTINGS_UNAVAILABLE`, `CHECKS_UNAVAILABLE` or `AUTH_UNAVAILABLE`), because the limit is the anti-abuse control. The exceptions fail open (a warning is logged): sign-in, so an outage does not lock every operator out, and the API-wide and `/track` limits (REV-195), so an outage of Redis, which also holds the queues, neither takes the whole API down nor stops an unsubscribe; their warning is logged at most once a minute per limiter. Clients should also back off on `5xx` and `504`.

## Versioning

* The major version is in the path: `/api/v1` (`API_PREFIX`). A breaking change (a removed field or endpoint, a changed meaning) would ship as `/api/v2` alongside v1.
* Within v1, changes are additive: new optional fields, new endpoints, new error codes. Clients must ignore unknown fields and treat an unknown `error.code` like its HTTP status.
* The specification version (`info.version`) follows SemVer and every change is listed in [CHANGELOG.md](../CHANGELOG.md), with the REV ticket that made it.
* Removed endpoints are listed in the changelog with their replacement (for example `PATCH /mvp/{id}/layout`, removed in REV-139).

## Data conventions

* Ids are 24-character hexadecimal MongoDB ObjectIds; a malformed id answers `400 INVALID_ID`.
* Dates are ISO 8601 strings in UTC.
* A measurement that failed is **absent**, never `0` or a placeholder, and the failure is listed (`Audit.measurementErrors`). Contact data comes only from the site's DOM, never from a model.
* Text the operator reads (`message`) is English; the dashboard translates by `code`.
