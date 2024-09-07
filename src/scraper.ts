import { TimeSeriesStore } from './time-series-store';
import { MetricFamily } from './types';

export interface ScrapeTarget {
  url: string;
  interval: number;
  labels: Record<string, string>;
}

export class Scraper {
  private targets: Map<string, ScrapeTarget> = new Map();
  private timers: Map<string, NodeJS.Timeout> = new Map();
  private metrics = {
    scrapesDone: 0,
    scrapesError: 0,
    averageDuration: 0,
    p99Duration: 0,
    durations: [] as number[]
  };

  constructor(private store: TimeSeriesStore) {}

  addTarget(id: string, target: ScrapeTarget): void {
    this.targets.set(id, target);
    this.startScraping(id);
  }

  removeTarget(id: string): void {
    const timer = this.timers.get(id);
    if (timer) {
      clearInterval(timer);
      this.timers.delete(id);
    }
    this.targets.delete(id);
  }

  private startScraping(id: string): void {
    const target = this.targets.get(id);
    if (!target) return;

    // Scrape immediately
    this.scrapeOnce(id);

    // Set up interval
    const timer = setInterval(() => {
      this.scrapeOnce(id);
    }, target.interval);

    this.timers.set(id, timer);
  }

  private async scrapeOnce(id: string): Promise<void> {
    const target = this.targets.get(id);
    if (!target) return;

    const start = performance.now();

    try {
      const response = await fetch(target.url);
      const text = await response.text();
      const metrics = this.parsePrometheusFormat(text);

      // Add target labels to each metric
      for (const family of metrics) {
        for (const metric of family.metrics) {
          metric.labels = { ...metric.labels, ...target.labels };

          for (const sample of metric.samples) {
            this.store.addSample(metric.name, metric.labels, sample.timestamp, sample.value);
          }
        }
      }

      this.metrics.scrapesDone++;
    } catch (error) {
      console.error(`Scrape error for ${id}:`, error);
      this.metrics.scrapesError++;
    }

    const duration = performance.now() - start;
    this.recordDuration(duration);
  }

  private parsePrometheusFormat(text: string): MetricFamily[] {
    const families: Map<string, MetricFamily> = new Map();
    const now = Date.now();

    const lines = text.split('\n');
    let currentFamily: MetricFamily | null = null;

    for (const line of lines) {
      if (!line.trim() || line.startsWith('#')) {
        if (line.startsWith('# HELP')) {
          const match = line.match(/# HELP (\w+) (.*)/);
          if (match) {
            const [, name, help] = match;
            if (!families.has(name)) {
              families.set(name, {
                name,
                help,
                type: 'GAUGE',
                metrics: []
              });
            }
            currentFamily = families.get(name)!;
          }
        } else if (line.startsWith('# TYPE')) {
          const match = line.match(/# TYPE (\w+) (\w+)/);
          if (match) {
            const [, name, type] = match;
            if (!families.has(name)) {
              families.set(name, {
                name,
                help: '',
                type: type as any,
                metrics: []
              });
            }
            currentFamily = families.get(name)!;
          }
        }
        continue;
      }

      // Parse metric line: metric_name{labels} value timestamp
      const match = line.match(/^(\w+)({[^}]*})?\s+([\d.e+-]+)(?:\s+(\d+))?/);
      if (match) {
        const [, metricName, labelsStr, value, timestamp] = match;
        const labels = this.parseLabels(labelsStr);
        const ts = timestamp ? parseInt(timestamp) : now;

        if (!currentFamily) {
          currentFamily = {
            name: metricName,
            help: '',
            type: 'GAUGE',
            metrics: []
          };
          families.set(metricName, currentFamily);
        }

        let metric = currentFamily.metrics.find(m =>
          JSON.stringify(m.labels) === JSON.stringify(labels)
        );

        if (!metric) {
          metric = {
            name: metricName,
            labels,
            samples: [],
            type: 'gauge'
          };
          currentFamily.metrics.push(metric);
        }

        metric.samples.push({
          timestamp: ts,
          value: parseFloat(value)
        });
      }
    }

    return Array.from(families.values());
  }

  private parseLabels(labelsStr: string | undefined): Record<string, string> {
    const labels: Record<string, string> = {};
    if (!labelsStr) return labels;

    const content = labelsStr.slice(1, -1); // Remove { }
    const pairs = content.split(',');

    for (const pair of pairs) {
      const [key, ...valueParts] = pair.split('=');
      const value = valueParts.join('=').slice(1, -1); // Remove quotes
      labels[key.trim()] = value;
    }

    return labels;
  }

  private recordDuration(duration: number): void {
    this.metrics.durations.push(duration);

    if (this.metrics.durations.length > 1000) {
      this.metrics.durations = this.metrics.durations.slice(-1000);
    }

    const sorted = [...this.metrics.durations].sort((a, b) => a - b);
    this.metrics.averageDuration = sorted.reduce((a, b) => a + b, 0) / sorted.length;
    const idx99 = Math.floor(sorted.length * 0.99);
    this.metrics.p99Duration = sorted[idx99] || 0;
  }

  getMetrics() {
    return {
      scrapesDone: this.metrics.scrapesDone,
      scrapesError: this.metrics.scrapesError,
      averageDuration: this.metrics.averageDuration,
      p99Duration: this.metrics.p99Duration
    };
  }

  stop(): void {
    for (const [id] of this.targets) {
      this.removeTarget(id);
    }
  }
}
