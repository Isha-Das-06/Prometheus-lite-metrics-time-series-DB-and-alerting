import zlib from 'zlib';
import { promisify } from 'util';
import { Sample, Metric, ChunkedMetric, Chunk } from './types';

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

const CHUNK_SIZE_LIMIT = 10000; // Max samples per chunk
const COMPRESSION_THRESHOLD = 100; // Compress if samples exceed this

interface ChunkData {
  samples: Array<{ timestamp: number; value: number }>;
}

export class TimeSeriesStore {
  private metrics: Map<string, ChunkedMetric> = new Map();
  private chunkData: Map<string, ChunkData[]> = new Map();

  getMetricKey(name: string, labels: Record<string, string>): string {
    const sortedLabels = Object.keys(labels)
      .sort()
      .map(k => `${k}=${labels[k]}`)
      .join(',');
    return `${name}{${sortedLabels}}`;
  }

  addSample(name: string, labels: Record<string, string>, timestamp: number, value: number): void {
    const key = this.getMetricKey(name, labels);

    if (!this.metrics.has(key)) {
      this.metrics.set(key, {
        name,
        labels,
        chunks: []
      });
      this.chunkData.set(key, []);
    }

    const metric = this.metrics.get(key)!;
    const chunks = this.chunkData.get(key)!;

    if (!metric.chunks.length || this.isChunkFull(metric.chunks[metric.chunks.length - 1])) {
      metric.chunks.push({
        startTime: timestamp,
        endTime: timestamp,
        compressedData: Buffer.alloc(0),
        count: 0
      });
      chunks.push({ samples: [] });
    }

    const lastChunk = metric.chunks[metric.chunks.length - 1];
    const lastData = chunks[chunks.length - 1];

    lastChunk.endTime = timestamp;
    lastChunk.count++;
    lastData.samples.push({ timestamp, value });
  }

  private isChunkFull(chunk: Chunk): boolean {
    return chunk.count >= CHUNK_SIZE_LIMIT;
  }

  async compressChunks(key: string): Promise<void> {
    const metric = this.metrics.get(key);
    const chunks = this.chunkData.get(key);
    if (!metric || !chunks) return;

    for (let i = 0; i < metric.chunks.length; i++) {
      const chunk = metric.chunks[i];
      const data = chunks[i];

      if (chunk.count >= COMPRESSION_THRESHOLD && chunk.compressedData.length === 0) {
        const serialized = JSON.stringify(data);
        chunk.compressedData = await gzip(serialized);
      }
    }
  }

  async decompressChunk(chunk: Chunk): Promise<ChunkData | null> {
    if (chunk.compressedData.length === 0) return null;
    const data = await gunzip(chunk.compressedData);
    return JSON.parse(data.toString());
  }

  getSamples(key: string, startTime: number, endTime: number): Array<{ timestamp: number; value: number }> {
    const metric = this.metrics.get(key);
    const chunks = this.chunkData.get(key);
    if (!metric || !chunks) return [];

    const samples: Array<{ timestamp: number; value: number }> = [];

    for (let i = 0; i < metric.chunks.length; i++) {
      const chunk = metric.chunks[i];
      const data = chunks[i];

      if (chunk.startTime <= endTime && chunk.endTime >= startTime) {
        samples.push(
          ...data.samples.filter(s => s.timestamp >= startTime && s.timestamp <= endTime)
        );
      }
    }

    return samples;
  }

  getMetric(key: string): ChunkedMetric | undefined {
    return this.metrics.get(key);
  }

  getMetricsByName(name: string): ChunkedMetric[] {
    return Array.from(this.metrics.values()).filter(m => m.name === name);
  }

  getAllMetrics(): ChunkedMetric[] {
    return Array.from(this.metrics.values());
  }

  getMetricsInTimeRange(name: string, startTime: number, endTime: number): ChunkedMetric[] {
    return this.getMetricsByName(name).filter(metric => {
      return metric.chunks.some(chunk =>
        chunk.startTime <= endTime && chunk.endTime >= startTime
      );
    });
  }

  deleteOldChunks(beforeTimestamp: number): void {
    for (const [key, metric] of this.metrics) {
      const data = this.chunkData.get(key) || [];
      // chunks and chunkData are parallel arrays — filter them in tandem
      const keep = metric.chunks.map(chunk => chunk.endTime >= beforeTimestamp);
      metric.chunks = metric.chunks.filter((_, i) => keep[i]);
      this.chunkData.set(key, data.filter((_, i) => keep[i]));

      if (metric.chunks.length === 0) {
        this.metrics.delete(key);
        this.chunkData.delete(key);
      }
    }
  }

  getStats(): {
    metricCount: number;
    chunkCount: number;
    totalSamples: number;
  } {
    let chunkCount = 0;
    let totalSamples = 0;

    for (const metric of this.metrics.values()) {
      chunkCount += metric.chunks.length;
      totalSamples += metric.chunks.reduce((sum, c) => sum + c.count, 0);
    }

    return {
      metricCount: this.metrics.size,
      chunkCount,
      totalSamples
    };
  }
}
