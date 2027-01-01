# EcoCollect client

The client is the customer, operator and administrator web interface for EcoCollect. It uses Next.js 16, React 19, TypeScript, Tailwind CSS, DaisyUI, SWR, Recharts and Lucide icons.

## Live links

- Website: not recorded in this repository.
- API: not recorded in this repository. Configure its origin through `NEXT_PUBLIC_API_URL`.

The Next.js rewrite proxies `/api/*` requests to the Express API. Set `NEXT_PUBLIC_API_URL` to the API origin without a trailing slash or `/api`. The default local origin is `http://localhost:5000`.

## Application features

- Public home, service information, waste categories, FAQ, privacy and terms pages.
- Customer registration and sign-in, profile, pickup request form, request timeline and Stripe Checkout flow.
- Operator workspace for assigned requests, collection details and recycling records.
- Admin dashboards and management for categories, areas, centers and operators, with reports, payments and recycling records.
- Responsive shared navigation, role-aware dashboards and protected workspaces.
- Shared search, filters, sorting and pagination for supported record pages.
- A chatbot interface for recycling and collection guidance. The server can return constrained generated advice or semantic retrieval. The interface identifies the response mode.

The UI does not mark a payment successful from a browser redirect. It displays the result returned by the server after Stripe verification.

## Roles

| Role | Main client areas |
| --- | --- |
| Customer | Dashboard, pickup requests, request details, payments and profile |
| Operator | Dashboard, assigned requests, request details, recycling and profile |
| Admin | Dashboard, requests, categories, service areas, centers, operators, payments and recycling |

Server-side role, session and ownership checks remain authoritative. Hiding a link or page in the client is not an authorization control.

## Local setup

Use Node.js 24, install the server dependencies and configure its environment as described in [server/README.md](../server/README.md). Then:

```powershell
Set-Location client
npm.cmd ci
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm.cmd run dev
```

The local client runs at [http://localhost:3000](http://localhost:3000). The example environment file points to the API at `http://localhost:5000`. Use your own local values and never commit credentials.

## Checks

```powershell
npm.cmd exec tsc -- --noEmit
npm.cmd run lint
```

The production build is `npm.cmd run build`. It also checks production compilation and should be run from the client directory when requested.

## Deployment

No verified live client URL is stored in this repository. The Next.js app can be deployed to a supported Next.js host. Set `NEXT_PUBLIC_API_URL` to the deployed Express origin and rebuild the client after changing it. Set server `CLIENT_ORIGIN` and `BETTER_AUTH_URL` to the browser-facing site origin. See the server README for API deployment and environment coordination.

## Assignment challenges

1. MongoDB aggregation reports and role-specific dashboard statistics.
2. Server-side search, sorting, combined filtering and pagination.
3. Local AI recycling assistant with generative and semantic modes.
4. Secure request lifecycle and payment verification.

## Verification limits

Client type checking and ESLint can verify source-level issues. Backend integration tests cover the API using isolated test databases and mocks. They do not verify a live Stripe charge, production account credentials, deployed AI resource limits or an actual production deployment. No live deployment link or demo password is documented here.
