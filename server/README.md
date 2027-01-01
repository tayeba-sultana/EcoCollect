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

- Admins manage categories, areas, centers and operators. DELETE removes unused categories, areas and operators. References in collection history or area coverage prevent deletion and the record is deactivated instead. Centers are always deactivated. PATCH active to restore. Reassign open work before deactivating staff.
- Operator creation requires name, email, a temporary password and active area IDs. Phone is optional. Replace the temporary password using POST /api/auth/change-password before accessing the workspace. Admin edits synchronize name, email, phone and active status with the account. Email changes and deactivation invalidate sessions.
- Admins list customers and PATCH /customers/:id with active. Operators see their own operator profile. Use its user field for assignments.
- GET /requests supports status, area, customer and operator filters. Customers see their own requests, operators see assigned requests and admins see all.
- GET /payments and /recycling accept request. Recycling also accepts category and center. These are historical records created by workflow actions. Only the recipient sees /notifications. PATCH /notifications/:id/read marks one read.
- GET /dashboard scopes requests to the signed-in customer, the currently assigned operator or all requests for admins. It returns counts and fees by status, collected pickup counts and kilograms, verified payment totals, recycled grams per category and unread notifications.
- Operators and admins also receive collected kilograms by category and monthly collection counts and weights. Monthly collections use the first COLLECTED event in Asia/Dhaka. Requests missing that event still contribute to all-time collected totals when their status indicates collection.
- Admins also receive customer and operator counts, processed waste split into recycled and discarded kilograms, monthly verified revenue in minor currency units, service area totals and center performance. Revenue uses the charge timestamp in Asia/Dhaka or the payment creation date for older records. Center counts are distinct requests per center. Unassigned processing appears separately.

## Workflow

Use integer grams and integer minor currency units (sample prices use BDT poisha per kg). Fees round once per request. Prices and category names are copied at submission.

Customer POST /requests example (replace IDs):

```json
{
  "area": "<area ID>",
  "address": "House 1, Road 4",
  "preferredDate": "2030-08-15",
  "timeSlot": "Morning",
  "instructions": "Use the side gate",
  "items": [
    {"category": "<paper ID>", "estimatedGrams": 1500},
    {"category": "<glass ID>", "estimatedGrams": 500}
  ]
}
```

Choose today or later in Dhaka and use Morning, Afternoon or Evening. Instructions are optional. The optional reviewedPrices array follows item order and detects a price change during review.

PATCH /requests/:id/status with status and the additional fields below.

| From | New status | Caller | Additional fields |
|---|---|---|---|
| REQUESTED | APPROVED | admin | operator (active operator user ID serving this area) |
| REQUESTED | REJECTED | admin | reason |
| REQUESTED, APPROVED or SCHEDULED | CANCELLED | owner or admin | reason |
| APPROVED | SCHEDULED | assigned operator | scheduledAt (future ISO datetime with timezone) |
| SCHEDULED | COLLECTED | assigned operator | optional collectedAt (ISO datetime with timezone, defaults to now) and collectionNotes |
| COLLECTED | AWAITING_PAYMENT | assigned operator | items with category and actualGrams for every original line |
| AWAITING_PAYMENT | PAID | Stripe verification only | Test Checkout session and payment intent |
| PAID | COMPLETED | assigned operator | none |

Admins can PATCH /requests/:id/assignment with operator during open assigned stages. Operators can POST a JPEG, PNG or WebP file (multipart field image, up to 3 MB) to /requests/:id/proof during SCHEDULED or COLLECTED. After payment, POST /requests/:id/recycling with center, category, grams and discardedGrams. The two gram amounts must sum to a positive quantity within the remaining measured weight. All material must be accounted for before completion.

Each request line is PENDING until the sum of recycled and discarded grams equals its positive measured weight, then PROCESSED. Processing and completion require a matching verified Stripe settlement.

Waste and proof photos use authenticated Cloudinary uploads. Fetch the returned relative photo paths under /api with the same bearer token as the request. The server checks current access before fetching the image. Previously issued public Cloudinary links can remain accessible outside the app. Migrating those assets requires separate review.

