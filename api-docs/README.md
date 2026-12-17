# Revamp API documentation

Developer documentation of the Revamp REST API (`/api/v1`, `apps/api` in [Revamp-dev](https://github.com/yurykurouski/revamp-dev)): what it does, how to call it, and the exact contract of every endpoint.

| Start here | |
| --- | --- |
| New to the API | [Getting started](guides/getting-started.md): run the stack, get a token, first call (10 min) |
| Building a client | [Tutorial: from a website to an approved email](guides/tutorial-lead-to-outreach.md) |
| Looking up an endpoint | [API reference](reference/index.html) (open in a browser) or [`reference/openapi.yaml`](reference/openapi.yaml) |
| Handling a failure | [Errors](guides/errors.md): every code, its cause and recovery |

## Contents

```
api-docs/
├── README.md                     # this page: contents and documentation strategy
├── CHANGELOG.md                  # changes to the API surface, per ticket
├── reference/
│   ├── openapi.yaml              # the specification, OpenAPI 3.0.3, generated from Revamp-dev's code (REV-178)
│   ├── openapi.bundled.yaml      # the same in one file, for tools that do not follow $ref (generated)
│   ├── index.html                # static Redoc site built from the bundle (generated)
│   └── redocly.yaml              # lint rules
├── guides/
│   ├── getting-started.md        # setup, token, first call, envelope
│   ├── authentication.md         # JWT, public routes, roles, studio isolation, invitations, security notes
│   ├── concepts.md               # architecture, request lifecycle, lead lifecycle, async jobs, pagination,
│   │                             # idempotency, rate limits, versioning, data conventions
│   ├── errors.md                 # error structure, taxonomy of the error codes, recovery
│   └── tutorial-lead-to-outreach.md
└── examples/
    ├── walkthrough.sh            # the tutorial as a runnable curl + jq script (stops before approval)
    └── revamp.http               # requests for VS Code REST Client / JetBrains HTTP Client
```

The API at a glance: 73 operations on 67 paths in 16 groups (Health, Documentation, Auth, Organization, Invitations, Leads, Audits, MVP, Outreach, Discovery, Tracking, Owner check, Lots, Purchases, Interests, Admin), 23 of them public, and 83 schemas. Every route registered in `apps/api/src/routes` is in the reference, except `GET /metrics` (outside `/api/v1`, scraped by Prometheus, not part of the public API); a test in Revamp-dev's CI fails on a route without an operation or an operation without a route. The running API serves the same document at `GET /api/v1/openapi.json`.

## Viewing the reference

* **Static site:** open `reference/index.html` in a browser. No server needed.
* **Live preview while editing:** `npx @redocly/cli@1 preview-docs reference/openapi.yaml`.
* **Swagger UI / Editor:** paste `reference/openapi.bundled.yaml` into https://editor.swagger.io to try requests against `http://localhost:4000/api/v1` (Authorize → bearer token).

## Documentation strategy

### Sources of truth

| What | Source | How the docs stay in step |
| --- | --- | --- |
| The whole specification (REV-178) | `apps/api/src/openapi/` in Revamp-dev: one registry entry per operation (path, security, parameters, request and response schemas, error codes, descriptions, examples) | `npm run docs:openapi` in Revamp-dev builds the document and writes `reference/openapi.yaml`; never edited by hand. The API serves the same document at `GET /api/v1/openapi.json` |
| Request bodies and queries | Zod schemas in `@revamp/validation`, which the API runs on every request | Converted by zod 4 (`z.toJSONSchema`, target `openapi-3.0`, input side) into `components/schemas` (request schemas keep the Zod name without `Schema`) |
| Response shapes | Zod wire schemas in `@revamp/validation` (`src/responses/`), each linked at compile time to its `@revamp/shared-types` interface (`ILead` ↔ `LeadWireSchema`), so a changed interface fails the build until the schema follows | Converted the same way into `components/schemas` (`Lead`, `Audit`, `MvpProject`, …) |
| Error codes | `API_ERROR_CODES` in `@revamp/shared-types` | The `ApiErrorCode` enum is built from it; a CI test fails on a documented code that is not in it; `guides/errors.md` lists the same codes |
| Routes and guards | `apps/api/src/routes/*.ts`, `routes/index.ts` | CI tests in Revamp-dev: every route has one operation and back, operations with `security: []` are exactly the public routes of `route-auth.spec.ts`, every guarded operation documents a 401 |
| Examples | The registry entries | A CI test parses every example with its own Zod schema |
| Prose architecture | `blueprint.md` §5 (Russian, the system design document) | This set is the developer-facing English reference; `blueprint.md` §5 links here |

### Standards and tools

* **OpenAPI 3.0.3** (not 3.1), because zod 4's `openapi-3.0` target and Redoc fully support it. Revamp-dev's CI validates the generated document against the official OpenAPI 3.0 JSON schema (`@seriousme/openapi-schema-validator`) and checks that no `nullable` schema lacks a `type`.
* **Redocly CLI** lints the generated document with the `recommended` ruleset (`reference/redocly.yaml`; four rules switched off, each with its reason in the file), bundles and builds the static site. The recommended rules also validate every example against its schema.
* **Contract test (REV-215).** `apps/api/src/openapi/__tests__/contract.spec.ts` in Revamp-dev runs the real app on an in-memory database with the demo data, calls all 73 operations and checks every response against this document with ajv: the status must be documented, the body must match its schema, and a field the document does not name fails the run. A new operation without a contract call fails CI.
* **Mermaid** for diagrams, so they live as text next to the prose and render on GitHub.
* **Keep a Changelog** + **SemVer** for `CHANGELOG.md` and `info.version`.

### Conventions

* **Paths:** lower-case nouns, plural for collections (`/leads`, `/audits`), actions as a sub-resource verb only where the action is not CRUD (`/outreach/{id}/approve`, `/mvp/{id}/versions/{n}/restore`).
* **Fields:** `camelCase`; ids are `_id` on stored documents and `<entity>Id` in references; dates are ISO 8601 UTC.
* **Operation ids:** `verbNoun` (`createLead`, `approveOutreach`); one tag per module.
* **Schema names:** the entity without the `I` prefix of its interface (`MvpProject`); request schemas keep the Zod name without `Schema` (`CreateLead`).
* **Files:** kebab-case Markdown, one topic per guide; each guide starts with what the reader will get and ends with where to go next.
* **Examples:** realistic values from one story (Smile Dental Clinic, Pixel Studio), reserved `.example` / `.test` domains, never a real person's data or a real secret.
* **Language:** English, short sentences, the same term for the same thing (lead, studio, prototype/MVP, approval).

### Versioning

The API version is in the path (`/api/v1`); the specification version in `info.version`. Additive changes raise the minor version; a breaking change would ship as `/api/v2` and a major version. See [concepts.md › Versioning](guides/concepts.md#versioning).

### Maintenance

When a ticket changes the API:

1. Update the route, its Zod request schema and, for a new response shape, its wire schema in `@revamp/validation` (`src/responses/`, linked to the `shared-types` interface) in Revamp-dev.
2. Add or change the operation in `apps/api/src/openapi/operations/` (path, security, parameters, responses with examples, error codes). Revamp-dev's CI fails until every route has its operation.
3. Write the document into this repository: in Revamp-dev run `npm run build:packages`, then `npm run docs:openapi` (it writes `../Revamp-docs/api-docs/reference/openapi.yaml`; pass a directory to write elsewhere, for example from a worktree).
4. Lint, bundle, build:
   ```bash
   cd reference && npx @redocly/cli@1 lint openapi.yaml && npx @redocly/cli@1 bundle openapi.yaml -o openapi.bundled.yaml && npx @redocly/cli@1 build-docs openapi.bundled.yaml -o index.html
   ```
5. Update the guide the change affects, and add a line to `CHANGELOG.md` with the ticket; raise `OPENAPI_VERSION` in `apps/api/src/openapi/info.ts` to match.

## Known gaps

| Gap | Impact | Plan |
| --- | --- | --- |
| Deep nested audit objects (`standardsChecks`, `designCritique`, `extractedContent`, …) are summarised as open objects | Their inner fields are not in the reference | Their full shape is in `database-expertise.md` §4.2; giving their wire schemas full fields would close it |
| No hosted docs site or shared sandbox | Readers open `index.html` locally and run the API themselves | Publish `reference/` on GitHub Pages with the production deployment (REV-211) |
