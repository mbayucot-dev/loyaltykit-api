// Sentry bootstrap — imported first in main.ts. No-op unless SENTRY_DSN is set.
import * as Sentry from "@sentry/node";

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || "development",
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE || 0.1),
    // We run our own OpenTelemetry SDK; don't let Sentry start a second one.
    skipOpenTelemetrySetup: true,
  });
}

export { Sentry };
