const kafka = require('./client');

/**
 * Lightweight Kafka connectivity check for the /health endpoint. Uses a
 * short-lived admin connection (not the long-lived producer/consumer
 * instances elsewhere) so health checks never interfere with normal traffic.
 */
async function checkKafkaHealth() {
  const admin = kafka.admin();
  try {
    await admin.connect();
    await admin.listTopics();
    return true;
  } catch (error) {
    return false;
  } finally {
    await admin.disconnect().catch(() => {});
  }
}

module.exports = { checkKafkaHealth };
