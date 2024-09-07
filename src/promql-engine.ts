import { TimeSeriesStore } from './time-series-store';
import { MatchingEngine, Matcher } from './matching-engine';
import { ChunkedMetric, MatrixResult, VectorResult } from './types';

export interface QueryOptions {
  start: number;
  end: number;
  step: number;
}

export class PromQLEngine {
  constructor(
    private store: TimeSeriesStore,
    private matcher: MatchingEngine
  ) {}

  async query(expr: string, options: QueryOptions): Promise<MatrixResult[]> {
    expr = expr.trim();

    // Handle aggregation functions: sum(metric_name{labels}[5m])
    // Checked first so aggregations over range selectors are not misrouted
    if (expr.includes('(')) {
      return this.handleAggregation(expr, options);
    }

    // Handle range queries: metric_name{labels}[5m]
    if (expr.includes('[')) {
      return this.queryRangeVector(expr, options);
    }

    // Handle instant vector selectors: metric_name{labels}
    return this.queryInstantVector(expr, options);
  }

  private queryInstantVector(expr: string, options: QueryOptions): MatrixResult[] {
    const { metricName, matchers } = this.parseSelector(expr);
    const metrics = this.store.getMetricsByName(metricName);
    const filtered = this.matcher.filterMetrics(metrics, matchers);

    return filtered.map(metric => ({
      metric: {
        __name__: metricName,
        ...metric.labels
      },
      values: this.getSampleValues(metric, options.start, options.end)
    }));
  }

  private queryRangeVector(expr: string, options: QueryOptions): MatrixResult[] {
    const rangeMatch = expr.match(/(\w+)({[^}]*})?(\[[^\]]+\])/);
    if (!rangeMatch) return [];

    const metricName = rangeMatch[1];
    const labelsStr = rangeMatch[2] || '{}';
    const rangeStr = rangeMatch[3];

    const matchers = this.parseMatchers(labelsStr);
    const metrics = this.store.getMetricsByName(metricName);
    const filtered = this.matcher.filterMetrics(metrics, matchers);

    return filtered.map(metric => ({
      metric: {
        __name__: metricName,
        ...metric.labels
      },
      values: this.getSampleValues(metric, options.start, options.end)
    }));
  }

  private handleAggregation(expr: string, options: QueryOptions): MatrixResult[] {
    const funcMatch = expr.match(/^(\w+)\((.*)\)$/);
    if (!funcMatch) return [];

    const [, func, selectorExpr] = funcMatch;
    const selector = selectorExpr.trim();
    const results = selector.includes('[')
      ? this.queryRangeVector(selector, options)
      : this.queryInstantVector(selector, options);

    switch (func) {
      case 'sum':
        return this.aggregateSum(results);
      case 'avg':
        return this.aggregateAvg(results);
      case 'max':
        return this.aggregateMax(results);
      case 'min':
        return this.aggregateMin(results);
      case 'count':
        return this.aggregateCount(results);
      default:
        return results;
    }
  }

  private aggregateSum(results: MatrixResult[]): MatrixResult[] {
    if (results.length === 0) return [];

    let sum = 0;
    for (const result of results) {
      if (result.values.length > 0) {
        sum += parseFloat(result.values[result.values.length - 1][1]);
      }
    }

    return [{
      metric: { __name__: 'aggregation_result' },
      values: [[Math.floor(Date.now() / 1000), sum.toString()]]
    }];
  }

  private aggregateAvg(results: MatrixResult[]): MatrixResult[] {
    if (results.length === 0) return [];

    let sum = 0;
    let count = 0;

    for (const result of results) {
      if (result.values.length > 0) {
        sum += parseFloat(result.values[result.values.length - 1][1]);
        count++;
      }
    }

    const avg = count > 0 ? sum / count : 0;

    return [{
      metric: { __name__: 'aggregation_result' },
      values: [[Math.floor(Date.now() / 1000), avg.toString()]]
    }];
  }

  private aggregateMax(results: MatrixResult[]): MatrixResult[] {
    if (results.length === 0) return [];

    let max = -Infinity;
    for (const result of results) {
      if (result.values.length > 0) {
        const val = parseFloat(result.values[result.values.length - 1][1]);
        max = Math.max(max, val);
      }
    }

    return [{
      metric: { __name__: 'aggregation_result' },
      values: [[Math.floor(Date.now() / 1000), max.toString()]]
    }];
  }

  private aggregateMin(results: MatrixResult[]): MatrixResult[] {
    if (results.length === 0) return [];

    let min = Infinity;
    for (const result of results) {
      if (result.values.length > 0) {
        const val = parseFloat(result.values[result.values.length - 1][1]);
        min = Math.min(min, val);
      }
    }

    return [{
      metric: { __name__: 'aggregation_result' },
      values: [[Math.floor(Date.now() / 1000), min.toString()]]
    }];
  }

  private aggregateCount(results: MatrixResult[]): MatrixResult[] {
    return [{
      metric: { __name__: 'aggregation_result' },
      values: [[Math.floor(Date.now() / 1000), results.length.toString()]]
    }];
  }

  private parseSelector(expr: string): { metricName: string; matchers: Matcher[] } {
    const match = expr.match(/^(\w+)({[^}]*})?$/);
    if (!match) {
      return { metricName: expr, matchers: [] };
    }

    const metricName = match[1];
    const labelsStr = match[2] || '{}';
    const matchers = this.parseMatchers(labelsStr);

    return { metricName, matchers };
  }

  private parseMatchers(labelsStr: string): Matcher[] {
    if (labelsStr === '{}') return [];
    const content = labelsStr.slice(1, -1);
    return this.matcher.parseMatchers(content);
  }

  private getSampleValues(metric: ChunkedMetric, start: number, end: number): Array<[number, string]> {
    const key = this.store.getMetricKey(metric.name, metric.labels);
    const samples = this.store.getSamples(key, start, end);

    return samples
      .filter(s => s.timestamp >= start && s.timestamp <= end)
      .map(s => [Math.floor(s.timestamp / 1000), s.value.toFixed(2)]);
  }
}
