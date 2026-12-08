import { describe, expect, it } from "vitest";
import { createLeadgenMetrics, MetricsRegistry } from "../src/lib/metrics.js";

describe("MetricsRegistry", () => {
  it("renders counters, gauges and histograms in Prometheus format", () => {
    const registry = new MetricsRegistry();
    const counter = registry.counter("test_total", "A counter");
    counter.inc({ host: "a.com" });
    counter.inc({ host: "a.com" }, 2);
    const gauge = registry.gauge("test_gauge", "A gauge");
    gauge.set({ queue: "discover", state: "waiting" }, 3);
    const histogram = registry.histogram("test_seconds", "A histogram", [0.1, 1]);
    histogram.observe({}, 0.05);
    histogram.observe({}, 0.5);
    histogram.observe({}, 5);

    const text = registry.render();
    expect(text).toContain("# TYPE test_total counter");
    expect(text).toContain('test_total{host="a.com"} 3');
    expect(text).toContain("# TYPE test_gauge gauge");
    expect(text).toContain('test_gauge{queue="discover",state="waiting"} 3');
    // Cumulative buckets.
    expect(text).toContain('test_seconds_bucket{le="0.1"} 1');
    expect(text).toContain('test_seconds_bucket{le="1"} 2');
    expect(text).toContain('test_seconds_bucket{le="+Inf"} 3');
    expect(text).toMatch(/test_seconds_sum \d+(\.\d+)?/);
    expect(text).toContain("test_seconds_count 3");
  });

  it("escapes label values", () => {
    const registry = new MetricsRegistry();
    registry.counter("escaped_total", "Escaped").inc({ host: 'a"b\\c' });
    expect(registry.render()).toContain('escaped_total{host="a\\"b\\\\c"} 1');
  });

  it("reuses a metric when asked for the same name twice", () => {
    const registry = new MetricsRegistry();
    registry.counter("same_total", "First").inc({}, 2);
    registry.counter("same_total", "Second").inc({}, 3);
    expect(registry.render()).toContain("same_total 5");
  });
});

describe("createLeadgenMetrics", () => {
  it("exposes every metric the service reports", () => {
    const metrics = createLeadgenMetrics();
    metrics.http429.inc({ host: "acme.com" });
    metrics.jobs.set({ queue: "discover", state: "waiting" }, 1);
    metrics.emails.set({ tier: "site_pattern", status: "valid" }, 2);
    metrics.sourceSuccessRate.set({}, 0.5);
    metrics.verificationLatency.observe({}, 0.2);
    metrics.llmTokens.inc({ direction: "input" }, 100);
    metrics.llmCost.inc({}, 0.001);

    const text = metrics.registry.render();
    for (const name of [
      "leadgen_http_429_total",
      "leadgen_queue_jobs",
      "leadgen_emails",
      "leadgen_source_success_rate",
      "leadgen_verification_duration_seconds",
      "leadgen_llm_tokens_total",
      "leadgen_llm_cost_usd_total",
    ]) {
      expect(text).toContain(name);
    }
  });
});
