# Scalable URL Shortener — Architecture Diagram

## 1. Node-Level High-Level Design (HLD)

Every box below is an actual, separately-running Docker container (node). This reflects the full HA topology: 3 app instances behind Nginx, a 3-node Mongo replica set, a 3-broker Kafka cluster, and Redis Sentinel (1 master + 2 replicas + 3 sentinels).

```mermaid
graph TB
    Client["Client (Browser / curl)"]

    subgraph Edge["Edge Tier"]
        Nginx["nginx\nTLS termination (443), HTTP→HTTPS redirect (80)\nround-robin LB + proxy_next_upstream failover"]
    end

    subgraph AppTier["App Tier — 3x identical Node.js instances"]
        App1["app1 :8000"]
        App2["app2 :8000"]
        App3["app3 :8000"]
    end

    subgraph MongoTier["MongoDB Replica Set 'rs0' (auth + w:majority)"]
        direction LR
        Mongo1["mongo1 :27017\n(PRIMARY, priority 2)"]
        Mongo2["mongo2 :27017\n(SECONDARY, priority 1)"]
        Mongo3["mongo3 :27017\n(SECONDARY, priority 1)"]
    end

    subgraph KafkaTier["Kafka Cluster — KRaft, 3 broker+controller nodes"]
        direction LR
        Kafka1["kafka1 :9092\n(node id 1)"]
        Kafka2["kafka2 :9092\n(node id 2)"]
        Kafka3["kafka3 :9092\n(node id 3)"]
    end

    subgraph RedisTier["Redis Sentinel HA"]
        direction LR
        RMaster["redis-master :6379"]
        RReplica1["redis-replica1 :6379"]
        RReplica2["redis-replica2 :6379"]
        Sent1["redis-sentinel1 :26379"]
        Sent2["redis-sentinel2 :26379"]
        Sent3["redis-sentinel3 :26379"]
    end

    Client -->|HTTPS :443| Nginx
    Nginx --> App1
    Nginx --> App2
    Nginx --> App3

    App1 -.->|auth, replicaSet-aware driver| Mongo1
    App2 -.-> Mongo1
    App3 -.-> Mongo1
    Mongo1 ==replication==> Mongo2
    Mongo1 ==replication==> Mongo3

    App1 -.->|bootstrap list, produce/consume| Kafka1
    App2 -.-> Kafka2
    App3 -.-> Kafka3
    Kafka1 ===|quorum + RF=3 replication| Kafka2
    Kafka2 === Kafka3

    App1 -.->|discover current master via sentinel| Sent1
    App2 -.-> Sent2
    App3 -.-> Sent3
    Sent1 -.monitor/elect.-> RMaster
    Sent2 -.monitor/elect.-> RMaster
    Sent3 -.monitor/elect.-> RMaster
    RMaster ==replication==> RReplica1
    RMaster ==replication==> RReplica2

    style Nginx fill:#009639,color:#fff
    style App1 fill:#5fa04e,color:#fff
    style App2 fill:#5fa04e,color:#fff
    style App3 fill:#5fa04e,color:#fff
    style Mongo1 fill:#13aa52,color:#fff
    style Mongo2 fill:#13aa52,color:#fff
    style Mongo3 fill:#13aa52,color:#fff
    style Kafka1 fill:#231f20,color:#fff
    style Kafka2 fill:#231f20,color:#fff
    style Kafka3 fill:#231f20,color:#fff
    style RMaster fill:#dc382d,color:#fff
    style RReplica1 fill:#dc382d,color:#fff
    style RReplica2 fill:#dc382d,color:#fff
    style Sent1 fill:#7a1915,color:#fff
    style Sent2 fill:#7a1915,color:#fff
    style Sent3 fill:#7a1915,color:#fff
```

### Node Inventory

| Node | Image | Role | Host Port | Failure behavior (verified) |
|---|---|---|---|---|
| `nginx` | nginx:1.27-alpine | TLS termination, load balancer | 80, 443 | N/A (single instance — see "Known limitations" below) |
| `app1` / `app2` / `app3` | built from `Dockerfile.dev` | Stateless API servers | — (behind Nginx) | One instance can be killed; Nginx retries the request on another instantly (verified: 20/20 requests succeeded with one instance down) |
| `mongo1` | mongo:7 | Replica set member, priority 2 | 27017 | Killing the PRIMARY triggers automatic election of a new primary within seconds; `w:majority` ensures no acknowledged write is ever lost in the process |
| `mongo2` / `mongo3` | mongo:7 | Replica set members, priority 1 | 27018 / 27019 | Can become PRIMARY on election; rejoin as SECONDARY afterwards |
| `mongo-keyfile-init` / `mongo-init` | mongo:7 | One-shot setup (keyfile generation, `rs.initiate()`, app user creation) | — | Runs once, exits 0 |
| `kafka1` / `kafka2` / `kafka3` | apache/kafka:3.8.0 | Broker + KRaft controller (combined mode) | 9092 / 9094 / 9095 | All topics created with `replicationFactor: 3`; the client's bootstrap list includes all 3 brokers |
| `redis-master` | redis:7-alpine | Cache primary | 6379 | Killing it triggers Sentinel quorum-based automatic failover to a replica (verified) |
| `redis-replica1` / `redis-replica2` | redis:7-alpine | Cache replicas | — | Either can be promoted to master by Sentinel |
| `redis-sentinel1/2/3` | redis:7-alpine | Failure detection + automatic failover (quorum = 2) | 26379 | ioredis client connects via Sentinel, not directly to a fixed host, so failover is transparent to the app |

