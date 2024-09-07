import { CRDTValue, CRDTState } from './types';

export class CRDTStore {
  private state: CRDTState = {};
  private nodeId: string;
  private clock: number = 0;
  private operationLog: Array<{ op: 'set' | 'delete', key: string, value?: any, timestamp: number }> = [];

  constructor(nodeId: string) {
    this.nodeId = nodeId;
  }

  set<T>(key: string, value: T): void {
    this.clock++;
    const timestamp = Date.now() + this.clock;

    const existing = this.state[key];

    if (!existing || timestamp > existing.timestamp ||
      (timestamp === existing.timestamp && this.nodeId > existing.nodeId)) {
      this.state[key] = {
        value,
        timestamp,
        nodeId: this.nodeId
      };

      this.operationLog.push({
        op: 'set',
        key,
        value,
        timestamp
      });
    }
  }

  get<T>(key: string): T | undefined {
    const crdt = this.state[key];
    return crdt ? crdt.value : undefined;
  }

  delete(key: string): void {
    this.clock++;
    const timestamp = Date.now() + this.clock;

    const existing = this.state[key];
    if (!existing || timestamp > existing.timestamp ||
      (timestamp === existing.timestamp && this.nodeId > existing.nodeId)) {
      delete this.state[key];

      this.operationLog.push({
        op: 'delete',
        key,
        timestamp
      });
    }
  }

  merge(remoteState: CRDTState): void {
    for (const [key, remoteValue] of Object.entries(remoteState)) {
      const local = this.state[key];

      if (!local || remoteValue.timestamp > local.timestamp ||
        (remoteValue.timestamp === local.timestamp && remoteValue.nodeId > local.nodeId)) {
        this.state[key] = remoteValue;
      }
    }
  }

  getState(): CRDTState {
    return JSON.parse(JSON.stringify(this.state));
  }

  getAllEntries(): Array<[string, any]> {
    return Object.entries(this.state).map(([key, crdt]) => [key, crdt.value]);
  }

  getOperationLog(since?: number): typeof this.operationLog {
    if (!since) return this.operationLog;
    return this.operationLog.filter(op => op.timestamp > since);
  }

  clear(): void {
    this.state = {};
    this.operationLog = [];
    this.clock = 0;
  }

  getSize(): number {
    return Object.keys(this.state).length;
  }
}
