# Scalable URL Shortener

A production-minded URL shortener built with **Node.js, Express, MongoDB, Redis, and Apache Kafka**, fully containerized with Docker Compose and configured for high availability.

See [docs/architecture.md](docs/architecture.md) for detailed architecture diagrams (component diagram + sequence diagrams).

## Features

- Collision-free short ID generation (Kafka offset + Base62 bijective permutation)
- Redis cache-aside layer for high-volume redirects, with graceful degradation if Redis is unavailable
- Asynchronous click-analytics pipeline via Kafka (producer on redirect, consumer writes to MongoDB off the hot path)
- Dead-letter-queue handling for permanently-failing analytics events
- Paginated URL listing, per-URL analytics endpoint
- Rate limiting, URL format validation, security headers (helmet)
- `/health` endpoint, structured JSON logging (pino), graceful shutdown on SIGTERM/SIGINT
- Live node-monitoring dashboard (`/monitor.html`) — per-container status, CPU/memory, uptime and cluster role (Mongo PRIMARY/SECONDARY, Redis master/replica/sentinel, Kafka broker/controller)
- **High availability**: MongoDB 3-node replica set (auth + majority write concern), Kafka 3-broker KRaft cluster, Redis Sentinel (1 master + 2 replicas + 3 sentinels) — all with verified automatic failover
- Jest test suite (unit + integration tests)

## Architecture

```
Client → Express App ──┬─→ MongoDB (3-node replica set, auth)
                        ├─→ Redis (Sentinel HA, auth) — cache-aside for redirects
                        └─→ Kafka (3-broker cluster)
                             ├─ url-counter topic   → atomic short-id sequence generator
                             └─ url-clicks topic    → async click-analytics (consumed by
                                                       a background worker → MongoDB)
```

Full diagrams: [docs/architecture.md](docs/architecture.md)

## Getting Started

### Prerequisites
- Docker Desktop (with Docker Compose v2)

### Run the full stack

```powershell
docker compose up -d --build
```

This starts:
| Service(s) | Purpose |
|---|---|
| `app` | Node.js/Express API (port `8000`) |
| `mongo1`, `mongo2`, `mongo3`, `mongo-keyfile-init`, `mongo-init` | MongoDB 3-node replica set (`rs0`) with keyfile auth |
| `kafka1`, `kafka2`, `kafka3` | Kafka 3-broker KRaft cluster |
| `redis-master`, `redis-replica1`, `redis-replica2`, `redis-sentinel1/2/3` | Redis Sentinel HA |

First boot takes a minute or two while the replica set initiates and brokers form quorum.

### Check everything is healthy

```powershell
curl http://localhost:8000/health
# {"status":"ok","checks":{"mongo":"up","redis":"up","kafka":"up"}}
```

### Stop the stack

```powershell
docker compose down        # keep data
docker compose down -v     # also wipe all volumes/data
```

## Configuration (environment variables)

| Variable | Default | Description |
|---|---|---|
| `PORT` | `8000` | App port |
| `MONGO_URI` | — | Full Mongo connection string (replica-set aware) |
| `MONGO_ROOT_USERNAME` / `MONGO_ROOT_PASSWORD` | `admin` / `rootpass123` | Mongo admin credentials |
| `MONGO_APP_USERNAME` / `MONGO_APP_PASSWORD` | `appuser` / `apppass123` | App-scoped Mongo user |
| `KAFKA_BROKER` | — | Comma-separated bootstrap broker list |
| `COUNTER_TOPIC_PARTITIONS` | `1` | Partitions for the `url-counter` topic — **must stay `1`**; the atomic sequence generator relies on a single partition's strictly increasing offsets for collision-free short IDs |
| `REDIS_SENTINELS` | — | Comma-separated `host:port` sentinel list |
| `REDIS_SENTINEL_NAME` | `mymaster` | Sentinel-monitored master name |
| `REDIS_PASSWORD` | `redispass123` | Redis auth password |
| `LOG_LEVEL` | `info` | pino log level |

> ⚠️ Default passwords above are for local development only — override them (e.g. via a `.env` file) before using this anywhere beyond your own machine.

## API Reference

| Method | Path | Description |
|---|---|---|
| `GET` | `/` | HTML UI (shorten form + recent URLs) |
| `GET` | `/health` | Health check — Mongo/Redis/Kafka connectivity (`200` or `503`) |
| `GET` | `/monitor.html` | Live node-monitoring dashboard (status, CPU/memory, uptime, role per container) |
| `GET` | `/api/nodes` | JSON backing `/monitor.html` — see [docs/architecture.md](docs/architecture.md#6-node-monitoring-dashboard) for how it works and its Docker-socket trade-off |
| `POST` | `/shorten` | Body: `{ "url": "https://..." }` → creates a short URL |
| `GET` | `/:id` | Redirects to the original URL (`302`), tracks a click asynchronously |
| `GET` | `/urls?page=1&limit=20` | Paginated list of all shortened URLs (max `limit` 100) |
| `GET` | `/analytics/:id` | Total clicks + recent click events for a short URL |
| `GET` | `/api/count` | Current value of the Kafka-backed sequence counter |

### Example

```powershell
curl -X POST http://localhost:8000/shorten -H "Content-Type: application/json" -d '{"url":"https://example.com"}'
# {"shortId":"AbC12dE","originalUrl":"https://example.com","clicks":0,"shortUrl":"http://localhost:8000/AbC12dE"}

curl -L http://localhost:8000/AbC12dE   # redirects to https://example.com
```

## Development

Dev container uses `nodemon` with the source mounted as a volume — edits under [app/](app) reload automatically, no rebuild needed (only rebuild after changing `package.json`).

```powershell
docker compose logs -f app
```

## Testing

```powershell
cd app
npm install
npm test
```

Runs Jest: unit tests for the Base62 ID generator and URL validator, plus integration tests for the API routes (using `mongodb-memory-server` and mocked Kafka/Redis, so no live infrastructure is required).

## Production

[Dockerfile](Dockerfile) builds a lean, dependency-pruned production image (`docker build -t url-shortener .`). [Dockerfile.dev](Dockerfile.dev) is used by `docker-compose.yml` for local development (includes `nodemon`, bind-mounts source).

## Project Structure

```
app/
  db/           # Mongoose schemas + connection
  kafka/        # Kafka client, counter, click-events producer/consumer, health check
  middleware/    # Rate limiting
  monitoring/    # Node-monitoring aggregator (Docker stats + Mongo/Redis/Kafka role checks)
  public/        # Static HTML/JS UI
  redis/         # Redis (Sentinel-aware) client
  routers/       # Express routes
  utils/         # Base62 ID generation, URL validation, logger
  __tests__/     # Jest test suite
docs/
  architecture.md  # Architecture diagrams
scripts/
  mongo-init-replicaset.sh   # Initiates the Mongo replica set + app user
  sentinel-entrypoint.sh     # Generates Redis Sentinel config at first boot
```
