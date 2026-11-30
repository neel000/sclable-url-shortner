const mongoose = require('mongoose');
const logger = require('../utils/logger');

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/urlshortener';

const connectDB = async () => {
  try {
    await mongoose.connect(MONGO_URI, {
      writeConcern: { w: 'majority' },
    });
    logger.info('MongoDB connected successfully');
  } catch (error) {
    logger.error({ err: error }, 'MongoDB connection error');
    process.exit(1);
  }
};

const disconnectDB = () => mongoose.connection.close();

module.exports = connectDB;
module.exports.disconnectDB = disconnectDB;
