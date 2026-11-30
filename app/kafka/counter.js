const kafka = require('./client');
const { PARTITION_SIZE, COUNTER_TOPIC_PARTITIONS } = require('./config');

const COUNTER_TOPIC = 'url-counter';
const PARTITION = 0;

const producer = kafka.producer();
const admin = kafka.admin();

let producerConnected = false;
let adminConnected = false;

// Seeded once at startup (see index.js) from the current MongoDB URL count,
// and added to every Kafka-derived sequence number below. This lets the
// counter "catch up" to data that exists in Mongo but wasn't created through
// this counter (direct inserts/migrations, or a freshly recreated/empty
// Kafka topic while Mongo already has documents) so new short IDs can never
// collide with existing ones.
let seedOffset = 0n;
let resolveSeedReady;
const seedReady = new Promise((resolve) => {
  resolveSeedReady = resolve;
});

/**
 * Must be called once at startup, before any /shorten or /api/count traffic
 * is served — getNextSequence()/getCurrentCount() block on this so no
 * sequence number is ever produced before the real baseline is known.
 */
function setBaseOffset(count) {
  seedOffset = BigInt(count);
  resolveSeedReady();
}

async function connectKafkaCounter() {
  const MAX_RETRIES = 10;
  const RETRY_DELAY_MS = 1000;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      await admin.connect();
      adminConnected = true;

      await admin.createTopics({
        topics: [{ topic: COUNTER_TOPIC, numPartitions: COUNTER_TOPIC_PARTITIONS, replicationFactor: PARTITION_SIZE }],
        validateOnly: false,
        timeout: 5000,
      });

      await producer.connect();
      producerConnected = true;
      console.log('Kafka counter producer connected');
      return; // success, exit retry loop
    } catch (error) {
      console.error(`Failed to connect Kafka counter (attempt ${attempt}/${MAX_RETRIES}):`, error.message);

      // Clean up partial connections
      if (adminConnected) {
        await admin.disconnect().catch(() => {});
        adminConnected = false;
      }
      if (producerConnected) {
        await producer.disconnect().catch(() => {});
        producerConnected = false;
      }

      if (attempt < MAX_RETRIES) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
      } else {
        console.error('Max retries exceeded for Kafka counter connection.');
        throw error;
      }
    }
  }
}

/**
 * Reads the current counter value directly from Kafka without producing a new
 * message, by fetching the single partition's high watermark (the offset that
 * would be assigned to the next message).
 */
async function getCurrentCount() {
  await seedReady;

  if (!producerConnected) {
    await connectKafkaCounter();
  }
  
  if (!adminConnected) {
    await admin.connect();
    adminConnected = true;
  }

  const offsets = await admin.fetchTopicOffsets(COUNTER_TOPIC);
  const partitionOffset = offsets.find((o) => o.partition === PARTITION);
  const kafkaCount = partitionOffset ? BigInt(partitionOffset.offset) : 0n;
  return seedOffset + kafkaCount;
}

async function getNextSequence() {
  await seedReady;

  if (!producerConnected) {
    await connectKafkaCounter();
  }

  const [{ baseOffset }] = await producer.send({
    topic: COUNTER_TOPIC,
    messages: [{ value: 'tick' }],
  });

  return seedOffset + BigInt(baseOffset) + 1n;
}

async function disconnectCounter() {
  if (producerConnected) {
    await producer.disconnect();
    producerConnected = false;
  }
  if (adminConnected) {
    await admin.disconnect();
    adminConnected = false;
  }
}

module.exports = { connectKafkaCounter, getNextSequence, getCurrentCount, disconnectCounter, setBaseOffset };