GET /api/public exposes active categories, areas and aggregate impact only. Server-only variables are listed in .env.example. Registration supports phone in international digits with an optional leading plus.

### Local recycling assistant

Use Node 24 in the server directory. Keep the existing Express and database configuration. No hosted AI key is needed.

```sh
npm ci
npm run chat:download
npm run chat:smoke
npm start
```

The download script fetches the pinned Apache-2.0 [SmolLM2-135M-Instruct](https://huggingface.co/HuggingFaceTB/SmolLM2-135M-Instruct) tokenizer and q8 ONNX weights (about 139 MB combined) into the ignored .models directory. It verifies the ONNX checksum. Only setup needs access to Hugging Face. The smoke command uses the real local model without connecting to MongoDB. The ordinary test suite uses mocked inference and an isolated database.

POST /api/chat takes an array named messages of one to nine alternating user and model objects with role and text (up to 800 characters per user question and 1600 per model reply), ending in a user message. It returns a text field. The server extracts topics from the conversation and matches public active category names and examples. The model sees only curated instructions, topic labels and approved keywords. Private records are never queried. Do not submit sensitive data. Treat generated advice as general guidance and confirm local restrictions.

The assistant uses constrained generation. SmolLM2 scores each token while a logits processor restricts continuations to combinations of relevant recycling facts, wording variants and connectors. This keeps the small model on topic and limits creative answers. Category matches and booking instructions come directly from public data and the application workflow. No fallback chat reply is returned on model failure.

CHAT_BACKEND selects cpu (native ONNX on Linux by default), wasm (server-side WebAssembly, default on Windows), or off. Set ONNXRUNTIME_NODE_INSTALL_CUDA=skip before npm ci on CPU-only hosts to skip optional CUDA downloads. A single child starts on demand and exits after three idle minutes. Generation is limited to 52 new tokens and 45 seconds. Busy requests return 429, unavailable models 503, unusable generations 502 and timeouts 504. The endpoint allows eight requests per minute per IP.

On Render, set the server build command to `npm ci && npm run chat:download` for a model-enabled instance. Start with `npm start`. Use a long-running instance with at least 1 GB RAM and preferably 2 GB and one dedicated CPU for measurement. Known memory limits below 768 MiB disable inference. If resources are insufficient, keep the original build command and set CHAT_BACKEND=off. Model availability is independent of /health. A serverless deployment without model files or support for child processes cannot serve local chat. No public URL or client-side runtime is required.

## Test checkout

Set STRIPE_SECRET_KEY to an authorized sk_test_ key and STRIPE_WEBHOOK_SECRET to the matching whsec_ endpoint secret. Use the Stripe test dashboard to send checkout.session.completed, checkout.session.expired, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed and payment_intent.payment_failed to https://YOUR-EXPRESS-HOST/api/stripe/webhook. For local testing use stripe listen --forward-to localhost:5000/api/stripe/webhook and its printed signing secret. Only test cards are supported. Very small BDT fees may fall below Stripe's minimum. Checkout reports errors without changing payment status.

POST /api/requests/:id/checkout creates or resumes the owner's session. POST /api/requests/:id/verify retrieves the saved session after redirect. Both webhook and verification require the server to check Stripe session, intent, currency, amount, mode and owner before the payment transaction. The database enforces one payment per request.

## Deployment

Deploy server as the project root. On Render use npm ci and npm start, with /health as the health check. On Vercel use the Express export in index.mjs. Set NODE_ENV=production, HTTPS origins and secrets in the host. Set NEXT_PUBLIC_API_URL on the Next.js client to the Express origin without a trailing slash. Rebuild the client after changing this variable. Next proxies /api to Express. Set both CLIENT_ORIGIN and BETTER_AUTH_URL on Express to the browser-facing Next origin. Register that origin plus /api/auth/callback/google with Google. Use the Express origin for the Stripe webhook. Set TRUST_PROXY_HOPS only to the verified number of trusted reverse proxies. Rate limiting is per process. Use shared edge rate limits for multi-instance deployments. Bootstrap admin credentials from a trusted shell before exposing registration.
