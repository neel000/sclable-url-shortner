#!/bin/bash
set -e

ROOT_USER="${MONGO_ROOT_USERNAME:-admin}"
ROOT_PASS="${MONGO_ROOT_PASSWORD:-rootpass123}"
APP_USER="${MONGO_APP_USERNAME:-appuser}"
APP_PASS="${MONGO_APP_PASSWORD:-apppass123}"
APP_DB="${MONGO_APP_DB:-urlshortener}"

echo "Waiting for mongo1:27017 to accept TCP connections..."
until mongosh --host mongo1 --quiet --eval "quit(0)" > /dev/null 2>&1; do
  sleep 2
done

echo "Checking if replica set is already initiated..."
ALREADY_INITIATED=$(mongosh --host mongo1 -u "$ROOT_USER" -p "$ROOT_PASS" --authenticationDatabase admin --quiet --eval "try { rs.status(); print('yes'); } catch (e) { print('no'); }" 2>/dev/null | tail -1)

if [ "$ALREADY_INITIATED" = "yes" ]; then
  echo "Replica set already initiated, skipping."
else
  echo "Initiating replica set rs0..."
  mongosh --host mongo1 -u "$ROOT_USER" -p "$ROOT_PASS" --authenticationDatabase admin --eval '
    rs.initiate({
      _id: "rs0",
      members: [
        { _id: 0, host: "mongo1:27017", priority: 2 },
        { _id: 1, host: "mongo2:27017", priority: 1 },
        { _id: 2, host: "mongo3:27017", priority: 1 }
      ]
    });
  '

  echo "Waiting for a primary to be elected..."
  until mongosh --host mongo1 -u "$ROOT_USER" -p "$ROOT_PASS" --authenticationDatabase admin --quiet --eval "rs.isMaster().ismaster" 2>/dev/null | grep -q true; do
    sleep 2
  done
fi

echo "Ensuring application user exists..."
mongosh --host mongo1 -u "$ROOT_USER" -p "$ROOT_PASS" --authenticationDatabase admin --eval '
  db = db.getSiblingDB("'"$APP_DB"'");
  if (!db.getUser("'"$APP_USER"'")) {
    db.createUser({
      user: "'"$APP_USER"'",
      pwd: "'"$APP_PASS"'",
      // clusterMonitor (read-only, admin-scoped) lets the app read
      // replSetGetStatus for the node-monitoring dashboard without granting
      // any write/admin privileges beyond the app'"'"'s own database.
      roles: [{ role: "readWrite", db: "'"$APP_DB"'" }, { role: "clusterMonitor", db: "admin" }]
    });
    print("Application user created");
  } else {
    print("Application user already exists");
  }
'

echo "MongoDB replica set setup complete."
