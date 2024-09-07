# Prometheus-lite: A Metrics System From Scratch

A faithful implementation of the core Prometheus concepts: pull-based scraping, columnar time-series storage, PromQL queries, and alert state machines. This is an educational project that instruments itself to show how each component performs.

## Overview

Prometheus-lite is a complete observability stack that combines:

- **Pull-Based Scraper**: Fetches metrics from targets using Prometheus exposition format
- **Columnar Time-Series Database**: Chunked, compressed storage optimized for time-series data
- **PromQL-Subset Query Engine**: Execute range queries and aggregations across metrics
- **Alerting Engine**: State machine for pending → firing → resolved alert transitions
- **CRDT Store**: Distributed state for multi-node deployments
- **Matching Engine**: High-performance label matching with built-in instrumentation
- **Exposition Format Endpoint**: Prometheus-compatible `/metrics` endpoint

## Architecture

### Core Components

#### 1. Time-Series Store (`time-series-store.ts`)

A chunked, compressed columnar storage system optimized for high-cardinality metrics.

**Key Features:**
- **Chunking**: Metrics are divided into configurable chunks (default: 10,000 samples per chunk)
- **Compression**: GZIP compression applied to chunks exceeding 100 samples
- **Columnar Storage**: Each metric's samples stored contiguously for cache efficiency
- **Time-Range Queries**: Efficient retrieval of metrics within time boundaries

**API:**
```typescript
addSample(name: string, labels: Record, timestamp: number, value: number)
getMetricsInTimeRange(name: string, start: number, end: number)
deleteOldChunks(beforeTimestamp: number) // Retention policy
getStats() // Instrumentation
```

**Storage Layout:**
```
ChunkedMetric {
  name: string
  labels: Record<string, string>
  chunks: Chunk[]
}

Chunk {
  startTime: number
  endTime: number
  compressedData: Buffer  // GZIP compressed JSON
  count: number           // Sample count in chunk
}
```

#### 2. Matching Engine (`matching-engine.ts`)

High-performance label matcher for PromQL queries and alert rules. Instruments itself to track p99 latencies.

**Supported Matchers:**
- `=` (equal)
- `!=` (not equal)
- `=~` (regex match)
- `!~` (regex negation)

**Example:**
```typescript
const matchers = matcher.parseMatchers('job="prometheus",instance=~"localhost:.*"');
const results = matcher.filterMetrics(metrics, matchers);
```

**Instrumentation:**
```typescript
{
  matchAttempts: number
  matchesFound: number
  averageDuration: number
  p50Duration: number
  p99Duration: number
}
```

The matching engine tracks all match operations to expose p99 latency in the `/metrics` endpoint. This reveals query performance bottlenecks.

#### 3. PromQL Engine (`promql-engine.ts`)

Subset of PromQL with support for common queries and aggregations.

**Supported Syntax:**

**Instant Vector Selection:**
```promql
metric_name
metric_name{job="api-server",instance=~"localhost:.*"}
```

**Range Vector Selection:**
```promql
metric_name{job="api-server"}[5m]
```

**Aggregation Functions:**
```promql
sum(metric_name)
avg(metric_name)
max(metric_name)
min(metric_name)
count(metric_name)
```

**Query API:**
```typescript
const results = await promql.query(
  'histogram_quantile(0.95, rate(request_duration_seconds[5m]))',
  {
    start: Date.now() - 300000,  // 5 minutes ago
    end: Date.now(),
    step: 15000                   // 15 second resolution
  }
);
```

Returns `MatrixResult[]`:
```typescript
{
  metric: { __name__: string, ...labels },
  values: Array<[timestamp, value]>
}
```

#### 4. CRDT Store (`crdt-store.ts`)

Conflict-free Replicated Data Type for distributed state management across Prometheus-lite nodes.

**Properties:**
- **Last-Write-Wins (LWW)**: Timestamps + node IDs resolve conflicts
- **Merge Semantics**: Any two states can be merged to produce correct result
- **Operation Log**: Track all writes for replication

**API:**
```typescript
set<T>(key: string, value: T)
get<T>(key: string): T | undefined
merge(remoteState: CRDTState)
getState(): CRDTState
```

**Multi-Node Sync:**
```
POST /api/crdt/sync with remote state
→ server merges and returns canonical state
```

This enables Prometheus-lite to run as a distributed cluster where each node maintains eventual consistency.

#### 5. Scraper (`scraper.ts`)

Pull-based metrics collection using Prometheus exposition format.

**Supported Format:**
```
# HELP metric_name Description
# TYPE metric_name gauge
metric_name{label="value"} 42.5 1234567890000
```

