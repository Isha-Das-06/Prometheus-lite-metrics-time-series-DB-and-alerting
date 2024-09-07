import express from 'express';
import { TimeSeriesStore } from './time-series-store';
import { MatchingEngine } from './matching-engine';
import { AlertingEngine } from './alerting-engine';
import { PromQLEngine } from './promql-engine';
import { Scraper } from './scraper';

interface DashboardData {
  timestamp: number;
  scraper: {
    p99Duration: number;
    scrapesDone: number;
    scrapesError: number;
  };
  matcher: {
    p99Duration: number;
    matchAttempts: number;
  };
  alerting: {
    p99Duration: number;
    evaluations: number;
    alertsFired: number;
  };
  store: {
    metricCount: number;
    chunkCount: number;
    totalSamples: number;
  };
}

export function createDashboard(
  store: TimeSeriesStore,
  matcher: MatchingEngine,
  alerting: AlertingEngine,
  scraper: Scraper
) {
  const app = express();
  const PORT = 3000;

  const history: DashboardData[] = [];
  const MAX_HISTORY = 1440; // 24 hours at 1-minute intervals

  // Collect metrics periodically
  setInterval(() => {
    const data: DashboardData = {
      timestamp: Date.now(),
      scraper: scraper.getMetrics(),
      matcher: matcher.getMetrics(),
      alerting: alerting.getMetrics(),
      store: store.getStats()
    };

    history.push(data);
    if (history.length > MAX_HISTORY) {
      history.shift();
    }
  }, 60000); // Every minute

  app.use(express.static('public'));

  app.get('/api/dashboard', (req, res) => {
    const latest = history[history.length - 1];
    res.json({
      latest,
      history
    });
  });

  // HTML dashboard
  app.get('/', (req, res) => {
    res.send(`
<!DOCTYPE html>
<html>
<head>
  <title>Prometheus-lite Dashboard</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0b0e11; color: #f0f1f3; }
    .container { max-width: 1400px; margin: 0 auto; padding: 20px; }
    h1 { text-align: center; margin-bottom: 30px; font-size: 32px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 20px; margin-bottom: 30px; }
    .card { background: #1a1d23; border: 1px solid #2d3139; border-radius: 8px; padding: 20px; }
    .card h2 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.5px; color: #9ca3af; margin-bottom: 15px; }
    .metric { display: flex; justify-content: space-between; margin-bottom: 10px; }
    .metric-label { color: #9ca3af; }
    .metric-value { font-weight: 600; font-size: 18px; color: #fff; font-family: monospace; }
    .warning { color: #fbbf24; }
    .critical { color: #ef4444; }
    .success { color: #10b981; }
    #chart { width: 100%; height: 400px; margin-top: 30px; }
  </style>
</head>
<body>
  <div class="container">
    <h1>⚡ Prometheus-lite Dashboard</h1>

    <div class="grid">
      <div class="card">
        <h2>Scraper Performance</h2>
        <div class="metric">
          <span class="metric-label">P99 Duration</span>
          <span class="metric-value" id="scraper-p99">- ms</span>
        </div>
        <div class="metric">
          <span class="metric-label">Scrapes Done</span>
          <span class="metric-value success" id="scraper-done">0</span>
        </div>
        <div class="metric">
          <span class="metric-label">Errors</span>
          <span class="metric-value" id="scraper-errors">0</span>
        </div>
      </div>

      <div class="card">
        <h2>Matcher Performance</h2>
        <div class="metric">
          <span class="metric-label">P99 Duration</span>
          <span class="metric-value" id="matcher-p99">- ms</span>
        </div>
        <div class="metric">
          <span class="metric-label">Match Attempts</span>
          <span class="metric-value" id="matcher-attempts">0</span>
        </div>
      </div>

      <div class="card">
        <h2>Alert Engine</h2>
        <div class="metric">
          <span class="metric-label">P99 Duration</span>
          <span class="metric-value" id="alert-p99">- ms</span>
        </div>
        <div class="metric">
          <span class="metric-label">Evaluations</span>
          <span class="metric-value" id="alert-evals">0</span>
        </div>
        <div class="metric">
          <span class="metric-label">Alerts Fired</span>
          <span class="metric-value warning" id="alert-fired">0</span>
        </div>
      </div>

      <div class="card">
        <h2>Time-Series Store</h2>
        <div class="metric">
          <span class="metric-label">Metrics</span>
          <span class="metric-value" id="store-metrics">0</span>
        </div>
        <div class="metric">
          <span class="metric-label">Chunks</span>
          <span class="metric-value" id="store-chunks">0</span>
        </div>
        <div class="metric">
          <span class="metric-label">Total Samples</span>
          <span class="metric-value" id="store-samples">0</span>
        </div>
      </div>
    </div>

    <div class="card">
      <h2>P99 Latency Over Time</h2>
      <canvas id="chart"></canvas>
    </div>
  </div>

  <script>
    async function updateDashboard() {
      try {
        const response = await fetch('/api/dashboard');
        const data = await response.json();
        const latest = data.latest;

        if (latest) {
          document.getElementById('scraper-p99').textContent = latest.scraper.p99Duration.toFixed(2) + ' ms';
          document.getElementById('scraper-done').textContent = latest.scraper.scrapesDone;
          document.getElementById('scraper-errors').textContent = latest.scraper.scrapesError;

          document.getElementById('matcher-p99').textContent = latest.matcher.p99Duration.toFixed(2) + ' ms';
          document.getElementById('matcher-attempts').textContent = latest.matcher.matchAttempts;

          document.getElementById('alert-p99').textContent = latest.alerting.p99Duration.toFixed(2) + ' ms';
          document.getElementById('alert-evals').textContent = latest.alerting.evaluations;
          document.getElementById('alert-fired').textContent = latest.alerting.alertsFired;

          document.getElementById('store-metrics').textContent = latest.store.metricCount;
          document.getElementById('store-chunks').textContent = latest.store.chunkCount;
          document.getElementById('store-samples').textContent = latest.store.totalSamples;
        }

        drawChart(data.history);
      } catch (error) {
        console.error('Failed to update dashboard:', error);
      }
    }

    function drawChart(history) {
      const canvas = document.getElementById('chart');
      if (!canvas || !history.length) return;

      const ctx = canvas.getContext('2d');
      const width = canvas.offsetWidth;
      const height = canvas.offsetHeight;

      canvas.width = width;
      canvas.height = height;

      const maxScraperP99 = Math.max(...history.map(h => h.scraper.p99Duration), 10);
      const maxMatcherP99 = Math.max(...history.map(h => h.matcher.p99Duration), 10);
      const maxAlertP99 = Math.max(...history.map(h => h.alerting.p99Duration), 10);
      const maxP99 = Math.max(maxScraperP99, maxMatcherP99, maxAlertP99);

      const padding = 40;
      const chartWidth = width - 2 * padding;
      const chartHeight = height - 2 * padding;
      const xStep = chartWidth / (history.length - 1 || 1);

      ctx.fillStyle = '#0b0e11';
      ctx.fillRect(0, 0, width, height);

      // Grid lines
      ctx.strokeStyle = '#2d3139';
      ctx.lineWidth = 1;
      for (let i = 0; i <= 5; i++) {
        const y = padding + (chartHeight / 5) * i;
        ctx.beginPath();
        ctx.moveTo(padding, y);
        ctx.lineTo(width - padding, y);
        ctx.stroke();
      }

      // Draw series
      const drawSeries = (color, values) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();

        for (let i = 0; i < values.length; i++) {
          const x = padding + i * xStep;
          const y = padding + chartHeight - (values[i] / maxP99) * chartHeight;

          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }

        ctx.stroke();
      };

      drawSeries('#ef4444', history.map(h => h.scraper.p99Duration));
      drawSeries('#3b82f6', history.map(h => h.matcher.p99Duration));
      drawSeries('#10b981', history.map(h => h.alerting.p99Duration));

      // Axes
      ctx.strokeStyle = '#9ca3af';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(padding, padding);
      ctx.lineTo(padding, height - padding);
      ctx.lineTo(width - padding, height - padding);
      ctx.stroke();

      // Y-axis label
      ctx.fillStyle = '#9ca3af';
      ctx.font = '12px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(maxP99.toFixed(0) + ' ms', padding - 10, padding + 5);
      ctx.fillText('0 ms', padding - 10, height - padding + 5);
    }

    updateDashboard();
    setInterval(updateDashboard, 5000);
  </script>
</body>
</html>
    `);
  });

  app.listen(PORT, () => {
    console.log(`Dashboard running on http://localhost:${PORT}`);
  });

  return app;
}

// Standalone entry point: npm run dashboard
if (require.main === module) {
  const store = new TimeSeriesStore();
  const matcher = new MatchingEngine();
  const promql = new PromQLEngine(store, matcher);
  const alerting = new AlertingEngine(promql, matcher);
  const scraper = new Scraper(store);

  createDashboard(store, matcher, alerting, scraper);
}
