/**
 * Lightweight catalogue API benchmark. Run with the backend already started.
 * Example: API_BASE_URL=http://localhost:5000/api/products ITERATIONS=30 npm run benchmark:products
 */
const baseUrl = process.env.API_BASE_URL || 'http://localhost:5000/api/products';
const iterations = Math.min(200, Math.max(5, Number.parseInt(process.env.ITERATIONS, 10) || 30));
const warmups = 3;

async function sample() {
  const started = performance.now();
  const response = await fetch(`${baseUrl}?page=1&limit=24`);
  const elapsedMs = performance.now() - started;
  if (!response.ok) throw new Error(`Catalogue API returned HTTP ${response.status}`);
  const data = await response.json();
  return { elapsedMs, records: Array.isArray(data) ? data.length : 0 };
}

function percentile(values, p) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

for (let i = 0; i < warmups; i += 1) await sample();
const results = [];
for (let i = 0; i < iterations; i += 1) results.push(await sample());
const timings = results.map((item) => item.elapsedMs);
const avg = timings.reduce((sum, value) => sum + value, 0) / timings.length;
const summary = {
  endpoint: baseUrl,
  iterations,
  recordsPerResponse: results.at(-1)?.records ?? 0,
  averageMs: Number(avg.toFixed(2)),
  medianMs: Number(percentile(timings, 50).toFixed(2)),
  p95Ms: Number(percentile(timings, 95).toFixed(2)),
  minMs: Number(Math.min(...timings).toFixed(2)),
  maxMs: Number(Math.max(...timings).toFixed(2)),
  measuredAt: new Date().toISOString(),
};
console.log(JSON.stringify(summary, null, 2));
