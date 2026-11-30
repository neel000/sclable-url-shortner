const dns = require('dns').promises;
const Redis = require('ioredis');

const SENTINEL_NAME = process.env.REDIS_SENTINEL_NAME || 'mymaster';
const PROBE_TIMEOUT_MS = 1500;

function parseSentinels() {
  if (!process.env.REDIS_SENTINELS) return [];
  return process.env.REDIS_SENTINELS.split(',').map((hostPort) => {
    const [host, port] = hostPort.trim().split(':');
    return { host, port: Number(port) };
  });
}

// SENTINEL commands reply with flat [key1, value1, key2, value2, ...] arrays.
function toObject(flatArray) {
  const obj = {};
  for (let i = 0; i < flatArray.length; i += 2) {
    obj[flatArray[i]] = flatArray[i + 1];
  }
  return obj;
}

function isDown(sentinelFlags) {
  return typeof sentinelFlags === 'string' && /s_down|o_down/.test(sentinelFlags);
}

/**
 * Sentinel monitors the master/replicas by resolved IP, not hostname, so its
 * replies report an "ip" field we need to map back to our known service names
 * via Docker's internal DNS (all services share the same compose network).
 */
async function buildIpToHostMap() {
  const candidateHosts = ['redis-master', 'redis-replica1', 'redis-replica2'];
  const ipToHost = {};

  await Promise.all(
    candidateHosts.map(async (host) => {
      try {
        const { address } = await dns.lookup(host);
        ipToHost[address] = host;
      } catch (error) {
        // Host not resolvable from this container (e.g. dev stack without
        // sentinel) — simply skip it.
      }
    })
  );

  return ipToHost;
}

/**
 * Role/health per Redis node (master, replicas, sentinels), keyed by hostname.
 * Reuses Sentinel's own view of cluster health rather than re-implementing
 * failure detection.
 */
async function getRedisRoles() {
  const roles = {};
  const sentinels = parseSentinels();
  if (sentinels.length === 0) return roles;

  const ipToHost = await buildIpToHostMap();
  let queriedTopology = false;

  for (const sentinel of sentinels) {
    const client = new Redis({
      host: sentinel.host,
      port: sentinel.port,
      connectTimeout: PROBE_TIMEOUT_MS,
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      retryStrategy: () => null,
    });

    try {
      await client.connect();
      roles[sentinel.host] = { role: 'sentinel', protocolStatus: 'up' };

      if (!queriedTopology) {
        const master = toObject(await client.call('sentinel', 'master', SENTINEL_NAME));
        if (master.ip) {
          const masterHost = ipToHost[master.ip] || master.ip;
          roles[masterHost] = { role: 'master', protocolStatus: isDown(master.flags) ? 'down' : 'up' };
        }

        const replicas = await client.call('sentinel', 'replicas', SENTINEL_NAME);
        replicas.forEach((replicaFlat) => {
          const replica = toObject(replicaFlat);
          const replicaHost = ipToHost[replica.ip] || replica.ip;
          roles[replicaHost] = { role: 'replica', protocolStatus: isDown(replica.flags) ? 'down' : 'up' };
        });

        queriedTopology = true;
      }
    } catch (error) {
      roles[sentinel.host] = { role: 'sentinel', protocolStatus: 'down' };
    } finally {
      client.disconnect();
    }
  }

  return roles;
}

module.exports = { getRedisRoles };
