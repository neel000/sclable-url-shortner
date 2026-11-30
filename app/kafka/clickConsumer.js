const kafka = require('./client');
const Url = require('../db/schema');
const ClickEvent = require('../db/clickEvent');
const { PARTITION_SIZE } = require('./config');

const CLICK_EVENTS_TOPIC = 'url-clicks';
const DLQ_TOPIC = 'url-clicks-dlq';
const CONSUMER_GROUP = 'url-clicks-consumer';
const MAX_RETRIES = 3;
const RETRY_DELAY_MS = 300;

const consumer = kafka.consumer({ groupId: CONSUMER_GROUP });
const dlqProducer = kafka.producer();
let dlqProducerConnected = false;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function processClickEvent(rawValue) {
  const event = JSON.parse(rawValue);

  await Promise.all([
    Url.findOneAndUpdate({ shortId: event.shortId }, { $inc: { clicks: 1 } }),
    ClickEvent.create(event),
  ]);
}

/**
 * Routes a message that failed every retry attempt to a separate dead-letter
 * topic instead of silently dropping it or blocking the partition forever on
 * a message that will never succeed (e.g. malformed payload).
 */
async function sendToDeadLetterQueue(rawValue, error) {
  if (!dlqProducerConnected) {
    await dlqProducer.connect();
    dlqProducerConnected = true;
  }

  await dlqProducer.send({
    topic: DLQ_TOPIC,
    messages: [
      {
        value: JSON.stringify({
          originalMessage: rawValue,
          error: error.message,
          failedAt: new Date().toISOString(),
        }),
      },
    ],
  });
}

/**
 * Runs in the background, independent of the request/response cycle: consumes
 * click events published by the redirect route and performs the "expensive"
 * analytics writes (click counter increment + detailed event log) off the hot
 * path, so redirects stay fast regardless of analytics write volume.
 */
async function startClickConsumer() {
  const MAX_STARTUP_RETRIES = 10;
  const STARTUP_RETRY_DELAY_MS = 2000;

  for (let attempt = 1; attempt <= MAX_STARTUP_RETRIES; attempt += 1) {
    try {
      const admin = kafka.admin();
      await admin.connect();
      await admin.createTopics({
        topics: [
          { topic: CLICK_EVENTS_TOPIC, numPartitions: PARTITION_SIZE, replicationFactor: PARTITION_SIZE },
          { topic: DLQ_TOPIC, numPartitions: 1, replicationFactor: PARTITION_SIZE },
        ],
        validateOnly: false,
        timeout: 5000,
      });
      await admin.disconnect();

      await consumer.connect();
      await consumer.subscribe({ topic: CLICK_EVENTS_TOPIC, fromBeginning: false });

      await consumer.run({
        eachMessage: async ({ message }) => {
          const rawValue = message.value.toString();
          let lastError;

          // Retry transient failures (e.g. a brief Mongo hiccup) a few times
          // before giving up on this message.
          for (let retryAttempt = 1; retryAttempt <= MAX_RETRIES; retryAttempt += 1) {
            try {
              await processClickEvent(rawValue);
              return; // success: offset commits normally, move on to next message
            } catch (error) {
              lastError = error;
              console.error(`Click event processing failed (attempt ${retryAttempt}/${MAX_RETRIES}):`, error.message);
              if (retryAttempt < MAX_RETRIES) {
                await sleep(RETRY_DELAY_MS * retryAttempt);
              }
            }
          }

          // Retries exhausted: move to the DLQ so the bad message never blocks
          // this partition, and the failure is still recorded instead of lost.
          try {
            await sendToDeadLetterQueue(rawValue, lastError);
            console.error('Click event moved to DLQ after exhausting retries:', lastError.message);
          } catch (dlqError) {
            console.error('Failed to publish to DLQ, event lost:', dlqError.message);
          }
        },
      });

      console.log('Kafka click-events consumer started');
      return; // success, exit retry loop
    } catch (error) {
      console.error(`Failed to start click consumer (attempt ${attempt}/${MAX_STARTUP_RETRIES}):`, error.message);
      if (attempt < MAX_STARTUP_RETRIES) {
        await sleep(STARTUP_RETRY_DELAY_MS);
      } else {
        console.error('Max startup retries exceeded for click consumer. It will not process clicks until reconnected.');
      }
    }
  }
}

async function stopClickConsumer() {
  await consumer.disconnect();
  if (dlqProducerConnected) {
    await dlqProducer.disconnect();
    dlqProducerConnected = false;
  }
}

module.exports = { startClickConsumer, stopClickConsumer };

