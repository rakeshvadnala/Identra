# Deploying Identra

Identra is one container: the API, SCIM services and admin UI on a single port, backed by
PostgreSQL. GitHub Pages can't run it (no server, no database). The setup below uses:

- **GitHub Actions:** on every push to `main` and every pull request, runs the tests,
  then builds the image and smoke-tests it (`.github/workflows/ci.yml`).
- **GitHub Container Registry:** gets the image on every push to `main`, as
  `ghcr.io/rakeshvadnala/identra:latest`.
- **Render:** runs the container, building from the repository's `Dockerfile`
  (`render.yaml`).
- **Neon:** hosts PostgreSQL. Render's free PostgreSQL is deleted after 30 days; Neon's
  free tier is not.

Any host that runs a container works the same way: set the environment variables below
and expose the port.

## 1. Create the database (Neon)

1. Sign up at https://neon.tech and create a project, for example `identra`. Choose
   the same region as the Render service: `render.yaml` uses Frankfurt, so pick AWS
   Europe Central (Frankfurt), or change both. Every lifecycle event makes many database
   round trips, so a database on another continent makes the app slow.
2. Open **Connect** and copy the connection string for the **direct** connection, not the
   pooled one. Migrations take a lock that the pooler doesn't support. It looks like
   `postgresql://user:password@ep-example-123456.eu-central-1.aws.neon.tech/neondb?sslmode=require`.

Neon's free compute stops after 5 idle minutes, so the first request after a pause takes
a little longer.

## 2. Create the service (Render)

1. Sign up at https://render.com and connect your GitHub account.
2. Choose **New > Blueprint**, then pick the Identra repository. Render reads
   `render.yaml`.
3. When asked, paste the Neon connection string into `DATABASE_URL`.
4. Create the service. Render builds the image. On every start the container applies
   database migrations (`prisma migrate deploy`), then starts the server.
5. Open the service's **Environment** tab and copy the generated `ADMIN_PASSWORD`.

After that, each push to `main` redeploys once the GitHub checks pass.

**Free plan:** the instance sleeps after 15 idle minutes, and the first request takes
about a minute to wake it. IGA connectors often time out on that first call. For real
connector testing, use a paid instance that doesn't sleep.

## 3. First sign-in

1. Open `https://<your-service>.onrender.com` and sign in as `admin` with the generated
   password.
2. Load the sample data from **System > Reset to sample data**, or create your own
   applications.
3. On the System page, create an **API client** for each IGA connector. Note its client
   ID and secret; the secret is shown once.
4. Point the connector at:
   - SCIM: `https://<your-service>.onrender.com/scim/v2/<applicationKey>`
   - OAuth 2.0 token URL: `https://<your-service>.onrender.com/oauth/token`
   - REST: `https://<your-service>.onrender.com/api/v1`, documented at `/api/docs`

## Environment variables

| Variable | Value on a public deployment |
|---|---|
| `DATABASE_URL` | The Neon direct connection string |
| `NODE_ENV` | `production` (set in the image) |
| `AUTH_METHODS` | Any of `basic`, `token`, `oauth2`. `none` is refused in production. |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | Admin UI sign-in; the password needs at least 12 characters |
| `TRUST_PROXY` | `1` behind Render's proxy, so SCIM `meta.location` URLs use https. After the first deploy, check that the audit log and rate limits see real client IPs; if they all show one proxy address, raise it to `2`. |
| `PORT` | Set by Render; the image defaults to 3000 |

## Running the image yourself

```sh
docker run -p 3000:3000 \
  -e DATABASE_URL=postgresql://user:password@host:5432/identra \
  -e AUTH_METHODS=basic,oauth2 -e ADMIN_PASSWORD='choose-a-long-password' \
  ghcr.io/rakeshvadnala/identra:latest
```

The admin UI needs HTTPS or `localhost`. The image runs with `NODE_ENV=production`, so
the session cookie is marked Secure, and browsers won't send it over plain HTTP to
another host name or IP address. The APIs work over plain HTTP with Basic or bearer
credentials.

New container packages on GitHub are private. To pull without signing in, make the
package public under the repository's **Packages** settings.

With `AUTH_METHODS=none` the server listens on 127.0.0.1 only, which is unreachable from
outside a container. For a local container without authentication, also pass
`-e NODE_ENV=development -e HOST=0.0.0.0`, and never do this on a public host.

To load the sample data from the command line:
`docker exec <container> node dist/seed-cli.js`. This deletes all existing data.
