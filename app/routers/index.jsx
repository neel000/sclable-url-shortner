const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const Url = require('../db/schema');
const ClickEvent = require('../db/clickEvent');
const { getNextSequence, getCurrentCount } = require('../kafka/counter');
const { publishClickEvent } = require('../kafka/events');
const { checkKafkaHealth } = require('../kafka/health');
const { getNodes } = require('../monitoring/nodes');
const { generateShortId } = require('../utils/base62');
const { isValidUrl } = require('../utils/validateUrl');
const redisClient = require('../redis/client');
const { safeCacheGet, safeCacheSet } = redisClient;
const { PARTITION_SIZE, NODE_ENV } = require('../kafka/config');

const router = express.Router();
const CACHE_TTL_SECONDS = 24 * 60 * 60; // cache short url mappings for 1 day

router.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

router.get('/health', async (req, res) => {
  const info = {
    env: NODE_ENV,
    partition_size: PARTITION_SIZE,
  };

  const checks = {};

  try {
    await mongoose.connection.db.admin().ping();
    checks.mongo = 'up';
  } catch (error) {
    checks.mongo = 'down';
  }

  try {
    await redisClient.ping();
    checks.redis = 'up';
  } catch (error) {
    checks.redis = 'down';
  }

  checks.kafka = (await checkKafkaHealth()) ? 'up' : 'down';

  const allUp = Object.values(checks).every((status) => status === 'up');
  res.status(allUp ? 200 : 503).json({ status: allUp ? 'ok' : 'degraded', info, checks });
});

router.get('/api/nodes', async (req, res) => {
  try {
    const result = await getNodes();
    res.json(result);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch node status' });
  }
});

router.get('/api/count', async (req, res) => {
  try {
    const count = await getCurrentCount();
    res.json({ currentCount: count.toString() });
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch current count' });
  }
});

router.post('/shorten', async (req, res) => {
  const { url } = req.body;

  if (!url) {
    return res.status(400).json({ error: 'url is required in request body' });
  }

  if (!isValidUrl(url)) {
    return res.status(400).json({ error: 'url must be a valid http/https URL' });
  }

  try {
    const seq = await getNextSequence();

    const shortId = generateShortId(seq);
    const savedUrl = await Url.create({ originalUrl: url, shortId });

    // Write-through: populate the cache immediately so the first redirect is
    // also a cache hit. Best-effort only — the Mongo write above is already
    // the source of truth, so a Redis hiccup here must not fail the request.
    await safeCacheSet(shortId, url, CACHE_TTL_SECONDS);

    res.status(201).json({
      shortId:savedUrl.shortId,
      originalUrl:savedUrl.originalUrl,
      clicks:savedUrl.clicks,
      shortUrl: `${req.protocol}://${req.get('host')}/${savedUrl.shortId}`,
    });
  } catch (error) {
    console.log(error);
    res.status(500).json({ error: 'Failed to shorten url' });
  }
});

router.get('/urls', async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 20, 1), 100);
    const skip = (page - 1) * limit;

    const [data, totalCount] = await Promise.all([
      Url.find({}).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Url.countDocuments(),
    ]);

    const totalPages = Math.ceil(totalCount / limit);

    res.json({
      data,
      pagination: {
        page,
        limit,
        totalCount,
        totalPages,
        hasNextPage: page < totalPages,
        hasPrevPage: page > 1,
      },
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch urls' });
  }
});

router.get('/analytics/:id', async (req, res) => {
  const { id } = req.params;

  try {
    const urlDoc = await Url.findOne({ shortId: id });

    if (!urlDoc) {
      return res.status(404).json({ error: 'Short URL not found' });
    }

    const recentClicks = await ClickEvent.find({ shortId: id })
      .sort({ createdAt: -1 })
      .limit(20);

    res.json({
      shortId: urlDoc.shortId,
      originalUrl: urlDoc.originalUrl,
      totalClicks: urlDoc.clicks,
      recentClicks,
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch analytics' });
  }
});

router.get('/:id', async (req, res) => {
  const { id } = req.params;

  const clickEvent = {
    shortId: id,
    ip: req.ip,
    userAgent: req.get('user-agent'),
    referrer: req.get('referer'),
  };

  try {
    // Cache hit: redirect immediately; analytics (click count + event log) are
    // handled asynchronously by the Kafka consumer, not on this hot path.
    // safeCacheGet never throws — a Redis hiccup is treated as a cache miss.
    const cachedUrl = await safeCacheGet(id);
    if (cachedUrl) {
      publishClickEvent(clickEvent).catch((err) =>
        console.error('Failed to publish click event:', err.message)
      );
      return res.redirect(cachedUrl);
    }

    // Cache miss (or Redis unavailable): fall back to MongoDB — the source of truth
    const urlDoc = await Url.findOne({ shortId: id });

    if (!urlDoc) {
      return res.status(404).json({ error: 'Short URL not found' });
    }

    // Best-effort repopulate; must not fail the redirect if Redis is down
    await safeCacheSet(id, urlDoc.originalUrl, CACHE_TTL_SECONDS);

    publishClickEvent(clickEvent).catch((err) =>
      console.error('Failed to publish click event:', err.message)
    );

    res.redirect(urlDoc.originalUrl);
  } catch (error) {
    res.status(500).json({ error: 'Failed to redirect' });
  }
});

module.exports = router;
