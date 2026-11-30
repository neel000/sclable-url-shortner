const kafka = require('./client');
const { PARTITION_SIZE } = require('./config');

const CLICK_EVENTS_TOPIC = 'url-clicks';

const producer = kafka.producer();
let producerConnected = false;

async function connectEventsProducer() {
  const MAX_RETRIES = 10;
  const RETRY_DELAY_MS = 1000;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      const admin = kafka.admin();
      await admin.connect();
      await admin.createTopics({
        topics: [{ topic: CLICK_EVENTS_TOPIC, numPartitions: PARTITION_SIZE, replicationFactor: PARTITION_SIZE }],
        validateOnly: false,
        timeout: 5000,
      });
      await admin.disconnect();

      await producer.connect();
      producerConnected = true;
      console.log('Kafka click-events producer connected');
      return; // success, exit retry loop
    } catch (error) {
      console.error(`Failed to connect click-events producer (attempt ${attempt}/${MAX_RETRIES}):`, error.message);

      if (producerConnected) {
        await producer.disconnect().catch(() => {});
        producerConnected = false;
      }

      if (attempt < MAX_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      } else {
        console.error('Max retries exceeded for click-events producer connection.');
        throw error;
      }
    }
  }
}

/**
 * Publishes a click event. Called from the hot redirect path, so it must stay
 * fast and must never block the redirect response on analytics processing
 * (that happens later, asynchronously, in the consumer).
 */
async function publishClickEvent(event) {
  if (!producerConnected) {
    await connectEventsProducer();
  }

  await producer.send({
    topic: CLICK_EVENTS_TOPIC,
    // Keying by shortId keeps all clicks for the same short url on one
    // partition, so the consumer processes them in the order they happened.
    messages: [{ key: event.shortId, value: JSON.stringify(event) }],
  });
}

async function disconnectEventsProducer() {
  if (producerConnected) {
    await producer.disconnect();
    producerConnected = false;
  }
}

module.exports = { connectEventsProducer, publishClickEvent, disconnectEventsProducer };
