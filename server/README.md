# EcoCollect API

Use Node 24 and MongoDB Atlas or a replica set. Standalone MongoDB cannot run the multi-document transactions. The database user needs read/write and index creation access. Use a dedicated database and include its name in MONGODB_URI.

## Local setup (PowerShell, from project root)

```powershell
if (!(Test-Path client/.env.local)) { Copy-Item client/.env.example client/.env.local }
Set-Location server
npm.cmd ci
if (!(Test-Path .env)) { Copy-Item .env.example .env }
node -p "require('node:crypto').randomBytes(48).toString('base64url')"
```

Put the generated value into BETTER_AUTH_SECRET. Set MONGODB_URI, GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. Use exact origins without trailing slashes for CLIENT_ORIGIN and BETTER_AUTH_URL. Register BETTER_AUTH_URL followed by /api/auth/callback/google as the Google web client redirect URI. Set ADMIN_EMAIL and a unique random ADMIN_PASSWORD (16–128 characters) for initial provisioning.

```powershell
npm.cmd run seed:admin
npm.cmd run seed
npm.cmd test
npm.cmd run dev
```

Remove the admin credentials from .env after seeding. The seed refuses to promote an existing customer. Sample data is optional. The tests use a disposable replica set and temporary credentials. The first run downloads a MongoDB server binary unless MONGOMS_SYSTEM_BINARY points to an installed mongod. Check GET /health on port 5000.

## Authentication

Send JSON with credentials included on auth requests. POST /api/auth/sign-up/email with name, email and password (12–128 characters) or POST /api/auth/sign-in/email with email and password. For Google, POST /api/auth/sign-in/social with provider "google" and callbackURL on CLIENT_ORIGIN and navigate to the returned URL. Automatic account linking is disabled.

GET /api/auth/token with the session cookie returns a token. Send Authorization: Bearer <token> on all business routes. Refresh via the same token endpoint before ten minutes elapse. POST /api/auth/sign-out ends the session. The API checks session validity, role and activity on each request. Keep JWTs in memory.

## Resources

All paths below start with /api. GET a collection or append /:id for one record. Lists accept page, limit (up to 100), q, sort and order (asc or desc). Example: GET /api/requests?status=SCHEDULED&sort=scheduledAt&order=asc&page=1&limit=20. Responses contain data, page, limit and total. Error responses contain error and optionally issues.

- Admins POST, PATCH /:id and DELETE /:id on categories (name, pricePerKg), areas (name), centers (name, address) and operators (name, email, password, areas array of area IDs). Operator PATCH supports areas and active. DELETE deactivates for historical integrity. PATCH active to restore. Filter by active=true or false. Reassign open work before deactivating staff.
- Admins list customers and PATCH /customers/:id with active. Operators see their own operator profile. Use its user field for assignments.
- GET /requests supports status, area, customer and operator filters. Customers see their own requests, operators see assigned requests and admins see all.
- GET /payments and /recycling accept request. Recycling also accepts category and center. These are historical records created by workflow actions. Only the recipient sees /notifications. PATCH /notifications/:id/read marks one read.
- GET /dashboard aggregates request counts and fees by status, payment totals, recycled grams per category and unread notifications. Admins also see customer and active operator counts.

## Workflow

Use integer grams and integer minor currency units (sample prices use BDT poisha per kg). Fees round once per request. Prices and category names are copied at submission.

Customer POST /requests example (replace IDs):

```json
{
  "area": "<area ID>",
  "address": "House 1, Road 4",
  "items": [
    {"category": "<paper ID>", "estimatedGrams": 1500},
    {"category": "<glass ID>", "estimatedGrams": 500}
  ]
}
```

PATCH /requests/:id/status with status and the additional fields below.

| From | New status | Caller | Additional fields |
|---|---|---|---|
| REQUESTED | APPROVED | admin | operator (active operator user ID serving this area) |
| REQUESTED | REJECTED | admin | reason |
| REQUESTED, APPROVED or SCHEDULED | CANCELLED | owner or admin | reason |
| APPROVED | SCHEDULED | assigned operator | scheduledAt (future ISO datetime with timezone) |
| SCHEDULED | COLLECTED | assigned operator | none |
| COLLECTED | AWAITING_PAYMENT | assigned operator | items with category and actualGrams for every original line |
| AWAITING_PAYMENT | PAID | admin | reference (unique offline receipt number) |
| PAID | COMPLETED | assigned operator | none |

Admins can PATCH /requests/:id/assignment with operator during open assigned stages. Only confirm PAID after independently checking receipt of the final fee. No online charge is made. Assigned operators POST /requests/:id/recycling with center, category and grams once paid or completed. Multiple entries are allowed up to the measured quantity.

## Deployment

Deploy server as the project root. On Render use npm ci and npm start, with /health as the health check. On Vercel use the Express export in index.mjs. Set NODE_ENV=production, HTTPS origins and secrets in the host. Set NEXT_PUBLIC_API_URL on the client to the backend origin. Use same-site subdomains such as app.example.org and api.example.org for session cookies. Unrelated Vercel and Render domains can encounter browser cookie restrictions. Set TRUST_PROXY_HOPS only to the verified number of trusted reverse proxies. Rate limiting is per process. Use shared edge rate limits for multi-instance deployments. Bootstrap admin credentials from a trusted shell before exposing registration.
