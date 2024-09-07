import { AlertRule, Alert, Label } from './types';
import { PromQLEngine, QueryOptions } from './promql-engine';
import { MatchingEngine } from './matching-engine';

export type AlertState = 'pending' | 'firing' | 'resolved';

interface AlertInstance {
  key: string;
  ruleName: string;
  labels: Label;
  state: AlertState;
  startsAt: number;
  endsAt?: number;
  value: number;
  consecutiveMatches: number;
}

export class AlertingEngine {
  private alerts: Map<string, AlertInstance> = new Map();
  private alertRules: AlertRule[] = [];
  private instrumentationMetrics = {
    evaluations: 0,
    alertsFired: 0,
    alertsResolved: 0,
    totalDuration: 0,
    p99Duration: 0,
    durations: [] as number[]
  };

  constructor(
    private promqlEngine: PromQLEngine,
    private matcher: MatchingEngine
  ) {}

  addRule(rule: AlertRule): void {
    this.alertRules.push(rule);
  }

  async evaluate(): Promise<Alert[]> {
    const start = performance.now();
    this.instrumentationMetrics.evaluations++;

    const firedAlerts: Alert[] = [];
    const now = Date.now();

    for (const rule of this.alertRules) {
      try {
        const options: QueryOptions = {
          start: now - 60000,
          end: now,
          step: 1000
        };

        const results = await this.promqlEngine.query(rule.expr, options);

        // Check each result against the rule
        for (const result of results) {
          const alertKey = this.generateAlertKey(rule.name, result.metric);
          let instance = this.alerts.get(alertKey);

          if (!instance) {
            instance = {
              key: alertKey,
              ruleName: rule.name,
              labels: { ...result.metric, ...rule.labels },
              state: 'pending',
              startsAt: now,
              value: this.extractValue(result),
              consecutiveMatches: 1
            };
            this.alerts.set(alertKey, instance);
          } else {
            instance.consecutiveMatches++;
            instance.value = this.extractValue(result);
          }

          // Transition logic: pending -> firing after duration
          if (instance.state === 'pending' && now - instance.startsAt >= rule.duration) {
            instance.state = 'firing';
            this.instrumentationMetrics.alertsFired++;

            firedAlerts.push({
              name: rule.name,
              labels: { ...result.metric, ...rule.labels },
              state: 'firing',
              startsAt: instance.startsAt,
              value: instance.value
            });
          } else if (instance.state === 'firing') {
            firedAlerts.push({
              name: rule.name,
              labels: { ...result.metric, ...rule.labels },
              state: 'firing',
              startsAt: instance.startsAt,
              value: instance.value
            });
          }
        }

        // Resolve alerts that no longer match
        for (const [alertKey, instance] of this.alerts) {
          if (instance.ruleName !== rule.name) continue;

          const stillMatches = results.some(r =>
            this.generateAlertKey(rule.name, r.metric) === alertKey
          );
          if (stillMatches) continue;

          if (instance.state === 'firing') {
            instance.state = 'resolved';
            instance.endsAt = now;
            this.instrumentationMetrics.alertsResolved++;

            firedAlerts.push({
              name: rule.name,
              labels: instance.labels,
              state: 'resolved',
              startsAt: instance.startsAt,
              endsAt: instance.endsAt,
              value: instance.value
            });

            // Clean up resolved alerts after 30 minutes
            setTimeout(() => this.alerts.delete(alertKey), 30 * 60 * 1000);
          } else if (instance.state === 'pending') {
            // Pending alerts that stop matching reset immediately
            this.alerts.delete(alertKey);
          }
        }
      } catch (error) {
        console.error(`Error evaluating alert rule ${rule.name}:`, error);
      }
    }

    const duration = performance.now() - start;
    this.recordDuration(duration);

    return firedAlerts;
  }

  private generateAlertKey(ruleName: string, metric: any): string {
    const labelStr = JSON.stringify(metric);
    return `${ruleName}:${labelStr}`;
  }

  private extractValue(result: any): number {
    if (result.values && result.values.length > 0) {
      return parseFloat(result.values[result.values.length - 1][1]);
    }
    return 0;
  }

  private recordDuration(duration: number): void {
    this.instrumentationMetrics.totalDuration += duration;
    this.instrumentationMetrics.durations.push(duration);

    if (this.instrumentationMetrics.durations.length > 1000) {
      this.instrumentationMetrics.durations = this.instrumentationMetrics.durations.slice(-1000);
    }

    const sorted = [...this.instrumentationMetrics.durations].sort((a, b) => a - b);
    const idx99 = Math.floor(sorted.length * 0.99);
    this.instrumentationMetrics.p99Duration = sorted[idx99] || 0;
  }

  getAlerts(): Alert[] {
    const alerts: Alert[] = [];

    for (const [, instance] of this.alerts) {
      if (instance.state !== 'resolved' || (instance.endsAt && Date.now() - instance.endsAt < 30 * 60 * 1000)) {
        alerts.push({
          name: instance.ruleName,
          labels: instance.labels,
          state: instance.state,
          startsAt: instance.startsAt,
          endsAt: instance.endsAt,
          value: instance.value
        });
      }
    }

    return alerts;
  }

  getMetrics() {
    return {
      evaluations: this.instrumentationMetrics.evaluations,
      alertsFired: this.instrumentationMetrics.alertsFired,
      alertsResolved: this.instrumentationMetrics.alertsResolved,
      averageDuration: this.instrumentationMetrics.evaluations > 0
        ? this.instrumentationMetrics.totalDuration / this.instrumentationMetrics.evaluations
        : 0,
      p99Duration: this.instrumentationMetrics.p99Duration
    };
  }
}
