# SecureCommerce release regression checklist

Run this against a dedicated local/demo database only. Never run destructive checks against the live Railway database.

## Environment and startup

- [ ] Start the supplied Docker Compose stack; verify MongoDB replica-set health, Redis health, backend `/health`, and frontend load.
- [ ] Sign in to the local admin account; change the initial password before any public exposure.
- [ ] Disconnect Redis in a local test environment: catalogue browsing should continue, health should report Redis disconnected, and token revocation checks should fail closed.
- [ ] Stop MongoDB in a local test environment: public health should report degraded; admin dependency health should report MongoDB/event persistence degraded.

## Customer workflows

- [ ] Register, log in, refresh the page, and log out; verify a revoked token cannot be reused.
- [ ] Add a product to cart, update/remove it, and verify the cart total.
- [ ] Place an order with subtotal at or below ₹500; verify ₹50 shipping and correct total.
- [ ] Place an order above ₹500; verify free shipping and correct total.
- [ ] Verify the order is `pending` until its seller accepts it.
- [ ] Generate an invoice link; verify the link expires and the invoice can be printed/saved as PDF.
- [ ] Cancel a pending/confirmed order; verify stock is restored once and both catalogue/detail pages reflect it.
- [ ] Attempt to cancel the same order again; verify stock does not increase a second time.
- [ ] Attempt to cancel a delivered order; verify the API rejects it.

## Inventory concurrency

- [ ] Set one product to stock `1` in the demo DB.
- [ ] Use two independent customer accounts/sessions to attempt checkout of that last unit at nearly the same time.
- [ ] Verify only one order commits, the other receives an insufficient-stock response, and stock never becomes negative.
- [ ] Force a checkout failure after a stock reservation in a test branch; verify the MongoDB transaction rolls back stock, order and cart changes.

## Seller and admin authorization

- [ ] Customer token cannot access `/api/seller/products`, `/api/seller/orders`, or seller status updates.
- [ ] Seller A cannot view/update Seller B's products or orders.
- [ ] Mixed-seller orders are not exposed to an individual seller because the current model has a single order-level status.
- [ ] Seller can add, edit and soft-delete only their own products; historical orders remain readable.
- [ ] Customer token cannot read another customer's orders or generate another customer's invoice.
- [ ] Non-admin tokens cannot access admin dashboard/security endpoints.
- [ ] Admin can change account status and reset passwords; suspended accounts cannot continue using existing JWTs.

## Monitoring centre

- [ ] Generate failed logins and verify `AUTH_LOGIN_FAILURE` events appear.
- [ ] Generate five failed logins from one IP in ten minutes; verify the `AUTH_FAILURE_BURST` alert appears.
- [ ] Generate repeated failures followed by a successful login; verify the correlated suspicious-activity signal.
- [ ] Sign in from a second test IP within 30 minutes; verify the low-confidence session source-change signal.
- [ ] Exceed the API rate limit in a local test; verify `RATE_LIMIT_HIT` is recorded.
- [ ] Add a reserved test IP to the internal blocklist; verify requests from that IP are denied; remove it and verify access is restored.
- [ ] Verify admin and seller actions are recorded in the audit timeline.
- [ ] Export CSV and open it in a spreadsheet; verify formula-like values are safely escaped.
- [ ] Use Export PDF and choose Save as PDF in the browser print dialog.
- [ ] Verify health shows API, MongoDB, Redis, event persistence and blocklist status.

## Performance and frontend

- [ ] Run `npm run benchmark:products` against the local API and save the output.
- [ ] Run the same benchmark against the unmodified baseline branch under the same database/network conditions for a meaningful before/after comparison.
- [ ] Verify catalogue pagination, debounced search, loading skeletons, lazy-loaded images and fallback images.
- [ ] Verify stock changes appear after a cancellation/order without a long stale cache window.
- [ ] Test mobile and desktop layouts for storefront, seller screens and Security Centre.

## Build and automated checks

- [ ] `cd backend && npm ci && npm test`
- [ ] `cd frontend && npm ci && npm run build && npm run lint`
- [ ] Review logs for secrets, raw JWTs, passwords, payment details or full invoice tokens.
- [ ] Confirm `.env` files, `node_modules`, logs, uploads and build output are not committed.
