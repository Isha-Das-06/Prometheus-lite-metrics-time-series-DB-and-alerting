export interface Label {
  [key: string]: string;
}

export interface Sample {
  timestamp: number;
  value: number;
}

export interface Metric {
  name: string;
  labels: Label;
  samples: Sample[];
  type: 'gauge' | 'counter' | 'histogram' | 'summary';
}

export interface MetricFamily {
  name: string;
  help: string;
  type: 'GAUGE' | 'COUNTER' | 'HISTOGRAM' | 'SUMMARY';
  metrics: Metric[];
}

export interface ChunkedMetric {
  name: string;
  labels: Label;
  chunks: Chunk[];
}

export interface Chunk {
  startTime: number;
  endTime: number;
  compressedData: Buffer;
  count: number;
}

export interface QueryResult {
  metric: {
    __name__: string;
    [key: string]: string;
  };
  values: Array<[number, string]>;
}

export interface MatrixResult {
  metric: {
    __name__: string;
    [key: string]: string;
  };
  values: Array<[number, string]>;
}

export interface VectorResult {
  metric: {
    __name__: string;
    [key: string]: string;
  };
  value: [number, string];
}

export interface AlertRule {
  name: string;
  expr: string;
  duration: number;
  annotations: Label;
  labels: Label;
}

export interface Alert {
  name: string;
  labels: Label;
  state: 'pending' | 'firing' | 'resolved';
  startsAt: number;
  endsAt?: number;
  value: number;
}

export interface CRDTValue<T> {
  value: T;
  timestamp: number;
  nodeId: string;
}

export interface CRDTState {
  [key: string]: CRDTValue<any>;
}

export interface MatcherRule {
  labels: Label;
  operator: 'eq' | 'neq' | 're' | 'nre';
}
