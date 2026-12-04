# SecureCommerce — Full-Stack E-Commerce & Application Security Monitoring

A React + Node/Express e-commerce application with an additional admin-only Application Security Centre. The monitoring module reuses the application's authentication and security logging controls and adds MongoDB-backed audit history, correlated login signals, IP reputation scoring, an administrator-managed IP blocklist, CSV/PDF report export and dependency health status.

## What's included

- Existing buyer, seller and admin e-commerce workflows.
- Existing JWT authentication, password hashing, Redis-backed brute-force protection, rate limiting, Helmet security headers, request IDs, input validation/sanitization and token revocation remain in place.
- **Application Security Centre** at `/admin/security` (admin-only): 24-hour event summary, severity filters, event timeline, IP risk signals, an internal IP blocklist, CSV export, print-to-PDF report and API/MongoDB/Redis health status.
- **Detection rules:** repeated login failures from one IP, a successful login after repeated failures, and rapid source-IP changes for an account. These create analyst signals; the existing Redis lockout and internal blocklist enforce access controls. IP risk scores are heuristics, not proof of malicious activity.
- Security events are stored in MongoDB (`SecurityEvent` collection) with a 90-day TTL retention index and continue to be written to `backend/logs/security.log` for local inspection. Routine HTTP request logs are not duplicated into MongoDB.
- Checkout, stock reservation, order creation and cart clearing are committed in one MongoDB transaction; conditional stock decrements prevent overselling. Cancellation restores stock in the same transaction as the status change, exactly once.
- Product listing reads are paginated and avoid long-lived inventory caching; cache invalidation is performed after writes. Seller endpoints are role-gated server-side, and sellers see only orders containing exclusively their own products. Product removal is a soft archive so order history remains intact.
- Order status updates are restricted to sellers who own every product in the order, and seller fulfilment transitions are constrained. Buyers use the dedicated cancel-order endpoint.
- CORS now uses an explicit allow-list rather than allowing every website origin.

### The seven monitoring capabilities

1. Brute-force and login-anomaly detection.
2. Administrator and seller audit trails.
3. API-abuse and rate-limit monitoring.
4. Rule-based IP reputation scoring and an internal exact-IP blocklist.
5. Session and account-takeover signals, including correlated failed-then-successful login and rapid source-IP change alerts.
6. Security event reports with CSV download and browser print-to-PDF.
7. System health and monitoring-service status for API, MongoDB, Redis, event persistence, local audit logging and IP blocklist availability.

The intentionally excluded SQLi/XSS/path-traversal detection module and incident-management workflow are not part of this release.

## Fastest local run (Docker Desktop)

Requirements: Docker Desktop (Windows/macOS) or Docker Engine + Docker Compose (Linux). No MongoDB, Redis, Node.js or npm installation is needed on your machine.

1. Extract this ZIP.
2. On Windows, double-click `START_LOCAL.bat`. On macOS/Linux, run `./start-local.sh` from the project folder.
3. Wait for the images to build and containers to start, then open:
   - Storefront: <http://localhost:8080>
   - Admin login: <http://localhost:8080/admin/login>
   - Backend health: <http://localhost:5000/health>

Local demo admin (development only):
- Email: `admin@example.local`
- Password: `LocalAdmin123!ChangeThis`

The admin account is created automatically on the first Docker start. Change the password before exposing the application publicly. The local MongoDB data is stored in a Docker volume and survives normal restarts.

To stop: `docker compose down` (keeps database data). To stop and erase the local database: `docker compose down -v`.

## Demo the security centre for your viva

