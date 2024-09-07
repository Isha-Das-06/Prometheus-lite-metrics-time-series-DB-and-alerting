import { Label, MatcherRule, ChunkedMetric } from './types';

export interface Matcher {
  name: string;
  value: string;
  type: 'eq' | 'neq' | 're' | 'nre';
}

export class MatchingEngine {
  private instrumentationMetrics = {
    matchAttempts: 0,
    matchesFound: 0,
    totalDuration: 0,
    p50Duration: 0,
    p99Duration: 0,
    durations: [] as number[]
  };

  parseMatchers(matcherString: string): Matcher[] {
    const matchers: Matcher[] = [];
    const pattern = /(\w+)(=~|!=|=|!~)"([^"]*)"/g;
    let match;

    while ((match = pattern.exec(matcherString)) !== null) {
      const [, name, op, value] = match;
      matchers.push({
        name,
        value,
        type: this.operatorToType(op)
      });
    }

    return matchers;
  }

  private operatorToType(op: string): 'eq' | 'neq' | 're' | 'nre' {
    switch (op) {
      case '=': return 'eq';
      case '!=': return 'neq';
      case '=~': return 're';
      case '!~': return 'nre';
      default: return 'eq';
    }
  }

  matches(labels: Label, matchers: Matcher[]): boolean {
    const start = performance.now();

    for (const matcher of matchers) {
      const value = labels[matcher.name];

      if (!this.matchesCondition(value, matcher.value, matcher.type)) {
        const duration = performance.now() - start;
        this.recordDuration(duration);
        return false;
      }
    }

    const duration = performance.now() - start;
    this.recordDuration(duration);
    this.instrumentationMetrics.matchesFound++;
    return true;
  }

  private matchesCondition(value: string | undefined, pattern: string, type: 'eq' | 'neq' | 're' | 'nre'): boolean {
    if (value === undefined) {
      return type === 'neq' || type === 'nre';
    }

    switch (type) {
      case 'eq':
        return value === pattern;
      case 'neq':
        return value !== pattern;
      case 're':
        try {
          return new RegExp(pattern).test(value);
        } catch {
          return false;
        }
      case 'nre':
        try {
          return !new RegExp(pattern).test(value);
        } catch {
          return false;
        }
      default:
        return false;
    }
  }

  filterMetrics(metrics: ChunkedMetric[], matchers: Matcher[]): ChunkedMetric[] {
    return metrics.filter(metric => this.matches(metric.labels, matchers));
  }

  private recordDuration(duration: number): void {
    this.instrumentationMetrics.matchAttempts++;
    this.instrumentationMetrics.totalDuration += duration;
    this.instrumentationMetrics.durations.push(duration);

    if (this.instrumentationMetrics.durations.length > 10000) {
      this.instrumentationMetrics.durations = this.instrumentationMetrics.durations.slice(-10000);
    }

    this.computePercentiles();
  }

  private computePercentiles(): void {
    if (this.instrumentationMetrics.durations.length === 0) return;

    const sorted = [...this.instrumentationMetrics.durations].sort((a, b) => a - b);
    const idx50 = Math.floor(sorted.length * 0.5);
    const idx99 = Math.floor(sorted.length * 0.99);

    this.instrumentationMetrics.p50Duration = sorted[idx50];
    this.instrumentationMetrics.p99Duration = sorted[idx99];
  }

  getMetrics() {
    return {
      matchAttempts: this.instrumentationMetrics.matchAttempts,
      matchesFound: this.instrumentationMetrics.matchesFound,
      averageDuration: this.instrumentationMetrics.matchAttempts > 0 ? this.instrumentationMetrics.totalDuration / this.instrumentationMetrics.matchAttempts : 0,
      p50Duration: this.instrumentationMetrics.p50Duration,
      p99Duration: this.instrumentationMetrics.p99Duration
    };
  }

  reset(): void {
    this.instrumentationMetrics.matchAttempts = 0;
    this.instrumentationMetrics.matchesFound = 0;
    this.instrumentationMetrics.totalDuration = 0;
    this.instrumentationMetrics.p50Duration = 0;
    this.instrumentationMetrics.p99Duration = 0;
    this.instrumentationMetrics.durations = [];
  }
}
