import * as Sentry from '@sentry/nestjs';

Sentry.init({
  dsn:
    process.env.SENTRY_DSN ??
    'https://a8655ec7a64ab98e632123390d8cd553@o4512005652414464.ingest.us.sentry.io/4512016832397312',
  environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV,
  // Profiling e tracing em 100% aumentavam o cold start e o trabalho de cada
  // invocação serverless. Erros continuam sendo capturados normalmente.
  tracesSampleRate: 0.1,
  sendDefaultPii: false,
});
