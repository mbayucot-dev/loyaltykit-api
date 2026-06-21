import { Controller, Global, Module, VERSION_NEUTRAL } from "@nestjs/common";
import {
  PrometheusModule,
  PrometheusController,
  makeCounterProvider,
  makeGaugeProvider,
  makeHistogramProvider,
} from "@willsoto/nestjs-prometheus";

// URI versioning would otherwise push the scrape path to /api/v1/metrics. Prometheus scrape
// targets are conventionally unversioned, so pin the controller to a version-neutral route
// — it serves at /api/metrics regardless of the default API version.
@Controller({ version: VERSION_NEUTRAL })
class MetricsController extends PrometheusController {}

// Custom business/infra metrics (default process + HTTP metrics come from PrometheusModule).
const metricProviders = [
  makeCounterProvider({
    name: "rewards_issued_total",
    help: "Total rewards issued by the issuance worker",
  }),
  makeCounterProvider({
    name: "cache_requests_total",
    help: "Cache lookups by result",
    labelNames: ["result"], // hit | miss
  }),
  makeCounterProvider({
    name: "issuance_jobs_failed_total",
    help: "Issuance jobs that exhausted their retries (dead-lettered)",
  }),
  makeCounterProvider({
    name: "points_balance_drift_total",
    help: "Members whose cached pointsBalance diverged from their transaction ledger",
  }),
  // Queue depth gauge: sampled every 30 s by QueueMetricsService.
  // Labels: queue (issuance | dead-letter), state (waiting | active | failed | delayed).
  makeGaugeProvider({
    name: "bullmq_queue_depth",
    help: "Number of BullMQ jobs in each state per queue",
    labelNames: ["queue", "state"],
  }),
  // Issuance batch processing duration — p50/p95/p99 surfaced in Grafana.
  makeHistogramProvider({
    name: "issuance_batch_duration_seconds",
    help: "Time taken to process a single issuance batch job",
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  }),
];

@Global()
@Module({
  imports: [PrometheusModule.register({ controller: MetricsController })], // exposes /metrics + default Node/process metrics
  providers: metricProviders,
  exports: metricProviders,
})
export class MetricsModule {}
