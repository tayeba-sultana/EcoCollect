# EcoCollect Server

## Overview

EcoCollect Server is the backend API for the EcoCollect waste collection platform. It provides the business logic, persistence, authentication, and integrations needed to run role-based pickup operations end to end: public service discovery, pickup request intake, operator fulfillment, verified payment settlement, recycling tracking, and operational analytics.

The service is built as an Express 5 (Node.js, ESM) application backed by MongoDB/Mongoose. It exposes a JSON API for the EcoCollect client, enforces role and ownership rules on protected workflows, and includes a privacy-conscious local AI assistant for public waste-guidance questions.

## Backend Purpose

The backend is responsible for:

- Authenticating users and verifying session-backed JWT access for protected API requests.
- Enforcing customer, operator, and admin authorization boundaries.
- Managing catalog data (waste categories, service areas, recycling centers) and operator profiles.
- Running the collection request lifecycle, including assignment, scheduling, collection, billing, and completion.
- Handling image uploads and authorized delivery of sensitive request photos.
- Creating Stripe test checkouts and settling payments only from verified Stripe checkout/payment data.
- Recording recycling outcomes and producing role-scoped dashboard analytics.
- Answering public recycling and booking guidance through a local, grounded chat endpoint.

## Core Backend Features

- **Public service catalog:** exposes active waste categories, active service areas, completed pickup count, and total recycled grams.
- **Role-aware dashboard API:** returns scoped totals, status summaries, and operational reports for admins, operators, and customers.
- **Collection request management:** supports request creation, status transitions, reassignment, proof upload, and paginated/filterable/sortable request browsing.
- **Catalog administration:** admins can create, update, and deactivate categories, areas, centers, and operator accounts; unused catalog records can be removed when no historical references exist.
- **Operator management:** provisions operator auth accounts, assigns service areas, syncs profile changes, and blocks inactive operator access.
- **Waste photo handling:** accepts customer waste images and operator proof images, stores private assets through Cloudinary, and serves private request photos only to authorized users.
- **Payment workflow:** creates Stripe Checkout sessions for payable requests, verifies checkout state, processes Stripe webhooks, and stores verified payment records.
- **Recycling tracking:** records recycled/discarded quantities per request/category/center after payment and tracks processing completion.
- **Notifications:** stores workflow notifications and supports listing and mark-as-read for the authenticated recipient.
- **Local AI chat:** provides a rate-limited public endpoint for waste-sorting and booking guidance with grounded generative or semantic retrieval modes.

## Technology Stack

| Area | Implementation |
|---|---|
| Runtime | Node.js 24.x, ES modules |
| Web framework | Express 5 |
| Database | MongoDB with Mongoose 9 |
| Authentication | Better Auth (MongoDB adapter, JWT plugin, email/password, Google social provider) |
| Validation | Zod |
| Payments | Stripe Checkout + webhook verification (`stripe` SDK) |
| File/image handling | Multer (memory upload), Sharp (validation/resize/JPEG normalization), Cloudinary |
| Security middleware | Helmet, CORS, `express-rate-limit` |
| AI runtime | `@huggingface/transformers` + ONNX Runtime Web (local worker-based inference) |
| Testing | Node.js built-in test runner (`node --test`), `mongodb-memory-server-core` |

## Authentication and Role-Based Authorization

### Authentication

- Better Auth is configured with a MongoDB adapter and stores auth data in the application database.
- Supported sign-in methods: **email/password** and **Google** social sign-in.
- Email/password accounts require a minimum password length of 12 characters.
- The API uses Better Auth's JWT plugin (EdDSA, 10-minute token expiration, issuer/audience derived from `BETTER_AUTH_URL`).
- Protected API routes require `Authorization: Bearer <token>`.
- The `authenticate` middleware verifies the JWT, confirms the session is active and unexpired, loads the active user record, and attaches the actor to the request.
- Operator accounts provisioned by admins are created with a temporary-password replacement requirement (`mustChangePassword`); protected API access is blocked until the password is changed.

### Authorization

