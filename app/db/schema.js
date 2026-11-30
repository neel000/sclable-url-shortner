const mongoose = require('mongoose');

const urlSchema = new mongoose.Schema(
  {
    originalUrl: {
      type: String,
      required: true,
    },
    shortId: {
      type: String,
      required: true,
      unique: true,
    },
    clicks: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

// Supports efficient sort+skip+limit pagination in GET /urls at large collection sizes
urlSchema.index({ createdAt: -1 });

const Url = mongoose.model('Url', urlSchema);

module.exports = Url;