1. Start the application and sign in as the admin above.
2. Open **Open Security Centre** from the admin dashboard, or visit `/admin/security`.
3. Register a test buyer account using the storefront.
4. Submit at least five incorrect login attempts from the same browser/network IP within ten minutes to trigger the suspicious-activity alert. Continue up to 15 failures to demonstrate the existing Redis lockout as well (the app's configured login lockout threshold).
5. Return to the Security Centre and refresh/wait up to 15 seconds. You should see authentication failures, a `SUSPICIOUS_ACTIVITY` CRITICAL event (rule `AUTH_FAILURE_BURST`) and, when the existing Redis threshold is reached, a `BRUTE_FORCE_BLOCKED` event.
6. Explain the distinction: the detector creates an analyst alert; the existing Redis brute-force middleware enforces the lockout.

Note: the burst detector's short rolling counter is in process memory. The resulting alert and all logged events are persisted in MongoDB; after a backend restart, the in-memory pre-alert count starts over.

## Run without Docker (optional)

You need Node.js 20+, MongoDB configured as a single-node replica set (`rs0`) and Redis. Transactions require a replica set; the supplied Docker Compose stack configures this automatically. For a manually installed local MongoDB, start `mongod --replSet rs0 --bind_ip_all`, then run `mongosh --eval "rs.initiate({_id:'rs0',members:[{_id:0,host:'127.0.0.1:27017'}]})"`. Create `backend/.env` with at least:

```env
NODE_ENV=development
PORT=5000
MONGODB_URI=mongodb://127.0.0.1:27017/ecommerce?replicaSet=rs0
REDIS_HOST=127.0.0.1
REDIS_PORT=6379
JWT_SECRET=replace-with-a-long-random-secret
FRONTEND_URL=http://localhost:3000
ADMIN_NAME=SecureCommerce Administrator
ADMIN_EMAIL=admin@example.local
ADMIN_PASSWORD=LocalAdmin123!ChangeThis
```

Then run in separate terminals:

```bash
cd backend
npm ci
node create-admin.js
npm start
```

```bash
cd frontend
npm ci
# Create frontend/.env.local with VITE_API_URL=http://localhost:5000/api
npm run dev
```

Open <http://localhost:3000>.

## Push to GitHub / public deployment

Pushing the source to GitHub stores the code; GitHub by itself does **not** host this Node + MongoDB + Redis application as a running service. The included Docker setup is the ready-to-run local option. For a public deployment, use a frontend host (for example Vercel), a Node-capable backend host, MongoDB Atlas and a managed Redis service. Configure these environment variables in the hosting dashboards—never commit real secrets:

Backend:
- `NODE_ENV=production`
- `PORT` (provided by the host)
- `MONGODB_URI` (MongoDB Atlas connection string)
- `REDIS_HOST`, `REDIS_PORT`, `REDIS_USERNAME`, `REDIS_PASSWORD` (managed Redis credentials)
- `JWT_SECRET` (long, random secret; use a secret manager)
- `FRONTEND_URL` (exact deployed frontend origin; comma-separate additional trusted origins)
- `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` (strong initial admin credentials)
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` if image upload is enabled

Frontend build variable:
- `VITE_API_URL=https://YOUR-BACKEND-HOST/api`

Deploy the backend first, set its exact frontend origin in `FRONTEND_URL`, then deploy the frontend with `VITE_API_URL`. Run `node create-admin.js` once as a backend release/startup task after the database is reachable. Use HTTPS, rotate the initial admin password, and do not use the local Docker credentials in production.

## Verification and performance checks

A release regression checklist is provided at `docs/REGRESSION_CHECKLIST.md`. It covers customer/seller/admin workflows, stock concurrency, access control, monitoring and dependency failure cases. After starting the local stack, run `cd backend && npm run benchmark:products` to measure catalogue API average, median and p95 latency. For a valid before/after comparison, run the same script against the baseline commit with the same data volume, machine and network conditions; no benchmark numbers are claimed in this repository because those conditions must be measured in your environment.

## Project layout

- `backend/` — Express API, MongoDB models, Redis controls, audit logger and admin APIs.
- `frontend/` — React/Vite storefront and admin interface.
- `docker-compose.yml` — local MongoDB + Redis + backend + frontend stack.
- `START_LOCAL.bat` / `start-local.sh` — one-command local startup helpers.


## Existing production data safety

- The application connects to the MongoDB database named in `MONGODB_URI`; do not run seed/reset scripts against production.
- `backend/create-admin.js` is idempotent for the configured email: it leaves an existing admin unchanged. Run it only if you intentionally need to provision that admin and have verified the target database.
- Redis is an ephemeral supporting service in this project. Recreating it does not recreate or delete MongoDB collections; cached/recent activity and old Redis lockout/blacklist entries are not restored.
- Keep `.env` files and all provider credentials out of Git. Configure secrets in the hosting dashboard.
- Before production rollout, confirm MongoDB Atlas backups/snapshots and verify the exact `MONGODB_URI` database name.


## Order totals and invoice delivery

New orders store `subtotal`, `shippingFee`, `totalPrice`, and `paymentMethod` separately. Shipping follows the storefront rule: ₹50 when the product subtotal is ₹500 or less, and free shipping above ₹500. The backend recalculates these values from current product prices; it does not trust a browser-submitted total.

Customers can generate a signed invoice link from My Orders. The invoice page is print-friendly and can be saved as a PDF from the browser. Signed links expire after 30 days. Automated SMS delivery is intentionally not included in this release and is documented as future scope. Set `BACKEND_PUBLIC_URL` in the backend hosting environment (Railway) so generated invoice links use the public backend domain.

## Demo database and sample accounts

A repeatable demo dataset is included in `backend/scripts/seed-demo-data.js`. It creates:

- 10 sample products across Electronics, Fashion, Home and Lifestyle
- 4 customer accounts
- 2 seller accounts, with products assigned to the correct seller
- 1 demo administrator
- 6 orders across pending, confirmed, shipped, delivered and cancelled states
- 30 clearly labelled sample security-monitoring events, including authentication failures, brute-force blocks, rate-limit events, access denials and audit activity
- 1 sample blocklist entry using a reserved TEST-NET address, so the blocklist UI is populated without blocking a real public IP

**The seeder resets collections in its target database, including the demo IP blocklist. It is deliberately guarded:** the MongoDB database name must contain `demo`, `NODE_ENV` must not be `production`, and `DEMO_SEED_CONFIRM=YES` must be supplied. Point `MONGODB_URI` at a separate demo database (for example `securecommerce_demo`) before running it. Do not use the production Railway URI or your live database.

Example from the `backend` directory (use your own demo-only MongoDB URI):

```bash
MONGODB_URI='mongodb+srv://<user>:<password>@<cluster>/securecommerce_demo?retryWrites=true&w=majority' \
NODE_ENV=development DEMO_SEED_CONFIRM=YES \
DEMO_ACCOUNT_PASSWORD='Choose-A-Unique-Demo-Password' npm run seed:demo
```

For a local Docker demo, run the seeder inside the backend container against a separate database in the local MongoDB volume:

```bash
docker compose exec \
  -e MONGODB_URI='mongodb://mongo:27017/securecommerce_demo?replicaSet=rs0' \
  -e NODE_ENV=development \
  -e DEMO_SEED_CONFIRM=YES \
  -e DEMO_ACCOUNT_PASSWORD='Choose-A-Unique-Demo-Password' \
  backend npm run seed:demo
```

After seeding, change the backend `MONGODB_URI` in `docker-compose.yml` from the local `ecommerce` database to `securecommerce_demo`, then run `docker compose up -d backend`. This switches only the local demo app to the seeded database; the original production database is not involved.

All seeded accounts use the value of `DEMO_ACCOUNT_PASSWORD` (minimum 12 characters). If omitted, the script uses `DemoAccess@2026` for local demonstration only. Change it before sharing a demo environment. Never point the seeder at the production Railway URI. Use a separate GitHub demo repository, separate backend/frontend deployments and a separate `securecommerce_demo` database.

Demo customer logins use phone numbers `9000000001` through `9000000004`. Demo seller logins use `aarav.seller@example.com` and `mira.seller@example.com`. The demo admin login uses `admin.demo@example.com`. Sample security records are prefixed `[DEMO DATA]` and carry `meta.demoData=true`; they are illustrative records, not evidence of real attacks.

## Security and operational notes

- MongoDB transactions require a replica set. Docker Compose starts a local single-node `rs0`; MongoDB Atlas deployments already provide replica-set transaction support.
- Set `TRUST_PROXY_HOPS` only to the exact number of trusted reverse proxies in front of the backend (for example, one known hosting proxy). Incorrect proxy trust can allow IP spoofing and weaken rate limiting/IP blocks.
- If Redis is unavailable, token revocation checks fail closed and logout reports a temporary service error rather than claiming the session was revoked. Redis-backed caching is optional and fails gracefully.
- The public `/health` endpoint returns only generic status. Detailed dependency status is available only through the admin-protected Security Centre API.
- The blocklist currently matches exact IPv4/IPv6 addresses, not CIDR ranges. Reputation scores are explainable rule-based signals and must be reviewed by an administrator.
- The PDF report uses the browser print dialog (choose Save as PDF); CSV export downloads the bounded event report.

## Future scope

Automated invoice delivery by SMS is not included in this release. Customers can still generate a signed invoice link and print/save the invoice as a PDF. SMS gateway integration can be added as a future enhancement after selecting a provider and completing the required sender registration and consent setup.
