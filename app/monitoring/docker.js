const Docker = require('dockerode');

const docker = new Docker({ socketPath: process.env.DOCKER_SOCKET || '/var/run/docker.sock' });

// All containers in this stack are named "url-shortener-<service>" via
// `container_name` in docker-compose; strip the prefix to match the hostnames
// used elsewhere (Mongo replica set members, Kafka brokers, Redis sentinels).
const NAME_PREFIX = 'url-shortener-';

function shortName(dockerContainerName) {
  return dockerContainerName.replace(/^\//, '').replace(new RegExp(`^${NAME_PREFIX}`), '');
}

/**
 * Docker's own CPU% formula: usage delta over the measurement window, scaled
 * by the number of CPUs, relative to the host's total CPU time delta.
 */
function calcCpuPercent(stats) {
  const cpuDelta = stats.cpu_stats.cpu_usage.total_usage - stats.precpu_stats.cpu_usage.total_usage;
  const systemDelta = stats.cpu_stats.system_cpu_usage - stats.precpu_stats.system_cpu_usage;
  const onlineCpus = stats.cpu_stats.online_cpus || (stats.cpu_stats.cpu_usage.percpu_usage || []).length || 1;

  if (systemDelta <= 0 || cpuDelta < 0) return 0;
  return (cpuDelta / systemDelta) * onlineCpus * 100;
}

async function getContainerDetails(containerInfo) {
  const container = docker.getContainer(containerInfo.Id);
  const name = shortName(containerInfo.Names[0]);

  const details = {
    name,
    containerStatus: containerInfo.State, // running | exited | restarting | created | paused
    health: null,
    cpuPercent: null,
    memoryUsedMB: null,
    memoryLimitMB: null,
    uptimeSeconds: null,
    restartCount: null,
  };

  try {
    const [stats, inspect] = await Promise.all([
      containerInfo.State === 'running' ? container.stats({ stream: false }) : null,
      container.inspect(),
    ]);

    if (stats) {
      const cacheBytes = stats.memory_stats.stats ? stats.memory_stats.stats.cache || 0 : 0;
      details.cpuPercent = Math.round(calcCpuPercent(stats) * 10) / 10;
      details.memoryUsedMB = Math.round((stats.memory_stats.usage - cacheBytes) / 1024 / 1024);
      details.memoryLimitMB = stats.memory_stats.limit
        ? Math.round(stats.memory_stats.limit / 1024 / 1024)
        : null;
    }

    details.restartCount = inspect.RestartCount;
    details.health = inspect.State.Health ? inspect.State.Health.Status : null;

    if (inspect.State.Running && inspect.State.StartedAt) {
      details.uptimeSeconds = Math.round((Date.now() - new Date(inspect.State.StartedAt).getTime()) / 1000);
    }
  } catch (error) {
    // Best-effort: a container that exited between listing and inspecting
    // shouldn't take down the whole dashboard — just return the partial info.
  }

  return details;
}

/**
 * Lists every container belonging to this stack with its live Docker-level
 * status, resource usage and uptime. Requires the Docker socket to be mounted
 * into the app container (see docker-compose.yml).
 */
async function getDockerNodes() {
  const containers = await docker.listContainers({ all: true });
  const relevant = containers.filter((c) => c.Names.some((n) => n.includes(NAME_PREFIX)));
  return Promise.all(relevant.map(getContainerDetails));
}

module.exports = { getDockerNodes, shortName };
