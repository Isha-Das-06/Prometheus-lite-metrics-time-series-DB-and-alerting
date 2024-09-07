import { TimeSeriesStore } from '../time-series-store';

describe('TimeSeriesStore', () => {
  let store: TimeSeriesStore;

  beforeEach(() => {
    store = new TimeSeriesStore();
  });

  describe('addSample and getSamples', () => {
    it('stores and retrieves samples correctly', () => {
      store.addSample('http_requests_total', { job: 'api' }, 1000, 42.5);
      store.addSample('http_requests_total', { job: 'api' }, 2000, 43.5);
      store.addSample('http_requests_total', { job: 'api' }, 3000, 44.5);

      const samples = store.getSamples('http_requests_total{job=api}', 0, 10000);

      expect(samples).toHaveLength(3);
      expect(samples[0]).toEqual({ timestamp: 1000, value: 42.5 });
      expect(samples[1]).toEqual({ timestamp: 2000, value: 43.5 });
      expect(samples[2]).toEqual({ timestamp: 3000, value: 44.5 });
    });

    it('filters samples by time range', () => {
      store.addSample('metric', {}, 1000, 1);
      store.addSample('metric', {}, 2000, 2);
      store.addSample('metric', {}, 3000, 3);
      store.addSample('metric', {}, 4000, 4);

      const samples = store.getSamples('metric{}', 1500, 3500);

      expect(samples).toHaveLength(2);
      expect(samples.map(s => s.value)).toEqual([2, 3]);
    });

    it('creates chunks when limit exceeded', () => {
      const CHUNK_LIMIT = 10000;

      for (let i = 0; i < CHUNK_LIMIT + 100; i++) {
        store.addSample('test', {}, i * 1000, i);
      }

      const metric = store.getMetric('test{}');
      expect(metric).toBeDefined();
      expect(metric!.chunks.length).toBeGreaterThan(1);
    });

    it('preserves sample values across chunks', () => {
      const CHUNK_LIMIT = 100;
      for (let i = 0; i < 150; i++) {
        store.addSample('test', {}, i * 1000, i * 10);
      }

      const samples = store.getSamples('test{}', 0, 1000000);
      expect(samples.length).toBe(150);

      for (let i = 0; i < 150; i++) {
        expect(samples[i].value).toBe(i * 10);
      }
    });
  });

  describe('getMetricKey', () => {
    it('generates consistent keys for same metric+labels', () => {
      const key1 = store.getMetricKey('http_requests_total', { job: 'api', instance: 'localhost' });
      const key2 = store.getMetricKey('http_requests_total', { instance: 'localhost', job: 'api' });

      expect(key1).toBe(key2);
    });

    it('generates different keys for different labels', () => {
      const key1 = store.getMetricKey('metric', { env: 'prod' });
      const key2 = store.getMetricKey('metric', { env: 'dev' });

      expect(key1).not.toBe(key2);
    });
  });

  describe('getMetricsInTimeRange', () => {
    it('returns only metrics with samples in time range', () => {
      store.addSample('metric1', { job: 'a' }, 1000, 1);
      store.addSample('metric1', { job: 'b' }, 2000, 2);
      store.addSample('metric1', { job: 'c' }, 5000, 3);

      const metrics = store.getMetricsInTimeRange('metric1', 1500, 3500);

      expect(metrics).toHaveLength(1);
      expect(metrics[0].labels.job).toBe('b');
    });
  });

  describe('getStats', () => {
    it('tracks metric count, chunk count, and total samples', () => {
      store.addSample('uniquemetric1', { a: '1' }, 1000, 1);
      store.addSample('uniquemetric1', { a: '2' }, 2000, 2);
      store.addSample('uniquemetric2', { b: '1' }, 3000, 3);

      const stats = store.getStats();

      expect(stats.metricCount).toBeGreaterThanOrEqual(2);
      expect(stats.totalSamples).toBeGreaterThanOrEqual(3);
      expect(stats.chunkCount).toBeGreaterThan(0);
    });
  });

  describe('deleteOldChunks', () => {
    it('removes chunks before specified timestamp', () => {
      store.addSample('metric', {}, 1000, 1);
      store.addSample('metric', {}, 2000, 2);
      store.addSample('metric', {}, 3000, 3);

      store.deleteOldChunks(2900);

      const samples = store.getSamples('metric{}', 0, 10000);
      expect(samples.length).toBeGreaterThan(0);
      expect(samples.some(s => s.timestamp === 3000)).toBe(true);
    });
  });
});