EcoCollect enforces role-based access control with three roles:

- **Customer:** can register/sign in, create pickup requests, upload waste photos for active categories, view own requests/payments/notifications/dashboard data, and initiate/verify checkout for own payable requests.
- **Operator:** can view assigned requests, update allowed collection states, upload collection proof, record recycling outcomes, and view operator-scoped dashboard/browse data. Operator access also requires an active operator profile.
- **Admin:** can manage categories/areas/centers/operators, review/approve/reject requests, assign/reassign operators, inspect operational records, and access admin analytics.

Authorization is applied through route guards (`allow(...)`) and ownership scoping (`scope(...)`), so non-admin users can only access records they own or are assigned to. Sensitive account fields (`role`, `active`, `mustChangePassword`) cannot be self-updated through profile update endpoints.

## Core Workflows

### 1. Collection Request Workflow

1. **Request creation (customer):** the customer submits area, address, preferred date, time slot, optional instructions, and estimated quantities per active waste category. The server validates active area/category references, snapshots category/area details and prices, calculates an estimated fee, and stores the request as `REQUESTED`.
2. **Review and assignment (admin):** an admin approves and assigns an active operator who covers the request area, or rejects/cancels according to transition rules.
3. **Scheduling and collection (operator):** the assigned operator schedules a future collection time, then marks the request collected with a collection timestamp/notes and optional proof photo.
4. **Billing (operator):** the operator submits actual collected weights for all request lines; the server reconciles submitted categories against the request and calculates the final fee, moving the request to `AWAITING_PAYMENT`.
5. **Completion (operator):** after verified payment, the operator can mark the request `COMPLETED` only when all collected material has been fully accounted for as recycled/discarded.

Status transitions are validated centrally (`domain.mjs`) and recorded in request history with actor/timestamp information. Workflow notifications are created for relevant participants (customer, assigned operator, and active admins).

### 2. Processing and Recycling Workflow

- Recycling records can be created only by the assigned operator for a `PAID` request.
- Each recycling entry validates the target request line, active recycling center, and quantity bounds.
- The system tracks recycled grams and discarded grams separately, preventing over-allocation beyond actual collected grams.
- Request line processing status is derived from recorded quantities (`PENDING` / `PROCESSED`).
- Admin/operator analytics aggregate recycled, discarded, and processed weights.

### 3. Payment Workflow (Stripe)

- Checkout is available only for the owning customer when a request is `AWAITING_PAYMENT`, has a positive final fee, and is not already paid.
- The server creates or reuses Stripe Checkout sessions in **test mode** (BDT) with request/customer metadata bound to the EcoCollect request.
- `POST /api/requests/:id/verify` retrieves the Checkout Session from Stripe and attempts settlement.
- `POST /api/stripe/webhook` validates the Stripe signature and processes relevant test events (checkout completed/async success/failure/expired).
- Settlement is transactional and strict: it verifies checkout/payment intent state, amount/currency, metadata/request ownership, and paid status before creating a `Payment` record and moving the request to `PAID`.
- Duplicate settlement is guarded by existing payment/reference checks; failed/expired checkouts can be marked as failed without fabricating paid state.

### 4. Analytics and Reporting Workflow

The dashboard endpoint (`GET /api/dashboard`) returns role-scoped analytics:

- **All roles (scoped):** unread notification count, request totals, request status distribution, and payment totals.
- **Admin/operator:** collected category summaries and monthly collection totals (based on collected events/actual weights).
- **Admin:** area collection summaries, monthly verified revenue, processing totals, center-level processing summaries, and customer/operator counts.

Revenue/reporting uses verified payment records and request/payment consistency checks (not raw checkout existence).

## AI Chatbot Architecture and Modes

The EcoCollect assistant is designed for **public waste-guidance only** (sorting, preparation, recycling guidance, and pickup booking guidance). It does not access private account records.

### Request Flow

