const express = require('express');
const path = require('path');
const helmet = require('helmet');
const pinoHttp = require('pino-http');
const connectDB = require('./db/config');
const { disconnectDB } = require('./db/config');
const redisClient = require('./redis/client');
const routes = require('./routers/index.jsx');
const logger = require('./utils/logger');
const Url = require('./db/schema');
const { connectKafkaCounter, disconnectCounter, setBaseOffset } = require('./kafka/counter');
const { disconnectEventsProducer } = require('./kafka/events');
const { startClickConsumer, stopClickConsumer } = require('./kafka/clickConsumer');
const { generalLimiter } = require('./middleware/rateLimiter');

const app = express();
const port = process.env.PORT || 8000;

app.set('trust proxy', 1);

// connectDB() resolves once Mongo is connected (it never rejects — it exits
// the process on failure instead), so its promise is reused below both to
// start Kafka's counter connection and to seed the counter's base offset.
const dbReady = connectDB();
connectKafkaCounter().catch((err) => {
  logger.error({ err }, 'Failed to connect Kafka counter at startup - will retry lazily on first use');
});

// Seed the counter from the current MongoDB URL count once Mongo is connected,
// so a short ID generated via Kafka can never collide with a document that
// exists in Mongo but wasn't created through this counter (e.g. direct
// inserts/migrations, or a freshly recreated/empty Kafka topic while Mongo
// already has data). getNextSequence()/getCurrentCount() block until this
// resolves, so no sequence number is ever produced before the real baseline
// is known.
dbReady.then(async () => {
  try {
    const existingCount = await Url.countDocuments();
    setBaseOffset(existingCount);
    logger.info({ existingCount }, 'Seeded Kafka counter base offset from existing Mongo URL count');
  } catch (err) {
    logger.error({ err }, 'Failed to seed counter base offset from Mongo count - defaulting to 0');
    setBaseOffset(0);
  }
});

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