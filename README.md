# SecureCommerce — Full-Stack E-Commerce & Application Security Monitoring

A React + Node/Express e-commerce application with an additional admin-only Application Security Centre. The monitoring module reuses the application's existing authentication and security logging controls, adds MongoDB-backed event history, and raises a rule-based alert for repeated login failures.

## What's included

- Existing buyer, seller and admin e-commerce workflows.
- Existing JWT authentication, password hashing, Redis-backed brute-force protection, rate limiting, Helmet security headers, request IDs, input validation/sanitization and token revocation remain in place.
- **Application Security Centre** at `/admin/security` (admin-only): 24-hour event summary, severity filters, recent event timeline, top source IPs and periodic refresh.
- **Detection rule `AUTH_FAILURE_BURST`:** five or more authentication failures from the same IP in ten minutes create a CRITICAL suspicious-activity event. The existing Redis lockout remains the control that blocks further login attempts; the new rule is for monitoring/triage.
- Security events are stored in MongoDB (`SecurityEvent` collection) with a 90-day TTL retention index and continue to be written to `backend/logs/security.log` for local inspection. Routine HTTP request logs are not duplicated into MongoDB.
- Order status updates are restricted to sellers who own every product in the order, and seller fulfilment transitions are constrained. Buyers use the dedicated cancel-order endpoint.
- CORS now uses an explicit allow-list rather than allowing every website origin.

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

You need Node.js 20+, MongoDB and Redis. Create `backend/.env` with at least:

```env
NODE_ENV=development
PORT=5000
MONGODB_URI=mongodb://127.0.0.1:27017/ecommerce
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

Customers can generate a signed invoice link from My Orders. The invoice page is print-friendly and can be saved as a PDF from the browser. Signed links expire after 30 days. Optional SMS delivery uses Twilio; configure these variables in the backend hosting environment (Railway), not Vercel: `BACKEND_PUBLIC_URL`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and either `TWILIO_FROM` or `TWILIO_MESSAGING_SERVICE_SID`. Use a Twilio sender/messaging service enabled for the destination country and comply with applicable messaging and consent rules. Without these credentials, invoice links still generate and can be opened manually.
