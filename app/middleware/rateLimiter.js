const rateLimit = require('express-rate-limit');

const KNOWN_API_PATHS = new Set(['/', '/urls', '/shorten', '/api/count']);

const generalLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 100, // 100 requests per minute per IP, across all routes
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
  skip: (req) => {
    const isKnownApiPath = KNOWN_API_PATHS.has(req.path) || req.path.startsWith('/analytics/');
    return req.method === 'GET' && !isKnownApiPath;
  },
});

module.exports = { generalLimiter };