1. `POST /api/chat` accepts a validated chat payload (`messages` array, alternating roles, last message from user, size limits).
2. The server rejects private/sensitive queries (for example payment/transaction/account/order/personal identifier patterns).
3. Standalone greetings, thanks and farewells get a short reply before database access or inference. Other messages are checked against the public active catalog and sanitized topic vocabulary. Unrelated questions get a scope reminder. Both shortcuts return `mode: "conversation"`. Mixed messages such as “Hi, can I recycle glass?” continue to inference.
4. The request is routed by chat mode:
   - **Generative mode:** `prepare()` derives safe topics/keywords/facts from vetted waste-guide content and active category matches; only prepared prompt content is sent to the local model worker. The model output is constrained/validated and combined with grounded context.
   - **Semantic mode:** `semanticQuery()` sanitizes the user question, retrieves the best matching local knowledge passage by embedding similarity, and returns grounded guidance plus relevant active categories.
5. The endpoint returns `{ text, mode }`.

After changing semantic guide passages, rebuild the index with `node semantic-index.mjs` from `server` when MiniLM assets are already present. The Render build below does this automatically. Run `npm test` with those assets present to include the real MiniLM checks for all eight Section 7.1 capabilities.

### MiniLM on Render

Use the `server` root directory and Node 24. Set `CHAT_MODE=semantic` and `CHAT_BACKEND=wasm`. Keep the existing database, authentication and other application settings.

- Build with `npm ci && npm run chat:semantic`. If the build already installs dependencies, append only `&& npm run chat:semantic` and remove any `chat:download` step. The build fetches missing MiniLM assets (including the 22,972,370-byte quantized model), checks the model hash and builds the guide index. These files are ignored by Git.
- Start with `npm start`. No hosted AI credentials or runtime downloads are needed.
- Ask about cardboard and check for `mode: "semantic"` in the response. The worker embeds each sanitized query locally. The server ranks indexed guide passages and adds current active categories. The UI labels this as semantic search. Missing assets or failed inference produce an error.

On local Windows with Node 24, `npm run chat:benchmark` exercised eight requests against the API. Peak RSS was 168 MiB for the server and 201 MiB for the worker (369 MiB summed peaks). This excludes the separate test database. Check Render memory metrics under real load. On a 512 MiB instance, server RSS must be at most 224 MiB when launching MiniLM.

The minimum detected memory limits are 448 MiB for semantic search and 768 MiB for generation. MiniLM also requires 288 MiB remaining after subtracting server RSS before launching its worker. If memory is insufficient, the server returns 503. With no explicit mode, a detected limit below 768 MiB selects semantic search. Higher or unknown limits default to generation.

### Supported Modes

- **`generative`:** local SmolLM2-based generation through an isolated child worker. The worker uses constrained decoding (grounded token selection) over vetted facts/wording options to reduce unsafe or ungrounded responses.
- **`semantic`:** local MiniLM embedding retrieval over a prebuilt index (`server/.models/minilm/index.json`) generated from curated waste-guide content.

### Runtime Backends

- MiniLM uses single-threaded WASM. Generation uses `CHAT_BACKEND=cpu` or `CHAT_BACKEND=wasm` (WASM by default on Windows, CPU elsewhere).
- `CHAT_BACKEND=off` disables local inference.
- The model loader checks runtime/memory constraints before starting inference and returns service-unavailable/busy/timeout-style errors when the local assistant cannot run safely.

## API Overview

Base URL (local default): `http://localhost:5000`

### Public / Platform

- `GET /health` — service and MongoDB health check.
- `GET /api/public` — active categories/areas and public aggregate stats.
- `POST /api/chat` — public waste assistant (rate-limited).

### Authentication (Better Auth)

- `ALL /api/auth/*` — Better Auth handlers (sign-up/sign-in/session/token/social/password flows as configured).

### Profile and Media

- `POST /api/profile/image` — authenticated operator/customer profile image upload.
- `GET /api/requests/:id/photos/:key` — authorized access to private request photos (proof or item image).
- `POST /api/categories/:id/waste-image` — customer upload for category waste image (temporary/private upload record).
- `POST /api/requests/:id/proof` — operator proof photo upload for assigned request.

