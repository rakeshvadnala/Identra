# Identra

Identra is an identity integration and simulation platform for IAM and IGA testing.
It simulates identity sources, target applications, users, groups, accounts and
entitlements, so you can test integrations with SailPoint IdentityIQ, SailPoint
Identity Security Cloud, Saviynt Enterprise Identity Cloud, or any REST or SCIM 2.0
client, without a live enterprise environment.

> **Status: Phase 3 of 6.** REST and SCIM 2.0 APIs, sample data, and joiner/mover/leaver/rehire
> simulation with event history and an audit log. See [docs/api.md](docs/api.md) for usage and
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
npm run dev                 # http://localhost:3000/health
```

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
| `npm run dev` | Start the API with reload on change |
| `npm run build` / `npm start` | Compile to `server/dist` / run the compiled server |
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
| `AUTH_METHODS` | `none` | Comma-separated: `none`, `basic`, `token`, `oauth2`. `none` is refused in production. The methods themselves are implemented in Phase 5. |
| `TEST_DATABASE_URL` | unset | Tests only. Use a separate database: tests write to it. |

Locally, the server and the Prisma CLI read the repository's root `.env`. In
deployments, set real environment variables instead.

## Endpoints

| Method and path | Description |
|---|---|
| `GET /health` | Version and database status. `200` when the database answers, `503` when it doesn't. |
| `/api/v1/identities`, `/applications`, `/accounts`, `/entitlements`, `/groups` | REST resources, see [docs/api.md](docs/api.md) |
| `/api/v1/lifecycle/{joiner,mover,leaver,rehire}`, `/lifecycle/events`, `/birthright-rules`, `/audit` | Lifecycle simulation and history |
| `/scim/v2/{applicationKey}/Users`, `/Groups`, `/Schemas`, ... | SCIM 2.0 service per application |

Errors use RFC 9457 problem details (`application/problem+json`).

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
  test/              Vitest tests
docs/                architecture and guides
.github/workflows/   CI
```

## License

Not chosen yet. Add one before publishing the repository.
