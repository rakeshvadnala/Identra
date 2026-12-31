# Identra API guide

Two APIs share one database:

- **REST** at `/api/v1`, for administration, HR-style source feeds and the admin UI.
- **SCIM 2.0** at `/scim/v2/{applicationKey}`, one SCIM service per application, for
  IGA connectors to aggregate from and provision into.

Load the sample data first with `npm run db:seed`. **It deletes all existing data.**
The examples below use `http://localhost:3000`.

## Authentication

What a request must send depends on the server's `AUTH_METHODS` (see the README):

| Method | Send |
|---|---|
| `basic` | `Authorization: Basic base64(clientId:clientSecret)` |
| `oauth2` | First `POST /oauth/token` with `grant_type=client_credentials`, and the client ID and secret in a Basic header or as `client_id` / `client_secret` form fields. Optional `scope` (space-separated). Then `Authorization: Bearer <access_token>` for 1 hour. |
| `token` | `Authorization: Bearer <token>` |

```sh
curl -u "$CLIENT_ID:$CLIENT_SECRET" -d grant_type=client_credentials localhost:3000/oauth/token
```

- **Scopes:** `read` allows GET, `write` allows every method, and `admin` also allows
  `/credentials` and `/system/reset`. A request without the right scope gets 403.
- **Missing or bad credentials:** 401, with a `WWW-Authenticate` header naming the
  accepted schemes.
- **SCIM:** errors use the SCIM error format. `/ServiceProviderConfig` lists the enabled
  methods in `authenticationSchemes`.
- **Admin UI:** signs in at `/api/v1/session` and uses an HttpOnly session cookie.
  When a request has an `Authorization` header, the cookie is ignored.

The full reference is served at `/api/docs`.

## REST conventions

| Topic | Rule |
|---|---|
| Format | JSON in and out. Unknown body fields are rejected. |
| Lists | `{ items, total, limit, offset }`. `limit` 1-500 (default 50), `offset` default 0. |
| Sorting | `sort=lastName,-createdAt` (`-` = descending). Each list allows certain fields only. |
| Filtering | Field filters such as `?status=active&department=Finance`; `null` matches empty UUID fields, e.g. `?identityId=null` finds orphaned accounts. |
| Search | `q=text`, a case-insensitive substring match on the main text fields. |
| Errors | RFC 9457 problem details (`application/problem+json`) with `title`, `status` and `detail`. Validation errors add `errors: [{ path, message }]`. |
| Status codes | 200, 201 (with `Location`), 204, 400 validation, 404, 409 duplicate or in-use, 413, 500. |

## Resources

| Resource | Endpoints |
|---|---|
| Identities | `GET/POST /identities`, `GET/PATCH/DELETE /identities/{id}`, `POST /identities/bulk` |
| Applications | `GET/POST /applications`, `GET/PATCH/DELETE /applications/{id or key}`, `GET/PUT /applications/{id or key}/schema` |
| Accounts | `GET/POST /accounts`, `GET/PATCH/DELETE /accounts/{id}`, `POST /accounts/{id}/enable`, `POST /accounts/{id}/disable`, `POST /accounts/{id}/entitlements`, `DELETE /accounts/{id}/entitlements/{entitlementId}` |
| Entitlements | `GET/POST /entitlements`, `GET/PATCH/DELETE /entitlements/{id}` |
| Groups | Same as entitlements, limited to `type = group` |

List filters:

