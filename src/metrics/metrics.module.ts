import { Global, Module } from "@nestjs/common";
import { PrometheusModule, makeCounterProvider } from "@willsoto/nestjs-prometheus";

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
];

@Global()
@Module({
  imports: [PrometheusModule.register()], // exposes /metrics + default Node/process metrics
  providers: metricProviders,
  exports: metricProviders,
})
export class MetricsModule {}
