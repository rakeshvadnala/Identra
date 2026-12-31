# Identra architecture

Identra simulates identity sources and target applications, so IAM engineers can test
IGA integrations (SailPoint IdentityIQ, SailPoint Identity Security Cloud, Saviynt
Enterprise Identity Cloud, and any REST or SCIM 2.0 client) without a live enterprise
environment.

Identra is developed independently. It contains no code, data or documentation from
other projects.

## Components

| Part | Technology | Notes |
|---|---|---|
| API server | Node.js 24, Express 5, TypeScript | `server/` |
| Database | PostgreSQL 17+, Prisma 7 | schema in `server/prisma/schema.prisma` |
| Validation and API docs | Zod; OpenAPI generated from the same schemas | Phase 2 and 5 |
| Admin UI | React and Vite; plain tables and CSS bar charts, no UI or chart library | `web/`, built to `web/dist` and served by the API server |
| Tests | Vitest, Supertest, real PostgreSQL | `server/test/` |
| CI/CD | GitHub Actions | `.github/workflows/` |

One Node service serves both the API and the built UI, so the browser talks to a single
origin. That avoids CORS and cross-site cookie problems.

## Data model

```
Identity 1 ── * Account * ── 1 Application
                  │                 │
                  * AccountEntitlement * ── 1 Entitlement (type: group | role | permission ...)
                                    │
                         BirthrightRule (criteria → entitlements)

LifecycleEvent 1 ── * LifecycleStep         AuditLog (every change)
```

- **Identity**: a person. Employee ID, name, email, department, title, location,
  manager, status (`active`, `inactive`, `terminated`), hire and termination dates, and
  free-form `attributes`.
- **Application**: a source (an authoritative feed such as HR), a target, or both. It
  holds JSON schemas for its account and entitlement attributes, a provisioning mode and
  a leaver action (`disable` or `delete`).
- **Account**: an identity's presence in one application, unique by
  `(application, nativeId)`. The identity link is nullable, so orphaned accounts can be
  simulated. Deleting an identity orphans its accounts instead of deleting them.
- **Entitlement**: a group, role or permission in one application, with `privileged` and
  `sensitivity` classifications. Groups are entitlements of type `group`.
- **AccountEntitlement**: a membership or assignment. `birthright = true` marks access
  that a rule granted; a mover only removes that kind of access, never manual grants.
- **BirthrightRule**: identity attributes that must all match (for example
  `{ "department": "Finance" }`) and the entitlements to grant.
- **LifecycleEvent / LifecycleStep**: one joiner, mover, leaver or rehire run. It holds
  the identity's before and after values and one step per account or entitlement
  action, each with its result.
- **AuditLog**: who changed what, through which channel (REST, SCIM, UI, lifecycle),
  the before and after values, and whether it succeeded.

Authentication tables: `ApiClient` (id and hashed secret, scopes) and `AccessToken`
(hashed static API tokens, OAuth access tokens and admin UI sessions, told apart by `kind`).

## API surface

See [api.md](api.md) for usage.

- **REST** under `/api/v1`: identities (including bulk), accounts (enable, disable,
  provision, deprovision), applications and their schemas, groups, entitlements,
  memberships, lifecycle events and audit log. Lists support `limit`/`offset` paging,
  `sort=field,-field`, field filters such as `?status=active` and free-text `q`.
- **SCIM 2.0** under `/scim/v2/{applicationKey}`: a SCIM User is an account in that
  application and a SCIM Group is a group entitlement. It covers `Users`, `Groups`,
  `ServiceProviderConfig`, `ResourceTypes` and `Schemas`; the filter operators
  `eq co sw pr and or`; `startIndex`/`count` paging; PATCH add, remove and replace; and
  the Enterprise User extension.
- **Errors** use RFC 9457 problem details (`application/problem+json`); SCIM endpoints
  use the SCIM error format.

## Provisioning modes

Set per application:

- **internal**: Identra applies birthright rules itself during lifecycle events.
  Good for demos and self-contained tests.
- **external**: a lifecycle event changes only the source identity. The IGA platform
  aggregates it and provisions back into Identra over SCIM or REST. Use this to test
  the IGA platform itself.

## Lifecycle simulation

`POST /api/v1/lifecycle/{joiner|mover|leaver|rehire}`, with `?dryRun=true` to preview.

- **Joiner**: create the identity, then birthright accounts and entitlements.
- **Mover**: update attributes, grant newly matching birthright access, revoke
  birthright access that no longer matches.
- **Leaver**: set status `terminated`, revoke privileged entitlements, then disable or
  delete accounts according to each application's leaver action.
- **Rehire**: reactivate the identity, then re-enable or recreate its accounts.

Each event runs in one database transaction and is recorded with its steps.

## Authentication

`AUTH_METHODS` is a comma-separated list: `none`, `basic`, `token`, `oauth2`
(client credentials). Several methods can be active at once.

- `none` must be the only method, and the server refuses to start with it when
  `NODE_ENV=production`. With `none` it listens on 127.0.0.1 only.
- Secrets and tokens are random (256 bits), so they are stored as SHA-256 hashes and
  checked without a slow password hash on every request.
- Tokens are accepted only in the `Authorization` header. A header always wins over
  the session cookie.
- OAuth access tokens are opaque database rows (1 hour), not JWTs: disabling a client
  or rotating its secret invalidates them at once.
- The admin UI signs in with one admin account from the environment (`ADMIN_USERNAME`,
  `ADMIN_PASSWORD`) and gets an HttpOnly, SameSite=Strict session cookie (8 hours).
  There is no self-registration.
- Scopes: `read` (GET), `write` (all methods), `admin` (credentials, data reset).
- Sign-in and the token endpoint are rate limited per client IP (in memory).

## Logging

Structured JSON logs (pino). Request logs record method, path and status only, never
bodies or headers. Credential-like query parameters are masked. Sensitive fields
(`password`, `secret`, `token` and similar) are redacted at the top level of a log
entry and one level down; don't log objects that nest secrets deeper.

## Hosting

GitHub Pages serves static files only, so it can't run the API or hold the database.

| Concern | Choice |
|---|---|
| Source and CI | GitHub repository, GitHub Actions |
| Container image | GitHub Container Registry (GHCR) |
| API and UI | Render web service built from the `Dockerfile` (`render.yaml`), redeployed when `main` passes its checks. A paid always-on instance is needed for public use: free instances sleep after 15 minutes and take about a minute to wake, which can time out a connector's first call. |
| Database | Neon PostgreSQL (the free tier persists data and scales to zero) |
| Documentation | Markdown in `docs/`, and the running server's `/api/docs` |

Fly.io or Azure App Service would work the same way.

**Shared data:** by default there is one shared workspace, protected by login, with a
reset-to-sample-data action. Per-user workspaces would need a workspace key on every
table; that is cheaper to add before Phase 2 than after.

## Phases

1. Repository, workspace layout, PostgreSQL schema and migration, config validation,
   redacted logging, health endpoint, CI. **(done)**
2. REST APIs for identities, accounts, applications, groups and entitlements; SCIM 2.0;
   sample data. **(done)**
3. Lifecycle engine, birthright rules, dry runs, event history, audit log. **(done)**
4. Admin UI and dashboards. **(done)**
5. Authentication methods, scopes, admin sessions, rate limiting, OpenAPI docs. **(done)**
6. Container image, Render and Neon deployment. **(done)** The planned GitHub Pages docs
   site was dropped: the docs render on GitHub and the running app serves `/api/docs`.