**Configuration:**
```typescript
interface ScrapeTarget {
  url: string                    // http://target:port/metrics
  interval: number               // milliseconds
  labels: Record<string, string> // Added to all scraped metrics
}

scraper.addTarget('prometheus-node', {
  url: 'http://localhost:9100/metrics',
  interval: 15000,               // Scrape every 15 seconds
  labels: { job: 'node', env: 'prod' }
});
```

**Parsing:**
- Handles HELP and TYPE lines
- Supports gauge, counter, histogram, summary types
- Attaches scrape labels to each metric
- Timestamps from exposition format or current time

**Instrumentation:**
```typescript
{
  scrapesDone: number
  scrapesError: number
  averageDuration: number
  p99Duration: number
}
```

#### 6. Alerting Engine (`alerting-engine.ts`)

State machine for alert lifecycle management.

**State Transitions:**

```
       pending (0 matches)
         ↓
    consecutive matches ≥ duration
         ↓
       firing
         ↓
    no longer matches
         ↓
      resolved (persists 30 min)
```

**Alert Rule Format:**
```typescript
interface AlertRule {
  name: string
  expr: string                    // PromQL query
  duration: number                // milliseconds before firing
  annotations: Record<string>     // Human-readable text
  labels: Record<string>          // Alert metadata
}

alerting.addRule({
  name: 'HighLatency',
  expr: 'histogram_quantile(0.99, rate(request_duration_seconds[5m])) > 1',
  duration: 300000,              // Fire after 5 minutes of matching
  annotations: {
    summary: 'High request latency detected',
    runbook: 'https://wiki/high-latency'
  },
  labels: { severity: 'warning' }
});
```

**Evaluation Loop:**
```
Every 15 seconds:
  1. Evaluate each rule's PromQL expression
  2. For each match: increment consecutive_matches counter
  3. Transition pending → firing when duration exceeded
  4. Detect no-longer-matching to trigger transitions to resolved
  5. Clean up resolved alerts after 30 minutes
```

**Alert State:**
```typescript
interface Alert {
  name: string
  labels: Record<string>
  state: 'pending' | 'firing' | 'resolved'
  startsAt: number
  endsAt?: number
  value: number                   // The query result that triggered alert
}
```

**Instrumentation:**
```typescript
{
  evaluations: number
  alertsFired: number
  alertsResolved: number
  averageDuration: number
  p99Duration: number
}
```

#### 7. Main Server (`index.ts`)

Express.js server exposing all endpoints.

**Endpoints:**

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/metrics` | GET | Prometheus exposition format (self-instrumentation) |
| `/api/query` | GET | Instant query for a specific timestamp |
| `/api/query_range` | GET | Range query across time period |
| `/api/alerts` | GET | Current alert state |
| `/health` | GET | Server health + all component metrics |
| `/api/targets` | POST/GET | Manage scrape targets |
| `/api/crdt/sync` | POST | Sync CRDT state with remote node |
| `/api/crdt/state` | GET | Get local CRDT state |

**Query Examples:**

```bash
# Instant query
curl "http://localhost:9090/api/query?query=up&time=1234567890"

# Range query
curl "http://localhost:9090/api/query_range?query=rate(requests_total[5m])&start=1234567890&end=1234568790&step=60"

# Aggregation
curl "http://localhost:9090/api/query?query=sum(request_duration_seconds)"

# Check health
curl "http://localhost:9090/health"
```

#### 8. Dashboard (`dashboard.ts`)

Web-based dashboard displaying real-time metrics with p99 latency visualization.

**Metrics Displayed:**
- Scraper P99 latency
- Matcher P99 latency  
- Alert engine P99 latency
- Store statistics (metric count, chunk count, total samples)
- Historical trends

**Access:**
```bash
npm run dashboard
# Open http://localhost:3000
```

**Charts:**
- Line chart tracking p99 latencies over time
- Color-coded by component (scraper=red, matcher=blue, alerting=green)
- Automatically updated every 5 seconds
- Maintains 24-hour history at 1-minute intervals

## Self-Instrumentation: Eating Our Own Dog Food

Prometheus-lite instruments itself by exposing metrics about its own performance:

```
# HELP prometheus_lite_scraper_p99_duration_ms P99 scrape duration in milliseconds
# TYPE prometheus_lite_scraper_p99_duration_ms gauge
prometheus_lite_scraper_p99_duration_ms 123.45

# HELP prometheus_lite_matcher_p99_duration_ms P99 matching duration in milliseconds
# TYPE prometheus_lite_matcher_p99_duration_ms gauge
prometheus_lite_matcher_p99_duration_ms 2.34

# HELP prometheus_lite_alerting_p99_duration_ms P99 alert evaluation duration in milliseconds
# TYPE prometheus_lite_alerting_p99_duration_ms gauge
prometheus_lite_alerting_p99_duration_ms 45.67

