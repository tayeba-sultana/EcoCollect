# EcoCollect

EcoCollect is a waste collection and recycling web application. Customers request doorstep pickups and track collection, payment and recycling. Operators handle assigned pickups and record measured and processed weights. Administrators manage the service catalog, coverage, operators and reports.

## Project links

| Resource | Link |
| --- | --- |
| Live website | Not recorded in this repository |
| Live API | Not recorded in this repository |
| API health check | `<live API origin>/health` after the deployment URL is known |

Set the client’s `NEXT_PUBLIC_API_URL` to the API origin. The client proxies `/api` to the Express service. The server uses the browser-facing client origin for `CLIENT_ORIGIN` and `BETTER_AUTH_URL`.

## Roles and features

- **Customer** — register or sign in, browse active categories and service areas, submit a multi-category pickup request, track status and timeline, pay through Stripe Checkout, and view processing details.
- **Operator** — replace the temporary password on first sign-in, manage assigned pickups, schedule and confirm collection, record measured weights and notes, upload proof, and record recycled and discarded quantities after verified payment.
- **Admin** — review reports, manage categories, service areas, recycling centers and operators, assign or reassign eligible pickups, and review payments and recycling records.

Public pages include service information, active waste categories, FAQ and account links. A local recycling assistant supports either constrained SmolLM2 generation or MiniLM semantic retrieval, depending on server configuration.

## Four assignment challenges

1. **Advanced MongoDB aggregation** — seven dashboard reports, including collection totals by category and area, monthly collections and revenue, processing totals, center performance and request status counts.
2. **Advanced search, sorting, filtering and pagination** — server-side browse queries for administrative, operator and customer record pages.
3. **Local AI waste assistant** — server-side generative and semantic modes, with no hosted AI credentials. The semantic mode is intended for memory-constrained hosts.
4. **Secure collection and payment workflow** — role and ownership checks, request lifecycle rules, weight reconciliation and external Stripe settlement verification.

## Technology

- Next.js 16, React 19, TypeScript, Tailwind CSS, DaisyUI, SWR and Recharts
- Node.js 24, Express 5, MongoDB and Mongoose
- Better Auth sessions and signed JWTs
- Stripe Checkout and webhooks
- Cloudinary and Sharp for uploaded images
- Transformers.js, ONNX Runtime WebAssembly, MiniLM embeddings and SmolLM2 local inference
- Node test runner and MongoDB Memory Server for backend tests

## Local development

The client and server are separate npm projects. See [client setup](client/README.md) and [server setup, API, workflow and testing](server/README.md). The server requires a MongoDB replica set for transaction-backed workflows.

Client development uses Next.js on port 3000. The Express API defaults to port 5000. Use the sample environment files as variable-name references and supply your own local configuration. Never commit credentials or database URLs.

## Verification and deployment status

The repository includes backend integration tests that use an isolated temporary MongoDB replica set, test-only Stripe mocks and mocked Cloudinary uploads. This verifies application behavior in the test environment. It does not demonstrate a real charge or settlement against a deployed Stripe configuration.

For Render, set `CHAT_MODE=semantic` and `CHAT_BACKEND=wasm`. Prepare MiniLM during the server build. See the [build instructions and local memory measurements](server/README.md#minilm-on-render). Live Render memory use remains unverified.

No deployed website or API origin is recorded in the checked-in project files. Add the actual deployment links once they are confirmed. No demo passwords or secrets belong in this README.
