# SecureCommerce release candidate notes

## Commerce correctness and reliability

- Checkout now reserves stock conditionally and creates the order/clears the cart in one MongoDB transaction.
- Cancellation changes the order state and restores stock in one transaction; only pending/confirmed orders can be cancelled, preventing post-dispatch stock restoration.
- Seller fulfilment updates use conditional status writes to avoid competing transitions.
- Order subtotal, shipping and total are calculated server-side from current database prices.
- Seller routes are role-gated; seller order views include only orders whose entire item set belongs to that seller.
- Seller product deletion is a soft archive, preserving product references in order history.
- Customer account active state is now persisted in the User schema so admin suspension works.

## Catalogue performance and freshness

- Product listing supports bounded pagination and returns exposed pagination headers.
- Product listing/detail reads do not use long-lived inventory caches.
- Search is debounced in the UI, paginated and briefly cached; product/order writes invalidate search caches.
- Product and order indexes support catalogue sorting, seller lookup, order history and seller order lookup.
- Product images use lazy loading; catalogue loading skeletons and fallbacks are retained.
- A repeatable API benchmark script reports average, median and p95 latency. A valid baseline comparison must use the same data, machine and network conditions.

## Application Security Centre — exactly seven capabilities

1. Brute-force and login-anomaly detection.
2. Admin and seller audit trails.
3. API abuse and rate-limit monitoring.
4. Rule-based IP reputation and an exact-IP internal blocklist.
5. Session/account-takeover signals (failed-then-successful login and rapid source-IP changes).
6. CSV event export and browser print-to-PDF.
7. API, MongoDB, Redis, event-persistence, local-audit-log and blocklist health.

The excluded SQLi/XSS/path-traversal detection module and incident-management workflow have not been added.

## Demo data and deployment safety

- A guarded `seed:demo` script populates a separate database whose name must contain `demo`.
- The seeder requires `NODE_ENV` not set to production and `DEMO_SEED_CONFIRM=YES`; it resets only the guarded target database collections.
- Demo records are labelled and use reserved TEST-NET IP addresses.
- SMS invoice delivery remains out of scope; signed invoice links and print/save as PDF remain available.

## Verification status

- Backend JavaScript syntax checks: passed.
- Frontend JSX/JavaScript parse checks: passed.
- Docker Compose YAML and package manifest parsing: passed.
- Full `npm ci`, frontend production build, Jest integration suite and live MongoDB transaction/concurrency tests: not run in this environment because package installation could not complete from the npm registry and no local Docker/MongoDB runtime is available. Follow `docs/REGRESSION_CHECKLIST.md` before treating this candidate as production-ready.
