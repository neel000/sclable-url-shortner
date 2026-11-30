const { getDockerNodes } = require('./docker');
const { getMongoRoles } = require('./mongoStatus');
const { getRedisRoles } = require('./redisStatus');
const { getKafkaRoles } = require('./kafkaStatus');

const GROUP_PATTERNS = [
  [/^app\d+$/, 'app'],
  [/^nginx/, 'edge'],
  [/^mongo\d+$/, 'mongo'],
  [/^mongo-/, 'mongo-init'],
  [/^kafka\d+$/, 'kafka'],
  [/^redis-sentinel/, 'redis-sentinel'],
  [/^redis-/, 'redis'],
];

function groupFor(name) {
  const match = GROUP_PATTERNS.find(([pattern]) => pattern.test(name));
  return match ? match[1] : 'other';
}

/**
 * Combines live Docker container state/stats with protocol-level role and
 * health checks (Mongo replica set status, Redis Sentinel view, Kafka cluster
 * metadata) into a single list, one entry per node in the stack.
 */
async function getNodes() {
  const [dockerNodes, mongoRoles, redisRoles, kafkaRoles] = await Promise.all([
    getDockerNodes(),
    getMongoRoles().catch(() => ({})),
    getRedisRoles().catch(() => ({})),
    getKafkaRoles().catch(() => ({})),
  ]);

  const roleMaps = { ...mongoRoles, ...redisRoles, ...kafkaRoles };

  const nodes = dockerNodes.map((node) => {
    const roleInfo = roleMaps[node.name];

    // A protocol-level signal (e.g. the replica set sees this member as
    // unhealthy) is more trustworthy than "the container process is running",
    // so it takes priority when available.
    let status;
    if (roleInfo && roleInfo.protocolStatus) {
      status = roleInfo.protocolStatus;
    } else if (node.health) {
      status = node.health === 'healthy' ? 'up' : 'down';
    } else {
      status = node.containerStatus === 'running' ? 'up' : 'down';
    }

    return {
      name: node.name,
      group: groupFor(node.name),
      status,
      role: roleInfo ? roleInfo.role : null,
      containerStatus: node.containerStatus,
      cpuPercent: node.cpuPercent,
      memoryUsedMB: node.memoryUsedMB,
      memoryLimitMB: node.memoryLimitMB,
      uptimeSeconds: node.uptimeSeconds,
      restartCount: node.restartCount,
    };
  });

  nodes.sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name));

  const summary = {
    total: nodes.length,
    up: nodes.filter((n) => n.status === 'up').length,
    down: nodes.filter((n) => n.status === 'down').length,
  };

  return { nodes, summary };
}

module.exports = { getNodes };
