# Identra

Identra is an identity integration and simulation platform for IAM and IGA testing.
It simulates identity sources, target applications, users, groups, accounts and
entitlements, so you can test integrations with SailPoint IdentityIQ, SailPoint
Identity Security Cloud, Saviynt Enterprise Identity Cloud, or any REST or SCIM 2.0
client, without a live enterprise environment.

Features:

- **APIs:** REST and SCIM 2.0, with an OpenAPI reference at `/api/docs`.
- **Lifecycle simulation:** joiner, mover, leaver and rehire events, recorded in event
  history and an audit log.
- **Admin UI** and **sample data**.
- **Authentication:** HTTP Basic, API tokens and OAuth 2.0 client credentials.
- **Deployment:** a single Docker image.

See [docs/api.md](docs/api.md) for the API, [docs/deploy.md](docs/deploy.md) for
hosting, and [docs/architecture.md](docs/architecture.md) for the design. See [docs/api.md](docs/api.md) for usage and
> [docs/architecture.md](docs/architecture.md) for the design and roadmap.

## Requirements

- Node.js 22.18 or later (24 recommended; see `.nvmrc`)
- PostgreSQL 15 or later: either Docker (`docker compose`) or an installed server

## Quick start

```sh
npm install                 # also generates the Prisma client
cp .env.example .env        # then adjust DATABASE_URL if needed
docker compose up -d        # local PostgreSQL on port 5433 (skip if you have your own)
npm run db:deploy           # apply migrations
npm run db:seed             # load sample data (deletes existing data)
npm run build -w web        # build the admin UI once (the API serves it)
npm run dev                 # http://localhost:3000
```

To work on the UI with hot reload, run `npm run dev` and `npm run dev:web` together and
open http://localhost:5173. Vite forwards API calls to port 3000.

### Using an installed PostgreSQL instead of Docker

Create a role and two databases, then point `.env` at them. `CREATEDB` is needed
because `npm run db:migrate` (`prisma migrate dev`) creates a temporary shadow
database. This role is for local development only.

```sql
CREATE ROLE identra LOGIN CREATEDB PASSWORD 'choose-a-local-password';
CREATE DATABASE identra OWNER identra;
CREATE DATABASE identra_test OWNER identra;
```

```sh
DATABASE_URL=postgresql://identra:choose-a-local-password@localhost:5432/identra
TEST_DATABASE_URL=postgresql://identra:choose-a-local-password@localhost:5432/identra_test
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the API (and the built UI) with reload on change |
| `npm run dev:web` | Start the UI dev server on port 5173 |
| `npm run build` / `npm start` | Build the UI and the server / run the compiled server, which also serves the UI |
| `npm test` | Unit tests, plus database tests when `TEST_DATABASE_URL` is set (migrations are applied to that database first) |
| `npm run typecheck` | TypeScript check without emitting |
| `npm run db:migrate` | Create and apply a new migration after editing `server/prisma/schema.prisma` |
| `npm run db:deploy` | Apply pending migrations (deployments, CI) |
| `npm run db:seed` | Replace all data with the sample data set |

## Configuration

All settings are environment variables. They are validated at startup, and the
server exits with a list of every problem it finds.

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | `development` | `development`, `test` or `production` |
| `PORT` | `3000` | |
| `DATABASE_URL` | required | `postgresql://...` |
| `LOG_LEVEL` | `info` | pino levels, or `silent` |
| `AUTH_METHODS` | `none` | Comma-separated: `none`, `basic`, `token`, `oauth2`. `none` is refused in production and cannot be combined with others. |
| `ADMIN_USERNAME` | `admin` | Admin UI sign-in |
| `ADMIN_PASSWORD` | unset | Admin UI sign-in, at least 12 characters. Required unless `AUTH_METHODS=none`. |
| `HOST` | see notes | Interface to listen on. `127.0.0.1` with `AUTH_METHODS=none` (this machine only), otherwise `0.0.0.0`. |
| `TRUST_PROXY` | `0` | Reverse proxies in front of the server. Set `1` behind Render or a load balancer, so https URLs and client IPs are right. |
| `TEST_DATABASE_URL` | unset | Tests only. Use a separate database: tests write to it. |

