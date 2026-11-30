#!/bin/sh
set -e

CONFIG_FILE=/data/sentinel.conf

if [ ! -f "$CONFIG_FILE" ]; then
  MASTER_IP=$(getent hosts redis-master | awk '{ print $1 }' | head -n1)
  cat > "$CONFIG_FILE" <<EOF
port 26379
sentinel monitor mymaster ${MASTER_IP} 6379 2
sentinel auth-pass mymaster ${REDIS_PASSWORD}
sentinel down-after-milliseconds mymaster 5000
sentinel failover-timeout mymaster 10000
sentinel parallel-syncs mymaster 1
EOF
fi

exec redis-sentinel "$CONFIG_FILE"
