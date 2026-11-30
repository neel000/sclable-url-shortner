jest.mock('../monitoring/docker', () => ({
  getDockerNodes: jest.fn(),
}));
jest.mock('../monitoring/mongoStatus', () => ({
  getMongoRoles: jest.fn(),
}));
jest.mock('../monitoring/redisStatus', () => ({
  getRedisRoles: jest.fn(),
}));
jest.mock('../monitoring/kafkaStatus', () => ({
  getKafkaRoles: jest.fn(),
}));

const { getDockerNodes } = require('../monitoring/docker');
const { getMongoRoles } = require('../monitoring/mongoStatus');
const { getRedisRoles } = require('../monitoring/redisStatus');
const { getKafkaRoles } = require('../monitoring/kafkaStatus');
const { getNodes } = require('../monitoring/nodes');

describe('getNodes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('merges docker state with protocol-level role/status and groups by service', async () => {
    getDockerNodes.mockResolvedValue([
      { name: 'mongo1', containerStatus: 'running', health: null, cpuPercent: 1.2, memoryUsedMB: 100, memoryLimitMB: 512, uptimeSeconds: 3600, restartCount: 0 },
      { name: 'mongo2', containerStatus: 'running', health: null, cpuPercent: 1.1, memoryUsedMB: 90, memoryLimitMB: 512, uptimeSeconds: 3600, restartCount: 0 },
      { name: 'app1', containerStatus: 'running', health: 'healthy', cpuPercent: 0.5, memoryUsedMB: 50, memoryLimitMB: 256, uptimeSeconds: 120, restartCount: 1 },
    ]);
    getMongoRoles.mockResolvedValue({
      mongo1: { role: 'PRIMARY', protocolStatus: 'up' },
      mongo2: { role: '(not reachable/healthy)', protocolStatus: 'down' },
    });
    getRedisRoles.mockResolvedValue({});
    getKafkaRoles.mockResolvedValue({});

    const result = await getNodes();

    const mongo1 = result.nodes.find((n) => n.name === 'mongo1');
    const mongo2 = result.nodes.find((n) => n.name === 'mongo2');
    const app1 = result.nodes.find((n) => n.name === 'app1');

    expect(mongo1).toMatchObject({ group: 'mongo', status: 'up', role: 'PRIMARY' });
    // Protocol-level "down" overrides a container that Docker still reports as running
    expect(mongo2).toMatchObject({ group: 'mongo', status: 'down', role: '(not reachable/healthy)' });
    // No protocol role available for app nodes — falls back to Docker health
    expect(app1).toMatchObject({ group: 'app', status: 'up', role: null });

    expect(result.summary).toEqual({ total: 3, up: 2, down: 1 });
  });

  it('falls back to container running state when no health or role info exists', async () => {
    getDockerNodes.mockResolvedValue([
      { name: 'nginx', containerStatus: 'exited', health: null, cpuPercent: null, memoryUsedMB: null, memoryLimitMB: null, uptimeSeconds: null, restartCount: 2 },
    ]);
    getMongoRoles.mockResolvedValue({});
    getRedisRoles.mockResolvedValue({});
    getKafkaRoles.mockResolvedValue({});

    const result = await getNodes();

    expect(result.nodes[0]).toMatchObject({ group: 'edge', status: 'down' });
    expect(result.summary).toEqual({ total: 1, up: 0, down: 1 });
  });

  it('tolerates a failing role-check source instead of crashing the whole aggregation', async () => {
    getDockerNodes.mockResolvedValue([
      { name: 'kafka1', containerStatus: 'running', health: null, cpuPercent: 2, memoryUsedMB: 200, memoryLimitMB: 1024, uptimeSeconds: 500, restartCount: 0 },
    ]);
    getMongoRoles.mockResolvedValue({});
    getRedisRoles.mockResolvedValue({});
    getKafkaRoles.mockRejectedValue(new Error('kafka admin unreachable'));

    const result = await getNodes();

    expect(result.nodes[0]).toMatchObject({ group: 'kafka', status: 'up', role: null });
  });
});