### Requests and Workflow

- `POST /api/requests` — create pickup request (customer).
- `GET /api/requests` — paginated/filterable/sortable request listing (role-scoped).
- `PATCH /api/requests/:id/status` — workflow status transition (role/transition validated).
- `PATCH /api/requests/:id/assignment` — admin reassignment for eligible requests.
- `POST /api/requests/:id/recycling` — operator recycling record submission.
- `POST /api/requests/:id/checkout` — create/reuse Stripe checkout session (customer owner).
- `POST /api/requests/:id/verify` — verify Stripe checkout and settle payment (customer owner).
- `POST /api/stripe/webhook` — Stripe webhook receiver (raw body + signature verification).

### Catalog and Administration

- `GET/POST/PATCH/DELETE /api/categories` (admin-managed writes; browse access is role-aware)
- `GET/POST/PATCH/DELETE /api/areas`
- `GET/POST/PATCH/DELETE /api/centers`
- `GET/POST/PATCH /api/operators` and operator listing/browse
- `PATCH /api/customers/:id` — admin activation/deactivation

### Records, Notifications, and Analytics

- `GET /api/payments` — scoped payment listing (filters/sort/pagination).
- `GET /api/recycling` — scoped recycling listing.
- `GET /api/notifications` — current user's notifications.
- `PATCH /api/notifications/:id/read` — mark notification as read.
- `GET /api/dashboard` — role-scoped analytics dashboard.

> Browse endpoints support validated pagination, filtering, sorting, and search parameters and return paginated results.

## Security and Privacy Features

- **Transport and browser hardening:** Helmet enabled; CORS restricted to configured client origin with credentials support.
- **Rate limiting:** global API limiter and stricter chat endpoint limiter.
- **Request validation:** Zod schemas for env, payloads, query params, and chat messages; invalid payloads return structured 400 responses.
- **Authentication safeguards:** bearer JWT verification, active session lookup, active-user checks, operator activation checks, and temporary-password replacement enforcement.
- **Authorization safeguards:** role guards and ownership scoping on protected resources/workflows.
- **Protected account fields:** server blocks client-side changes to protected fields (for example `role`, `active`, `mustChangePassword`) through auth update hooks.
- **Private media handling:** waste/proof images can be stored as authenticated Cloudinary assets; private photo access is proxied by the API only after ownership/role checks (no direct public URL leak).
- **Payment integrity:** Stripe webhook signature verification, test-mode/livemode checks, metadata/amount/currency/request-customer matching, and transactional settlement.
- **Operational safety:** Mongo transactions for critical workflow/payment updates, duplicate/conflict handling, bounded JSON body size, and `Cache-Control: no-store` on API responses.
- **Chat privacy controls:** rejects private/personal/payment queries, limits message size/count, strips raw personal context from model prompts, and grounds responses in vetted waste guidance/catalog context.

## Environment Variables

Configure the server using environment variables (see `.env.example`). Do not commit secrets.

| Variable | Purpose |
|---|---|
| `PORT` | HTTP port for the Express server (default `5000`). |
| `DNS_SERVERS` | Optional local DNS override for Atlas SRV resolution (development workaround; ignored in production). |
| `MONGODB_URI` | MongoDB connection string. |
| `BETTER_AUTH_URL` | Better Auth base URL / JWT issuer-audience base. |
| `BETTER_AUTH_SECRET` | Better Auth secret (minimum 32 chars). |
| `CLIENT_ORIGIN` | Allowed frontend origin for CORS/auth trust. |
| `GOOGLE_CLIENT_ID` | Google OAuth client ID. |
| `GOOGLE_CLIENT_SECRET` | Google OAuth client secret. |
| `ADMIN_EMAIL` | Admin account email for seeding/provisioning scripts. |
| `ADMIN_PASSWORD` | Admin account password for seeding/provisioning scripts. |
| `TRUST_PROXY_HOPS` | Express trust-proxy hop count (for deployments behind proxies). |
| `STRIPE_SECRET_KEY` | Stripe test secret key (enables checkout when configured). |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook signing secret. |
| `CHAT_MODE` | `generative` or `semantic`. Defaults depend on detected memory. |
| `CHAT_BACKEND` | Local AI backend: `cpu`, `wasm`, or `off` (runtime defaults may apply). |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name for image uploads/delivery. |
| `CLOUDINARY_API_KEY` | Cloudinary API key. |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret. |

