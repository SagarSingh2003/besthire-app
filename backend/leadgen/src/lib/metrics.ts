// Prometheus text-format metrics without an extra dependency:
// counters, gauges and histograms rendered at scrape time.

export type Labels = Record<string, string>;

const escapeLabelValue = (value: string): string =>
  value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n");

function formatLabels(labels: Labels): string {
  const entries = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b));
  if (entries.length === 0) return "";
  return `{${entries
    .map(([key, value]) => `${key}="${escapeLabelValue(value)}"`)
    .join(",")}}`;
}

const labelKey = (labels: Labels): string =>
  JSON.stringify(Object.entries(labels).sort(([a], [b]) => a.localeCompare(b)));

interface Sample {
  labels: Labels;
  value: number;
}

abstract class Metric {
  protected readonly samples = new Map<string, Sample>();

  constructor(
    readonly name: string,
    readonly help: string,
  ) {}

  protected sample(labels: Labels): Sample {
    const key = labelKey(labels);
    let sample = this.samples.get(key);
    if (!sample) {
      sample = { labels, value: 0 };
      this.samples.set(key, sample);
    }
    return sample;
  }

  abstract render(): string[];
}

export class Counter extends Metric {
  inc(labels: Labels = {}, amount = 1): void {
    this.sample(labels).value += amount;
  }

  get(labels: Labels = {}): number {
    return this.samples.get(labelKey(labels))?.value ?? 0;
  }

  render(): string[] {
    return [
      `# HELP ${this.name} ${this.help}`,
      `# TYPE ${this.name} counter`,
      ...[...this.samples.values()].map(
        (sample) => `${this.name}${formatLabels(sample.labels)} ${sample.value}`,
      ),
    ];
  }
}

export class Gauge extends Metric {
  set(labels: Labels, value: number): void {
    this.sample(labels).value = value;
  }

  inc(labels: Labels = {}, amount = 1): void {
    this.sample(labels).value += amount;
  }

  dec(labels: Labels = {}, amount = 1): void {
    this.sample(labels).value -= amount;
  }

  get(labels: Labels = {}): number {
    return this.samples.get(labelKey(labels))?.value ?? 0;
  }

  render(): string[] {
    return [
      `# HELP ${this.name} ${this.help}`,
      `# TYPE ${this.name} gauge`,
      ...[...this.samples.values()].map(
        (sample) => `${this.name}${formatLabels(sample.labels)} ${sample.value}`,
      ),
    ];
  }
}

interface HistogramSample {
  labels: Labels;
  bucketCounts: number[];
  sum: number;
  count: number;
}

export class Histogram extends Metric {
  private readonly buckets: number[];
  private readonly histogramSamples = new Map<string, HistogramSample>();

  constructor(
    name: string,
    help: string,
    buckets: number[] = [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
  ) {
    super(name, help);
    this.buckets = [...buckets].sort((a, b) => a - b);
  }

  observe(labels: Labels, value: number): void {
    const key = labelKey(labels);
    let sample = this.histogramSamples.get(key);
    if (!sample) {
      sample = {
        labels,
        bucketCounts: this.buckets.map(() => 0),
        sum: 0,
        count: 0,
      };
      this.histogramSamples.set(key, sample);
    }
    this.buckets.forEach((bucket, index) => {
      if (value <= bucket) {
        const current = sample.bucketCounts[index] ?? 0;
        sample.bucketCounts[index] = current + 1;
      }
    });
    sample.sum += value;
    sample.count += 1;
  }

  render(): string[] {
    const lines = [`# HELP ${this.name} ${this.help}`, `# TYPE ${this.name} histogram`];
    for (const sample of this.histogramSamples.values()) {
      this.buckets.forEach((bucket, index) => {
        lines.push(
          `${this.name}_bucket${formatLabels({ ...sample.labels, le: String(bucket) })} ${
            sample.bucketCounts[index] ?? 0
          }`,
        );
      });
      lines.push(
        `${this.name}_bucket${formatLabels({ ...sample.labels, le: "+Inf" })} ${sample.count}`,
      );
      lines.push(`${this.name}_sum${formatLabels(sample.labels)} ${sample.sum}`);
      lines.push(`${this.name}_count${formatLabels(sample.labels)} ${sample.count}`);
    }
    return lines;
  }
}

/** Holds every metric of the service and renders one Prometheus exposition. */
export class MetricsRegistry {
  private readonly metrics = new Map<string, Metric>();

  counter(name: string, help: string): Counter {
    return this.getOrCreate(name, () => new Counter(name, help));
  }

  gauge(name: string, help: string): Gauge {
    return this.getOrCreate(name, () => new Gauge(name, help));
  }

  histogram(name: string, help: string, buckets?: number[]): Histogram {
    return this.getOrCreate(name, () => new Histogram(name, help, buckets));
  }

  private getOrCreate<T extends Metric>(name: string, create: () => T): T {
    const existing = this.metrics.get(name);
    if (existing) return existing as T;
    const metric = create();
    this.metrics.set(name, metric);
    return metric;
  }

  render(): string {
    return `${[...this.metrics.values()].flatMap((metric) => metric.render()).join("\n")}\n`;
  }
}

/** Every metric this service exposes. */
export interface LeadgenMetrics {
  registry: MetricsRegistry;
  http429: Counter;
  jobs: Gauge;
  emails: Gauge;
  sourceSuccessRate: Gauge;
  verificationLatency: Histogram;
  llmTokens: Counter;
  llmCost: Counter;
}

export function createLeadgenMetrics(): LeadgenMetrics {
  const registry = new MetricsRegistry();
  return {
    registry,
    http429: registry.counter("leadgen_http_429_total", "HTTP 429/503 responses per host"),
    jobs: registry.gauge("leadgen_queue_jobs", "BullMQ jobs by queue and state"),
    emails: registry.gauge("leadgen_emails", "Founder emails by tier and status"),
    sourceSuccessRate: registry.gauge(
      "leadgen_source_success_rate",
      "Share of recent source runs without errors",
    ),
    verificationLatency: registry.histogram(
      "leadgen_verification_duration_seconds",
      "Email verification latency in seconds",
      [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
    ),
    llmTokens: registry.counter("leadgen_llm_tokens_total", "LLM tokens by direction"),
    llmCost: registry.counter("leadgen_llm_cost_usd_total", "Estimated LLM cost in USD"),
  };
}
