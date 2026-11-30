const mongoose = require('mongoose');

/**
 * Per-member replica-set role/health, keyed by hostname (e.g. "mongo1").
 * `replSetGetStatus` works against any member and already reflects each
 * member's real health as seen by the replica set itself (not just "the
 * container is running"), so it's a better signal than Docker state alone.
 */
async function getMongoRoles() {
  const roles = {};

  try {
    const status = await mongoose.connection.db.admin().command({ replSetGetStatus: 1 });

    status.members.forEach((member) => {
      const host = member.name.split(':')[0]; // "mongo1:27017" -> "mongo1"
      roles[host] = {
        role: member.stateStr, // PRIMARY, SECONDARY, ARBITER, (NOT REACHABLE)/..., etc.
        protocolStatus: member.health === 1 ? 'up' : 'down',
      };
    });
  } catch (error) {
    // Not running as a replica set (e.g. single-node dev stack), or the
    // command failed — leave roles empty so Docker-level status is used instead.
  }

  return roles;
}

module.exports = { getMongoRoles };