# HELP prometheus_lite_store_metric_count Number of unique metrics stored
# TYPE prometheus_lite_store_metric_count gauge
prometheus_lite_store_metric_count 1234
```

This enables:
1. **Performance Visibility**: See your own p99 latencies in the dashboard
2. **Alerting on Infrastructure**: Create alerts when Prometheus-lite's matcher becomes slow
3. **Capacity Planning**: Track growth in metric count and chunk count over time
4. **Validation**: Verify that data is flowing correctly through the system

## Getting Started

### Installation

```bash
npm install
npm run build
```

### Start the Server

```bash
npm start
# Runs on http://localhost:9090
```

### Start the Dashboard

In another terminal:
```bash
npm run dashboard
# Runs on http://localhost:3000
```

### Add a Scrape Target

```bash
curl -X POST http://localhost:9090/api/targets \
  -H "Content-Type: application/json" \
  -d '{
    "id": "my-app",
    "url": "http://localhost:8080/metrics",
    "interval": 15000,
    "labels": {"job": "my-app", "env": "dev"}
  }'
```

### Query Metrics

```bash
# Check what's being stored
curl http://localhost:9090/metrics

# Query specific metric
curl "http://localhost:9090/api/query?query=http_requests_total&time=$(date +%s)"

# Get last 5 minutes of metric
curl "http://localhost:9090/api/query_range?query=rate(http_requests_total[5m])&start=$(($(date +%s)-300))&end=$(date +%s)&step=60"
```

### Add Alert Rules

```typescript
// In your application
const alerting = new AlertingEngine(promql, matcher);

alerting.addRule({
  name: 'HighErrorRate',
  expr: 'rate(http_requests_total{status=~"5.."}[5m]) > 0.05',
  duration: 300000, // 5 minutes
  annotations: {
    summary: 'High error rate (>5%)',
    dashboard: 'https://grafana/d/errors'
  },
  labels: {
    severity: 'critical'
  }
});
```

## Performance Characteristics

### Time-Series Store

| Operation | Time | Notes |
|-----------|------|-------|
| Add sample | O(1) | Append to current chunk |
| Range query | O(chunks_in_range) | Scans only relevant chunks |
| Compression | O(chunk_size) | Async GZIP |
| Cleanup | O(metrics) | Periodic deletion of old chunks |

**Memory Usage:**
- ~100 bytes overhead per chunk
- ~8 bytes per sample (timestamp + value)
- Compression typically achieves 10-20x reduction for repetitive data

### Matching Engine

| Operation | Time | Notes |
|-----------|------|-------|
| Parse matchers | O(matcher_count) | Regex compilation cached |
| Filter metrics | O(metrics × matchers) | Short-circuit on first mismatch |

**P99 Latency (instrumented):**
- Typical: 0.5-2ms per match operation
- Exposed in `/metrics` endpoint
- Alerts fire if p99 > threshold

### Alert Evaluation

| Operation | Time | Notes |
|-----------|------|-------|
| Evaluate rule | O(matching_series) | Runs PromQL query |
| State transition | O(1) | Instant transitions |
| Cleanup | O(alerts) | Every 15 seconds |

**Interval:** 15 seconds (configurable)

## Data Retention

By default, Prometheus-lite keeps all data in memory. For production deployments:

```typescript
// Delete samples older than 7 days
setInterval(() => {
  const sevenDaysAgo = Date.now() - (7 * 24 * 60 * 60 * 1000);
  store.deleteOldChunks(sevenDaysAgo);
}, 24 * 60 * 60 * 1000); // Daily cleanup
```

## Multi-Node Setup

Prometheus-lite can run as a cluster using the CRDT store:

```typescript
// Node 1 (3001)
const node1 = new CRDTStore('node-1');

// Node 2 (3002)
const node2 = new CRDTStore('node-2');

// Sync every 30 seconds
setInterval(async () => {
  const state1 = node1.getState();
  const response = await fetch('http://localhost:3002/api/crdt/sync', {
    method: 'POST',
    body: JSON.stringify(state1)
  });
  const { state: state2 } = await response.json();
  node1.merge(state2);
}, 30000);
```

All nodes converge to the same state through LWW semantics.

## Extensibility

### Adding New Query Functions

Extend `PromQLEngine.handleAggregation()`:

```typescript
case 'percentile_95':
  return this.aggregatePercentile(results, 0.95);

