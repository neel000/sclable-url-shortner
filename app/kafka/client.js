const { Kafka, logLevel } = require('kafkajs');

// Supports a comma-separated list of brokers (e.g. "kafka1:9092,kafka2:9092,kafka3:9092")
// so the client can discover the cluster even if one broker is temporarily down.
const brokers = (process.env.KAFKA_BROKER || 'localhost:9092').split(',').map((b) => b.trim());

const kafka = new Kafka({
  clientId: 'url-shortener',
  brokers,
  logLevel: logLevel.ERROR,
  // Fail fast instead of kafkajs's default long exponential backoff, so a real
  // Kafka outage surfaces as a quick error on /shorten instead of a ~36s hang.
  requestTimeout: 5000,
  retry: {
    retries: 2,
    initialRetryTime: 200,
    maxRetryTime: 2000,
  },
});

module.exports = kafka;