### Known limitation
`nginx` itself is a single instance — it is the one remaining single point of failure in this topology. In a real deployment this would sit behind a cloud load balancer or run as a small Nginx pool with a floating/virtual IP (e.g. keepalived) or be replaced by a managed ingress (ALB/NLB, cloud LB, or Kubernetes Ingress).

---

## 2. Request-Level Component Diagram

```mermaid
graph TB
    Client["Client (Browser / curl)"]

    subgraph App["Node.js + Express App (3 instances behind Nginx)"]
        RouteHome["GET /"]
        RouteCount["GET /api/count"]
        RouteShorten["POST /shorten"]
        RouteUrls["GET /urls"]
        RouteAnalytics["GET /analytics/:id"]
        RouteRedirect["GET /:id (redirect)"]
        RouteHealth["GET /health"]
        Consumer["Click Consumer\n(background worker, 1 per app instance)"]
    end

    subgraph KafkaCluster["Kafka Cluster (3 brokers, RF=3)"]
        CounterTopic["Topic: url-counter\n(1 partition)"]
        ClicksTopic["Topic: url-clicks\n(3 partitions)"]
        DlqTopic["Topic: url-clicks-dlq"]
    end

    Redis[("Redis (Sentinel HA)\nshortId -> originalUrl")]
    Mongo[("MongoDB (3-node replica set)\nUrl + ClickEvent collections")]

    Client -->|"GET /"| RouteHome
    Client -->|"POST /shorten {url}"| RouteShorten
    Client -->|"GET /{shortId}"| RouteRedirect
    Client -->|"GET /urls?page&limit"| RouteUrls
    Client -->|"GET /analytics/:id"| RouteAnalytics
    Client -->|"GET /api/count"| RouteCount
    Client -->|"GET /health"| RouteHealth

    RouteShorten -->|"1. getNextSequence()\n(atomic offset)"| CounterTopic
    RouteShorten -->|"2. Url.create() — w:majority"| Mongo
    RouteShorten -->|"3. safeCacheSet (best-effort)"| Redis

    RouteRedirect -->|"safeCacheGet (cache-aside)"| Redis
    RouteRedirect -.->|"cache miss: findOne()"| Mongo
    RouteRedirect -.->|"cache miss: safeCacheSet (repopulate)"| Redis
    RouteRedirect -->|"publish click event\n(fire-and-forget)"| ClicksTopic

    ClicksTopic -->|"consume (retry x3)"| Consumer
    Consumer -->|"$inc clicks + ClickEvent.create()"| Mongo
    Consumer -.->|"after 3 failed retries"| DlqTopic

    RouteCount -->|"fetchTopicOffsets()"| CounterTopic
    RouteUrls --> Mongo
    RouteAnalytics --> Mongo
    RouteHealth -.->|ping| Mongo
    RouteHealth -.->|ping| Redis
    RouteHealth -.->|listTopics| KafkaCluster

    style Redis fill:#dc382d,color:#fff
    style Mongo fill:#13aa52,color:#fff
    style KafkaCluster fill:#231f20,color:#fff
```

## 3. Sequence Diagram — `POST /shorten`

```mermaid
sequenceDiagram
    participant C as Client
    participant N as Nginx
    participant A as App (app1/2/3)
    participant K as Kafka cluster (url-counter)
    participant M as MongoDB replica set
    participant R as Redis (via Sentinel)

    C->>N: POST https://.../shorten { url }
    N->>A: proxy_pass (round robin)
    A->>K: getNextSequence() — produce "tick"
    K-->>A: offset (atomic, unique across all 3 brokers)
    A->>A: shortId = generateShortId(offset)\n(Base62 bijective permutation)
    A->>M: Url.create({ originalUrl, shortId }), writeConcern w:majority
    M-->>A: saved document (durable across replica set)
    A->>R: safeCacheSet shortId -> originalUrl (best-effort)
    A-->>N: 201 { shortId, originalUrl, shortUrl }
    N-->>C: 201
```

