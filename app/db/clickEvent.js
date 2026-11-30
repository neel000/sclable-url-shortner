const mongoose = require('mongoose');

const clickEventSchema = new mongoose.Schema(
  {
    shortId: {
      type: String,
      required: true,
      index: true,
    },
    ip: String,
    userAgent: String,
    referrer: String,
  },
  { timestamps: true }
);

const ClickEvent = mongoose.model('ClickEvent', clickEventSchema);

module.exports = ClickEvent;
