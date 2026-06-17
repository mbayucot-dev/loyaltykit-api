// OpenTelemetry bootstrap — MUST be imported before any instrumented module (see main.ts).
// No-op unless OTEL_EXPORTER_OTLP_ENDPOINT is set, so local/dev/test are unaffected.
import { NodeSDK } from "@opentelemetry/sdk-node";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";

const endpoint = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;

if (endpoint) {
  const sdk = new NodeSDK({
    serviceName: process.env.OTEL_SERVICE_NAME || "loyaltykit-api",
    traceExporter: new OTLPTraceExporter({ url: `${endpoint}/v1/traces` }),
    // Auto-instruments HTTP, Express, ioredis, pg/Prisma → a full request→DB→queue trace.
    instrumentations: [getNodeAutoInstrumentations()],
  });
  sdk.start();
  process.on("SIGTERM", () => void sdk.shutdown());
  // eslint-disable-next-line no-console
  console.log(`OpenTelemetry tracing → ${endpoint}`);
}