## 4. Sequence Diagram — `GET /:id` (Redirect + Async Analytics)

```mermaid
sequenceDiagram
    participant C as Client
    participant N as Nginx
    participant A as App (app1/2/3)
    participant R as Redis (via Sentinel)
    participant M as MongoDB replica set
    participant K as Kafka cluster (url-clicks)
    participant W as Click Consumer (background)

    C->>N: GET https://.../{shortId}
    N->>A: proxy_pass (round robin, retries another instance on failure)
    A->>R: safeCacheGet shortId
    alt Cache hit
        R-->>A: originalUrl
    else Cache miss or Redis unavailable
        A->>M: findOne({ shortId })
        M-->>A: urlDoc
        A->>R: safeCacheSet shortId -> originalUrl (best-effort)
    end
    A->>K: publish click event (fire-and-forget, never blocks the response)
    A-->>N: 302 Redirect to originalUrl
    N-->>C: 302

    Note over A,C: Redirect already sent — analytics happens async below

    K->>W: consume click event (retries up to 3x on failure)
    W->>M: $inc clicks on Url + ClickEvent.create()
    W-->>K: on repeated failure, publish to url-clicks-dlq instead of losing the event
```

## 5. Component Summary

| Component | Role |
|---|---|
| **Nginx** | TLS termination, HTTP→HTTPS redirect, round-robin load balancing across app instances, automatic retry on another instance if one fails |
| **Express App (x3)** | REST APIs: generate, redirect, list, analytics, count, health — fully stateless, horizontally scaled |
| **Kafka — `url-counter` topic** | Distributed atomic sequence generator (1 partition → strictly increasing offsets → guaranteed-unique Base62 short IDs, no collision checks needed) |
| **Kafka — `url-clicks` topic + Consumer** | Decoupled click-analytics pipeline — redirect responds instantly, click counting & event logging happen asynchronously; a dead-letter-queue (`url-clicks-dlq`) catches permanently-failing events |
| **Redis (Sentinel HA)** | Cache-aside layer for `GET /:id` — reduces MongoDB read load; redirect/shorten gracefully degrade to Mongo-only if Redis is fully unavailable |
| **MongoDB (3-node replica set)** | Source of truth — `Url` collection (originalUrl, shortId, clicks) + `ClickEvent` collection (per-click analytics detail); `w:majority` write concern prevents data loss on failover |
| **Docker Compose** | Orchestrates 16 containers (3 app, 1 nginx + cert-init, 3+2 mongo, 3 kafka, 3+3 redis) on one network |

---

## 6. Node Monitoring Dashboard

`GET /monitor.html` is a live dashboard (auto-refreshes every 4s) showing every container's status, CPU/memory usage, uptime, restart count and cluster role. It's backed by `GET /api/nodes`, which combines two sources per node (`app/monitoring/`):

1. **Docker-level stats** (`monitoring/docker.js`, via the `dockerode` client) — container running/exited state, CPU %, memory usage/limit, uptime, restart count, for every container named `url-shortener-*`.
2. **Protocol-level role/health** — more trustworthy than "the process is running" because it reflects what the service itself/its peers observe:
   - **Mongo** (`monitoring/mongoStatus.js`): `replSetGetStatus` → PRIMARY/SECONDARY/health per member. Requires the app's Mongo user to hold the `clusterMonitor` role (granted in `scripts/mongo-init-replicaset.sh`).
   - **Redis** (`monitoring/redisStatus.js`): queries `SENTINEL master/replicas` directly against each Sentinel — reuses Sentinel's own failure detection instead of re-implementing it. Sentinel reports nodes by resolved IP, so results are mapped back to hostnames via DNS lookup.
   - **Kafka** (`monitoring/kafkaStatus.js`): `admin.describeCluster()` for broker/controller role, cross-checked with a raw TCP probe per broker (cluster metadata can still list an unreachable broker).

A protocol-level "down" overrides a Docker-level "running" state (e.g. a Mongo member that's up as a process but unreachable in the replica set shows as down).

### Security trade-off
The Docker socket (`/var/run/docker.sock`) is bind-mounted read-only into each app container (`docker-compose.yml`) so `dockerode` can read container stats. **This grants the app container effective root-level control over the Docker host** (the mount being read-only only stops the socket file itself from being replaced — it does not make the Docker API read-only). This is accepted here only because the stack is a local/dev environment. In a real production deployment, use a separate metrics path instead (e.g. cAdvisor + node-exporter + Prometheus/Grafana on a locked-down network), not a socket mount from an internet-facing app container.

