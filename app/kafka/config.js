const NODE_ENV = process.env.NODE_ENV || 'development';

// Dynamic partition size based on environment
const PARTITION_SIZE = NODE_ENV === 'production' ? 3 : 1;

// Partitions for the url-counter topic. Configurable via env, default 1.
// WARNING: must stay 1 for correctness — the atomic sequence generator in
// kafka/counter.js relies on a single partition's strictly increasing offsets
// to produce collision-free short IDs; setting this >1 breaks that guarantee.
const COUNTER_TOPIC_PARTITIONS = Number(process.env.COUNTER_TOPIC_PARTITIONS) || 1;

module.exports = {
  PARTITION_SIZE,
  COUNTER_TOPIC_PARTITIONS,
  NODE_ENV,
};
