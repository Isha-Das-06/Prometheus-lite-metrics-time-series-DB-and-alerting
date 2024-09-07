import express from 'express';
import { TimeSeriesStore } from './time-series-store';
import { PromQLEngine } from './promql-engine';
import { MatchingEngine } from './matching-engine';
import { AlertingEngine } from './alerting-engine';
import { Scraper, ScrapeTarget } from './scraper';
import { CRDTStore } from './crdt-store';

const app = express();
const PORT = 9090;

// Initialize components
const store = new TimeSeriesStore();
const matcher = new MatchingEngine();
const promql = new PromQLEngine(store, matcher);
const alerting = new AlertingEngine(promql, matcher);
const scraper = new Scraper(store);
const crdtStore = new CRDTStore('prometheus-lite-node-1');

app.use(express.json());

// Prometheus exposition format endpoint
app.get('/metrics', (req, res) => {
  const metrics = store.getAllMetrics();
  let exposition = '';

  exposition += '# HELP prometheus_lite_scrapes_done Total scrapes completed\n';
  exposition += '# TYPE prometheus_lite_scrapes_done counter\n';
  exposition += `prometheus_lite_scrapes_done ${scraper.getMetrics().scrapesDone}\n\n`;

  exposition += '# HELP prometheus_lite_scrapes_error Total scrapes with errors\n';
  exposition += '# TYPE prometheus_lite_scrapes_error counter\n';
  exposition += `prometheus_lite_scrapes_error ${scraper.getMetrics().scrapesError}\n\n`;

  exposition += '# HELP prometheus_lite_scraper_p99_duration_ms P99 scrape duration in milliseconds\n';
  exposition += '# TYPE prometheus_lite_scraper_p99_duration_ms gauge\n';
  exposition += `prometheus_lite_scraper_p99_duration_ms ${scraper.getMetrics().p99Duration}\n\n`;

  exposition += '# HELP prometheus_lite_matcher_p99_duration_ms P99 matching duration in milliseconds\n';
  exposition += '# TYPE prometheus_lite_matcher_p99_duration_ms gauge\n';
  exposition += `prometheus_lite_matcher_p99_duration_ms ${matcher.getMetrics().p99Duration}\n\n`;

  exposition += '# HELP prometheus_lite_alerting_p99_duration_ms P99 alert evaluation duration in milliseconds\n';
  exposition += '# TYPE prometheus_lite_alerting_p99_duration_ms gauge\n';
  exposition += `prometheus_lite_alerting_p99_duration_ms ${alerting.getMetrics().p99Duration}\n\n`;

  exposition += '# HELP prometheus_lite_store_metric_count Number of unique metrics stored\n';
  exposition += '# TYPE prometheus_lite_store_metric_count gauge\n';
  exposition += `prometheus_lite_store_metric_count ${store.getStats().metricCount}\n\n`;

  res.set('Content-Type', 'text/plain; version=0.0.4');
  res.send(exposition);
});

// Query API
app.get('/api/query', async (req, res) => {
  const { query, time } = req.query;

  if (!query || typeof query !== 'string') {
    return res.status(400).json({ error: 'query parameter required' });
  }

  const timestamp = time ? parseInt(time as string) : Date.now();

  try {
    const results = await promql.query(query, {
      start: timestamp - 300000,
      end: timestamp,
      step: 15000
    });

    res.json({ data: { result: results, resultType: 'matrix' } });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// Query range API
app.get('/api/query_range', async (req, res) => {
  const { query, start, end, step } = req.query;

  if (!query || !start || !end) {
    return res.status(400).json({ error: 'query, start, and end parameters required' });
  }

  try {
    const results = await promql.query(query as string, {
      start: parseInt(start as string),
      end: parseInt(end as string),
      step: parseInt(step as string || '15000')
    });

    res.json({ data: { result: results, resultType: 'matrix' } });
  } catch (error) {
    res.status(500).json({ error: String(error) });
  }
});

// Alerts API
app.get('/api/alerts', async (req, res) => {
  const alerts = alerting.getAlerts();
  res.json({ data: { alerts } });
});

// Health check
app.get('/health', (req, res) => {
  const stats = store.getStats();
  res.json({
    status: 'up',
    metrics: stats,
    scraperMetrics: scraper.getMetrics(),
    alertingMetrics: alerting.getMetrics(),
    matcherMetrics: matcher.getMetrics()
  });
});

// CRDT state sync endpoint
app.post('/api/crdt/sync', (req, res) => {
  const remoteState = req.body;
  crdtStore.merge(remoteState);
  res.json({ state: crdtStore.getState() });
});

app.get('/api/crdt/state', (req, res) => {
  res.json({ state: crdtStore.getState() });
});

// Add scrape target
app.post('/api/targets', (req, res) => {
  const { id, url, interval, labels } = req.body;

  if (!id || !url || !interval) {
    return res.status(400).json({ error: 'id, url, and interval required' });
  }

  const target: ScrapeTarget = {
    url,
    interval,
    labels: labels || {}
  };

  scraper.addTarget(id, target);
  res.json({ success: true, target });
});

// Get all targets
app.get('/api/targets', (req, res) => {
  // Note: We'd need to expose targets from Scraper class for full implementation
  res.json({ targets: [] });
});

// Start alert evaluation loop
setInterval(async () => {
  try {
    const alerts = await alerting.evaluate();
    // Could send these to external notification system
    if (alerts.length > 0) {
      console.log(`[${new Date().toISOString()}] Alerts evaluated:`, alerts.length);
    }
  } catch (error) {
    console.error('Alert evaluation error:', error);
  }
}, 15000); // Evaluate every 15 seconds

// Server startup
app.listen(PORT, () => {
  console.log(`Prometheus-lite server running on http://localhost:${PORT}`);
  console.log(`Metrics endpoint: http://localhost:${PORT}/metrics`);
  console.log(`Query API: http://localhost:${PORT}/api/query`);
  console.log(`Health: http://localhost:${PORT}/health`);
});
