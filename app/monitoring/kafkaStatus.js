const net = require('net');
const kafka = require('../kafka/client');

const PROBE_TIMEOUT_MS = 1500;

function probeBroker(host, port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port, timeout: PROBE_TIMEOUT_MS });
    const finish = (isUp) => {
      socket.destroy();
      resolve(isUp);
    };
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

/**
 * Role/health per Kafka broker, keyed by hostname (e.g. "kafka1"). Cluster
 * metadata alone can still list a broker that's actually unreachable, so each
 * broker is cross-checked with a raw TCP probe rather than trusted blindly.
 */
async function getKafkaRoles() {
  const roles = {};
  const admin = kafka.admin();
  let brokers = [];

  try {
    await admin.connect();
    const clusterInfo = await admin.describeCluster();
    brokers = clusterInfo.brokers;

    brokers.forEach((broker) => {
      roles[broker.host] = {
        role: broker.nodeId === clusterInfo.controller ? 'broker (controller)' : 'broker',
      };
    });
  } catch (error) {
    // Whole cluster unreachable from here — individual TCP probes below
    // (against the statically configured broker list) are the fallback.
  } finally {
    await admin.disconnect().catch(() => {});
  }

  const knownBrokers =
    brokers.length > 0
      ? brokers
      : (process.env.KAFKA_BROKER || '').split(',').map((hostPort) => {
          const [host, port] = hostPort.trim().split(':');
          return { host, port: Number(port) };
        });

  await Promise.all(
    knownBrokers.map(async (broker) => {
      const isReachable = await probeBroker(broker.host, broker.port);
      roles[broker.host] = {
        ...(roles[broker.host] || { role: 'broker' }),
        protocolStatus: isReachable ? 'up' : 'down',
      };
    })
  );

  return roles;
}

module.exports = { getKafkaRoles };
