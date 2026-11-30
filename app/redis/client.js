const Redis = require('ioredis');
const logger = require('../utils/logger');

const commonOptions = {
  // Fail fast instead of hanging/queueing commands when Redis is unreachable,
  // so Redis stays an optional cache and never blocks the request lifecycle.
  maxRetriesPerRequest: 1,
  enableOfflineQueue: false,
  connectTimeout: 2000,
  retryStrategy: (times) => Math.min(times * 200, 2000),
};

// Prefer Sentinel-based HA (automatic master failover) when configured;
// fall back to a direct single-node connection for simpler local setups.
const redisClient = process.env.REDIS_SENTINELS
  ? new Redis({
      sentinels: process.env.REDIS_SENTINELS.split(',').map((hostPort) => {
        const [host, port] = hostPort.trim().split(':');
        return { host, port: Number(port) };
      }),
      name: process.env.REDIS_SENTINEL_NAME || 'mymaster',
      password: process.env.REDIS_PASSWORD,
      sentinelRetryStrategy: (times) => Math.min(times * 200, 2000),
      ...commonOptions,
    })
  : new Redis({
      host: process.env.REDIS_HOST || 'localhost',
      port: process.env.REDIS_PORT || 6379,
      password: process.env.REDIS_PASSWORD,
      ...commonOptions,
    });

redisClient.on('connect', () => {
  logger.info('Redis connected successfully');
});

redisClient.on('error', (err) => {
  logger.error({ err }, 'Redis connection error');
});

// Redis is a performance optimization, not the source of truth. These helpers
// swallow any Redis failure so callers can gracefully fall back to MongoDB
// instead of failing (or, with a hung connection, timing out) the request.
async function safeCacheGet(key) {
  try {
    return await redisClient.get(key);
  } catch (error) {
    logger.error({ err: error }, 'Redis GET failed, falling back to DB');
    return null;
  }
}

async function safeCacheSet(key, value, ttlSeconds) {
  try {
    await redisClient.set(key, value, 'EX', ttlSeconds);
  } catch (error) {
    logger.error({ err: error }, 'Redis SET failed, continuing without cache');
  }
}

module.exports = redisClient;
module.exports.safeCacheGet = safeCacheGet;
module.exports.safeCacheSet = safeCacheSet;

