import { MatchingEngine } from '../matching-engine';

describe('MatchingEngine', () => {
  let engine: MatchingEngine;

  beforeEach(() => {
    engine = new MatchingEngine();
  });

  describe('parseMatchers', () => {
    it('parses equality matchers', () => {
      const matchers = engine.parseMatchers('job="prometheus",env="prod"');

      expect(matchers).toHaveLength(2);
      expect(matchers[0]).toEqual({ name: 'job', value: 'prometheus', type: 'eq' });
      expect(matchers[1]).toEqual({ name: 'env', value: 'prod', type: 'eq' });
    });

    it('parses not-equal matchers', () => {
      const matchers = engine.parseMatchers('env!="dev"');

      expect(matchers).toHaveLength(1);
      expect(matchers[0].type).toBe('neq');
    });

    it('parses regex matchers', () => {
      const matchers = engine.parseMatchers('job=~"api.*"');

      expect(matchers).toHaveLength(1);
      expect(matchers[0].type).toBe('re');
    });

    it('parses negated regex matchers', () => {
      const matchers = engine.parseMatchers('job!~"test.*"');

      expect(matchers).toHaveLength(1);
      expect(matchers[0].type).toBe('nre');
    });
  });

  describe('matches', () => {
    it('matches equal labels', () => {
      const matchers = engine.parseMatchers('job="api"');
      const result = engine.matches({ job: 'api', instance: 'localhost' }, matchers);

      expect(result).toBe(true);
    });

    it('fails on non-matching equal labels', () => {
      const matchers = engine.parseMatchers('job="api"');
      const result = engine.matches({ job: 'web', instance: 'localhost' }, matchers);

      expect(result).toBe(false);
    });

    it('matches regex patterns', () => {
      const matchers = engine.parseMatchers('job=~"api.*"');

      expect(engine.matches({ job: 'api-server' }, matchers)).toBe(true);
      expect(engine.matches({ job: 'api' }, matchers)).toBe(true);
      expect(engine.matches({ job: 'web-server' }, matchers)).toBe(false);
    });

    it('handles missing labels', () => {
      const matchers = engine.parseMatchers('missing_label="value"');
      const result = engine.matches({ job: 'api' }, matchers);

      expect(result).toBe(false);
    });

    it('matches multiple conditions (AND logic)', () => {
      const matchers = engine.parseMatchers('job="api",env="prod"');
      const labels = { job: 'api', env: 'prod', instance: 'localhost' };

      expect(engine.matches(labels, matchers)).toBe(true);

      expect(engine.matches({ job: 'api', env: 'dev' }, matchers)).toBe(false);
    });
  });

  describe('filterMetrics', () => {
    it('filters metrics by matchers', () => {
      const metrics = [
        { name: 'metric', labels: { job: 'api', env: 'prod' }, chunks: [] },
        { name: 'metric', labels: { job: 'web', env: 'prod' }, chunks: [] },
        { name: 'metric', labels: { job: 'api', env: 'dev' }, chunks: [] }
      ];

      const matchers = engine.parseMatchers('job="api"');
      const filtered = engine.filterMetrics(metrics, matchers);

      expect(filtered).toHaveLength(2);
      expect(filtered.every(m => m.labels.job === 'api')).toBe(true);
    });
  });

  describe('instrumentation', () => {
    it('tracks match attempts and durations', () => {
      engine.reset();

      for (let i = 0; i < 100; i++) {
        engine.matches({ job: 'api' }, engine.parseMatchers('job="api"'));
      }

      const metrics = engine.getMetrics();
      expect(metrics.matchAttempts).toBe(100);
      expect(metrics.averageDuration).toBeGreaterThan(0);
      expect(metrics.p99Duration).toBeGreaterThan(0);
    });
  });
});