- **identities:** `status`, `department`, `title`, `location`, `managerId`, `employeeId`, `email`
- **applications:** `type`, `provisioningMode`, `enabled`, `key`
- **accounts:** `applicationId`, `identityId`, `status`, `nativeId`, `entitlementId` (members of an entitlement), `identityStatus` (owner's status)
- **entitlements:** `applicationId`, `type`, `privileged`, `sensitivity`, `value`

### Identities

```sh
curl -X POST localhost:3000/api/v1/identities -H 'Content-Type: application/json' -d '{
  "employeeId": "E2000", "firstName": "Jo", "lastName": "Rivera",
  "email": "jo.rivera@identra.example", "department": "Finance", "title": "Accountant",
  "location": "London", "hireDate": "2027-01-04"
}'
```

`status` is `active`, `inactive` or `terminated`. `attributes` holds any extra JSON.
Deleting an identity keeps its accounts as orphans.

**Bulk:** `POST /identities/bulk` with `{ "identities": [ ... ] }` (up to 1000) creates or
updates each record by `employeeId`. An update needs only the changed fields. Each item
succeeds or fails on its own:

```json
{ "created": 1, "updated": 1, "failed": 1, "results": [{ "index": 2, "result": "failed", "error": "..." }] }
```

### Applications and schemas

```sh
curl -X POST localhost:3000/api/v1/applications -H 'Content-Type: application/json' -d '{
  "key": "erp", "name": "ERP", "provisioningMode": "external", "leaverAction": "disable",
  "accountSchema": [ { "name": "costCenter", "required": true }, { "name": "level", "type": "number" } ]
}'
```

- **Schema attributes** have a `name`, a `type` (`string`, `number` or `boolean`), and
  optional `required` and `multiValued` flags.
- **Validation:** once a schema has attributes, account `attributes` are checked against
  it. Unknown attributes, missing required ones and wrong types are rejected.
- **Built-in attributes:** `givenName`, `familyName`, `email` and `externalId` are always
  allowed. They back the SCIM name and email.

### Accounts and entitlements

- **Provision:** `POST /accounts` with `applicationId`, `nativeId` (the username in the
  target), and optionally `identityId`, `displayName`, `password`, `attributes` and
  `entitlementIds`.
- **Deprovision:** `DELETE /accounts/{id}`.
- **Enable or disable:** `POST /accounts/{id}/enable` or `POST /accounts/{id}/disable`.
- **Update:** `PATCH /accounts/{id}` merges `attributes`; a `null` value removes that
  attribute.
- **Grant or revoke:** `POST /accounts/{id}/entitlements` with `{ "entitlementIds": [...] }`
  grants; `DELETE /accounts/{id}/entitlements/{entitlementId}` revokes. An entitlement
  must belong to the account's application.
- **Passwords** are stored as scrypt hashes and never returned.
- **Entitlements** have `type` (`group`, `role`, `permission`, ...), `value` (the native
  value), `privileged` (boolean) and `sensitivity` (`low`, `medium`, `high`, `critical`).

Every change is written to the audit log.

## Lifecycle simulation

`POST /api/v1/lifecycle/{joiner|mover|leaver|rehire}`. Add `?dryRun=true` to preview:
the event runs, is recorded with `dryRun: true`, then is rolled back.

| Event | Body | Effect |
|---|---|---|
| joiner | Identity fields, as for `POST /identities` | Creates the identity (active, hire date defaults to today). In internal-mode applications, creates accounts where a birthright rule matches and grants that access. |
| mover | `{ employeeId or identityId, changes: { department, title, location, managerId, displayName, email, attributes } }` | Updates the identity. In internal-mode applications: grants newly matching birthright access, revokes birthright access that no longer matches (manual grants stay), creates missing accounts, and copies changed identity fields into account attributes with the same name. |
| leaver | `{ employeeId or identityId, terminationDate? }` | Sets status `terminated`, revokes privileged entitlements, then disables or deletes each account according to the application's `leaverAction`. |
| rehire | `{ employeeId or identityId, hireDate?, changes? }` | Only for terminated identities. Reactivates, re-enables accounts and re-grants birthright access. Privileged access is not restored. |

- **External applications:** applications in `external` provisioning mode get a
  `skipped` step. The IGA platform is expected to make those changes through SCIM or REST.
- **Response:** the stored event, with `before` and `after` identity snapshots and
  ordered `steps` (`action`, `result`, `message`, `detail`, and the related
  application, account and entitlement IDs).
- **Status codes:** 201 on success, 200 for a dry run, 422 when the event failed.
- **Failures:** an event that breaks a rule (for example rehiring an active employee, or a
  joiner with an existing employee ID) is stored as `failed` and changes nothing.

**History:** `GET /api/v1/lifecycle/events`, with filters `type`, `status`, `identityId`
and `dryRun`, newest first. `GET /api/v1/lifecycle/events/{id}` returns one event with
its steps.

**Birthright rules:** CRUD at `/api/v1/birthright-rules`, with body
`{ applicationId, name, criteria, entitlementIds, enabled }`. `criteria` matches the
identity's `department`, `title` and `location` exactly, and every key must match.
`{}` matches everyone.

**Audit log:** `GET /api/v1/audit` lists every change from REST, SCIM and lifecycle
events, newest first. Filters: `targetType`, `targetId`, `action`, `source`, `actor`,
`success`.

## SCIM 2.0

Base URL: `/scim/v2/{applicationKey}`, for example `/scim/v2/ad`. Point each IGA
connector at one application.

| SCIM | Identra |
|---|---|
| User | Account in the application. `userName` is the account's `nativeId`. |
| Group | Entitlement of type `group`. `members` are its accounts. |
| `User.roles` | Entitlements of type `role` (writable) |
| `User.entitlements` | Other non-group entitlements (writable) |
| `User.groups` | Group memberships (read-only, per RFC 7643; change them through Groups) |
| Enterprise extension | `employeeNumber`, `department` and `manager` of the linked identity (read-only) |
| `urn:identra:scim:schemas:extension:2.0:Account` | The application's own account attributes |

**Supported:**
- `GET /ServiceProviderConfig`, `/ResourceTypes` and `/Schemas`. The Account extension
  lists the application's schema attributes.
- `GET`, `POST`, `PUT`, `PATCH` and `DELETE` on `/Users` and `/Groups`.
- `filter` with `eq ne co sw ew gt ge lt le pr`, `and or not` and parentheses. Paths can
  be URN-qualified, e.g. `urn:ietf:params:scim:schemas:extension:enterprise:2.0:User:employeeNumber`.
- `startIndex` and `count` paging, `attributes` and `excludedAttributes`.
- PATCH `add`, `replace` and `remove`, with or without a path. This includes value
  filters (`members[value eq "..."]`) and removing members by listing them in `value`.
- `password` on create and replace. It is stored hashed and never returned.

**Correlation:** a new SCIM User is linked to an identity whose `employeeId` equals the
enterprise `employeeNumber`, or failing that whose email matches the primary email.

**Not supported:** bulk, sorting, ETags, and value-path filters inside `filter`.
Errors use the SCIM error format, with `scimType` set where it applies
(`invalidFilter`, `invalidValue`, `uniqueness`, `noTarget`).

```sh
curl 'localhost:3000/scim/v2/ad/Users?filter=userName%20eq%20%22svc-backup%22'
curl -X PATCH localhost:3000/scim/v2/ad/Users/{id} -H 'Content-Type: application/scim+json' -d '{
  "schemas": ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
  "Operations": [{ "op": "replace", "path": "active", "value": false }]
}'
```

## Sample data

`npm run db:seed` loads a fictional company:

- **26 identities** in 6 departments, with managers. One is inactive and two are
  terminated.
- **Four applications:**
  - `ad`: directory groups
  - `crm`: roles, external provisioning mode
  - `payroll`: roles; leavers are deleted
  - `git`: teams
- **Privileged and sensitive entitlements**, **birthright rules**, and **two orphaned
  accounts** (`svc-backup` in Domain Admins, `old-contractor` in maintainers).