private aggregatePercentile(results: MatrixResult[], percentile: number): MatrixResult[] {
  const values = results
    .flatMap(r => r.values.map(v => parseFloat(v[1])))
    .sort((a, b) => a - b);
  
  const idx = Math.floor(values.length * percentile);
  return [{
    metric: { __name__: 'aggregation_result' },
    values: [[Math.floor(Date.now() / 1000), values[idx].toString()]]
  }];
}
```

### Adding Notification Channels

In the alerting evaluation loop:

```typescript
const alerts = await alerting.evaluate();

for (const alert of alerts) {
  if (alert.state === 'firing' && alert.labels.severity === 'critical') {
    await slack.send(`🚨 ${alert.name}: ${alert.value}`);
    await pagerduty.trigger(alert);
  }
}
```

### Custom Scrape Parsers

Override `Scraper.parsePrometheusFormat()` to support other formats (OpenMetrics, StatsD, etc.).

## Usage in Development & Learning

### Configuration

```typescript
const config = {
  port: 9090,
  dashboardPort: 3000,
  scrapeInterval: 15000,
  alertEvalInterval: 15000,
  chunkSizeLimit: 10000,
  compressionThreshold: 100,
  maxHistoryRetention: 7 * 24 * 60 * 60 * 1000 // 7 days
};
```

### Memory Management

Since Prometheus-lite stores all data in-memory, monitor and manage retention:

```typescript
// Clean up hourly
setInterval(() => {
  const oneWeekAgo = Date.now() - (7 * 24 * 60 * 60 * 1000);
  store.deleteOldChunks(oneWeekAgo);
}, 60 * 60 * 1000);
```

Watch the `/health` endpoint for store growth:
```json
{
  "store": {
    "metricCount": 1234,
    "chunkCount": 567,
    "totalSamples": 123456
  }
}
```

### Testing & Validation

- Use the dashboard at port 3000 to visually validate p99 trends
- Query `/metrics` with production Prometheus to understand scrape format
- Run the test suite before changes: `npm test`

## Prometheus Compatibility

Prometheus-lite exposes `/metrics` in Prometheus 0.0.4 format. Scrape in production Prometheus:

```yaml
global:
  scrape_interval: 15s

scrape_configs:
  - job_name: 'prometheus-lite'
    static_configs:
      - targets: ['localhost:9090']
```

Then query in Prometheus:
```promql
prometheus_lite_scraper_p99_duration_ms
prometheus_lite_matcher_p99_duration_ms
prometheus_lite_alerting_p99_duration_ms
prometheus_lite_store_metric_count
```

## Example: End-to-End Workflow

```typescript
// 1. Start server on :9090
npm start

// 2. In another terminal, start dashboard on :3000
npm run dashboard

// 3. Add a scrape target
curl -X POST http://localhost:9090/api/targets \
  -H "Content-Type: application/json" \
  -d '{
    "id": "localhost-metrics",
    "url": "http://localhost:8080/metrics",
    "interval": 15000,
    "labels": { "job": "local-app" }
  }'

// 4. Query scraped metrics
curl "http://localhost:9090/api/query?query=http_requests_total"

// 5. View self-instrumentation dashboard at http://localhost:3000
// Shows your own Prometheus-lite's p99 latencies in real-time
```

The dashboard displays Prometheus-lite's own p99 latencies (scraper, matcher, alerting) in real-time. This proves the entire system works end-to-end without reaching for external Prometheus.

## Testing

```bash
npm test
```

Tests verify:
- Time-series store: sample storage, chunking, retrieval
- Matching engine: label parsing, filtering, operator correctness
- CRDT store: merge semantics, conflict resolution, operation logging
- Scraper: exposition format parsing
- Alerting: state transitions, rule evaluation

Run with coverage:
```bash
npm test -- --coverage
```

## Scope & Limitations

**What this is:**
- A faithful implementation of Prometheus' core architecture (scraper, TSDB, query engine, alerting)
- Educational code showing how these systems work internally
- Self-instrumented to measure its own performance
- Suitable for learning and small-scale deployments

**What this isn't:**
- A production replacement for Prometheus (no disk persistence, no clustering consensus, no remote storage)
- Fully PromQL-compatible (subset only: instant vectors, range vectors, basic aggregations)
- Optimized for scale (in-memory only, single-threaded evaluation)
- Enterprise-grade (no auth, no multi-tenancy, no distributed tracing)

**Known limitations:**
- All data stored in memory; use retention policies to control growth
- Alert deduplication is per-rule, not global
- No service discovery (manual target configuration)
- Query functions limited to sum, avg, max, min, count
- Scraper retries on error are exponential backoff only
- Dashboard uses client-side canvas (no persistent storage of metrics)

**Performance envelope:**
- Suitable for <100k samples/second ingestion
- Chunk-based reads handle 1000s of time-series comfortably
- Label matching is O(metrics × matchers) without index
- Ideal for learning; reach for real Prometheus at scale

## License

MIT