## Testing and Local Development

### Install and Run

```bash
npm ci
npm run dev
```

For a non-watch run:

```bash
npm start
```

### Useful Scripts

- `npm run dev` — start with file watch
- `npm start` — start server
- `npm test` — run all tests (`node --test`)
- `npm run seed` — seed sample data
- `npm run seed:admin` — seed/provision admin account
- `npm run chat:download` — download generative model assets
- `npm run chat:semantic` — download semantic model assets and build semantic index
- `npm run chat:smoke` — smoke test chat runtime
- `npm run chat:benchmark` — benchmark chat runtime

### Test Coverage Focus

- API integration tests for authentication/authorization, request lifecycle, payments/webhook settlement behavior, uploads, browsing/filtering/pagination, notifications, and dashboard analytics.
- Chat tests for prompt grounding/privacy constraints, semantic query sanitization, and local model worker lifecycle behavior.

### Local Test Environment Note (Windows / limited disk)

API tests use `mongodb-memory-server-core` and may download MongoDB binaries on first run. If disk space is constrained, set a dedicated download/temp location before running tests (PowerShell example):

```powershell
$env:MONGOMS_PREFER_GLOBAL_PATH = "false"
$env:MONGOMS_DOWNLOAD_DIR = "E:\MongoDB-Test"
$env:TEMP = "E:\MongoDB-Test\Temp"
$env:TMP = "E:\MongoDB-Test\Temp"
npm test
```

## Deployment Notes

- **Runtime:** designed for Node.js 24.x (see `package.json` engines).
- **Startup:** `npm start` runs `node index.mjs`; the app listens when executed directly outside Vercel.
- **Proxying:** set `TRUST_PROXY_HOPS` appropriately when deployed behind a reverse proxy/load balancer.
- **Origins/HTTPS:** configure `CLIENT_ORIGIN` and `BETTER_AUTH_URL` to real deployment URLs; production origin validation expects HTTPS origins.
- **Database:** `MONGODB_URI` must point to a reachable MongoDB deployment; startup also creates required indexes.
- **Stripe:** use Stripe test keys/secrets for the built-in test checkout flow and configure the webhook endpoint to `POST /api/stripe/webhook`.
- **Cloudinary:** required for category/operator/customer/proof image upload flows.
- **Local AI model assets:** generative/semantic chat modes require downloaded local model assets in `server/.models/` (and a semantic index for semantic mode). Use `CHAT_BACKEND=off` on memory-constrained hosts where local inference is not feasible.
- **Memory constraints:** generative mode requires substantially more memory than semantic retrieval; the runtime performs safety checks and may reject inference on constrained hosts.

## Project Structure (Server)

- `index.mjs` — app bootstrap, middleware, health check, auth mounting, error handling
- `api.mjs` — authenticated API router and admin/catalog/browse endpoints
- `auth.mjs` — Better Auth config, env validation, JWT auth middleware, role/account provisioning
- `workflow.mjs` — request lifecycle, assignment, recycling workflow
- `stripe.mjs` — checkout creation/verification and Stripe webhook settlement
- `analytics.mjs` — role-scoped dashboard aggregations
- `services.mjs` — public endpoints, chat endpoint, uploads/image delivery
- `waste-guide.mjs` / `grounding.mjs` / `semantic-guide.mjs` — chat grounding and retrieval logic
- `local-chat.mjs`, `chat-worker.mjs`, `semantic-worker.mjs` — local model runtime/workers
- `models.mjs`, `domain.mjs`, `payment-status.mjs` — data models and domain rules
- `*.test.mjs` — automated tests
