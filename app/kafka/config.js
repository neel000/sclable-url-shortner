const NODE_ENV = process.env.NODE_ENV || 'development';

// Dynamic partition size based on environment
const PARTITION_SIZE = NODE_ENV === 'production' ? 3 : 1;

module.exports = {
  PARTITION_SIZE,
  NODE_ENV,
};