Locally, the server and the Prisma CLI read the repository's root `.env`. In
deployments, set real environment variables instead.

### Authentication

With `AUTH_METHODS=none` (the development default) nothing is checked, and the server only
accepts connections from the same machine. Any other value turns authentication on:

- **Admin UI:** sign in with `ADMIN_USERNAME` and `ADMIN_PASSWORD`. The session lasts 8 hours.
- **`basic`:** HTTP Basic, with an API client's ID as the user name and its secret as the password.
- **`oauth2`:** OAuth 2.0 client credentials. `POST /oauth/token` with the client's ID and
  secret returns a bearer token valid for 1 hour.
- **`token`:** static bearer tokens created by the admin.

Create clients and tokens on the System page. Each gets a scope: `read` (GET only),
`write` (read and change data) or `admin` (also manages credentials and resets data).
Secrets are shown once and stored as SHA-256 hashes.

## Endpoints

| Method and path | Description |
|---|---|
| `GET /health` | Version and database status. `200` when the database answers, `503` when it doesn't. |
| `GET /api/docs` | API reference (Swagger UI); the OpenAPI 3.1 document is at `/api/docs/openapi.json` |
| `POST /oauth/token` | OAuth 2.0 client credentials token endpoint |
| `/api/v1/session` | Admin UI sign-in (`GET` state, `POST` sign in, `DELETE` sign out) |
| `/api/v1/credentials/clients`, `/credentials/tokens` | API clients and tokens (admin scope) |
| `/api/v1/identities`, `/applications`, `/accounts`, `/entitlements`, `/groups` | REST resources, see [docs/api.md](docs/api.md) |
| `/api/v1/lifecycle/{joiner,mover,leaver,rehire}`, `/lifecycle/events`, `/birthright-rules`, `/audit` | Lifecycle simulation and history |
| `/api/v1/stats`, `/api/v1/system`, `POST /api/v1/system/reset` | Dashboard figures, instance info, reset to sample data |
| `/scim/v2/{applicationKey}/Users`, `/Groups`, `/Schemas`, ... | SCIM 2.0 service per application |

Errors use RFC 9457 problem details (`application/problem+json`). Any other browser
navigation returns the admin UI.

## Project layout

```
server/
  prisma/            schema and migrations
  src/
    config.ts        environment validation
    logger.ts        structured logging with redaction
    db.ts            Prisma client
    app.ts           Express app (createApp is used by tests)
    index.ts         process entry point
    http/errors.ts   problem+json errors
    routes/          REST resources, lifecycle, audit, system
    scim/            SCIM 2.0 service, filter parser, PATCH
    lifecycle.ts     joiner/mover/leaver/rehire engine
    auth.ts          authentication, sessions, OAuth token endpoint
    openapi.ts       OpenAPI document and Swagger UI
  test/              Vitest tests
web/                 admin UI (React + Vite), built into web/dist
docs/                architecture and guides
.github/workflows/   CI: tests, then image build, smoke test and publish
.devcontainer/       Codespaces setup: app container and PostgreSQL
Dockerfile           production image
render.yaml          Render blueprint
```

## Deployment

The `Dockerfile` builds one image with the API and the UI. CI builds and smoke-tests it
after the tests pass and publishes it to `ghcr.io/rakeshvadnala/identra` from `main`.
`render.yaml` deploys it to Render with a Neon database. For short test sessions on GitHub
alone, open the repository in Codespaces: `.devcontainer` sets up the database and the app,
and then `npm start` runs it. See [docs/deploy.md](docs/deploy.md).

## License

[MIT](LICENSE). You can use, change and share Identra, including commercially, as long as
you keep the copyright and license notice.
