const express = require('express');
const path = require('path');
const helmet = require('helmet');
const pinoHttp = require('pino-http');
const connectDB = require('./db/config');
const { disconnectDB } = require('./db/config');
const redisClient = require('./redis/client');
const routes = require('./routers/index.jsx');
const logger = require('./utils/logger');
const { disconnectCounter } = require('./kafka/counter');
const { disconnectEventsProducer } = require('./kafka/events');
const { startClickConsumer, stopClickConsumer } = require('./kafka/clickConsumer');
const { generalLimiter } = require('./middleware/rateLimiter');

const app = express();
const port = process.env.PORT || 8000;

app.set('trust proxy', 1);

connectDB();

// Start click consumer in the background; it will retry connecting to Kafka
// until it succeeds, so the app doesn't block startup on Kafka availability.
startClickConsumer().catch((err) => {
  logger.error({ err }, 'Failed to start click consumer - retrying with exponential backoff');
  // The consumer already has retry logic built-in, so this is just logging the final failure
});

app.use(helmet());
app.use(pinoHttp({ logger }));
app.use(express.json());
app.use(generalLimiter); // app-level middleware: applies to every route
app.use(express.static(path.join(__dirname, 'public')));
app.use('/', routes);

const server = app.listen(port, () => {
  logger.info(`Server running on port ${port}`);
});

async function shutdown(signal) {
  logger.info(`${signal} received, shutting down gracefully...`);

  // Force-exit if cleanup hangs, so the container doesn't get stuck
  const forceExitTimer = setTimeout(() => {
    logger.error('Graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, 10_000);

  try {
    await new Promise((resolve) => server.close(resolve)); // stop accepting new requests

    await Promise.all([
      disconnectCounter(),
      disconnectEventsProducer(),
      stopClickConsumer(),
      disconnectDB(),
      redisClient.quit(),
    ]);

    clearTimeout(forceExitTimer);
    logger.info('Shutdown complete');
    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, 'Error during shutdown');
    clearTimeout(forceExitTimer);
    process.exit(1);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));