jest.mock('../kafka/counter', () => ({
  getNextSequence: jest.fn(),
  getCurrentCount: jest.fn(),
  connectKafkaCounter: jest.fn(),
  disconnectCounter: jest.fn(),
}));

jest.mock('../kafka/events', () => ({
  publishClickEvent: jest.fn().mockResolvedValue(),
  connectEventsProducer: jest.fn(),
  disconnectEventsProducer: jest.fn(),
}));

jest.mock('../kafka/health', () => ({
  checkKafkaHealth: jest.fn().mockResolvedValue(true),
}));

jest.mock('../redis/client', () => ({
  ping: jest.fn().mockResolvedValue('PONG'),
  quit: jest.fn().mockResolvedValue(),
  safeCacheGet: jest.fn().mockResolvedValue(null),
  safeCacheSet: jest.fn().mockResolvedValue(),
}));

const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const { getNextSequence, getCurrentCount } = require('../kafka/counter');

let mongoServer;
let app;

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create();
  await mongoose.connect(mongoServer.getUri());

  let seq = 0;
  getNextSequence.mockImplementation(async () => {
    seq += 1;
    return seq;
  });
  getCurrentCount.mockImplementation(async () => BigInt(seq));

  const routes = require('../routers/index.jsx');
  app = express();
  app.use(express.json());
  app.use('/', routes);
}, 60000);

afterAll(async () => {
  await mongoose.disconnect();
  await mongoServer.stop();
});

afterEach(async () => {
  await mongoose.connection.db.collection('urls').deleteMany({});
});

describe('POST /shorten', () => {
  it('returns 400 when url is missing', async () => {
    const res = await request(app).post('/shorten').send({});
    expect(res.status).toBe(400);
  });

  it('returns 400 for a malformed/unsafe url', async () => {
    const res = await request(app).post('/shorten').send({ url: 'javascript:alert(1)' });
    expect(res.status).toBe(400);
  });

  it('creates a short url for a valid url', async () => {
    const res = await request(app).post('/shorten').send({ url: 'https://example.com' });
    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('shortId');
    expect(res.body.originalUrl).toBe('https://example.com');
    expect(res.body.clicks).toBe(0);
  });
});

describe('GET /:id', () => {
  it('redirects to the original url on cache miss', async () => {
    const createRes = await request(app).post('/shorten').send({ url: 'https://example.com/redirect-test' });
    const { shortId } = createRes.body;

    const res = await request(app).get(`/${shortId}`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('https://example.com/redirect-test');
  });

  it('returns 404 for an unknown short id', async () => {
    const res = await request(app).get('/doesnotexist');
    expect(res.status).toBe(404);
  });
});

describe('GET /urls', () => {
  it('returns paginated results with correct metadata', async () => {
    await request(app).post('/shorten').send({ url: 'https://example.com/1' });
    await request(app).post('/shorten').send({ url: 'https://example.com/2' });

    const res = await request(app).get('/urls?limit=1');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.pagination.totalCount).toBe(2);
    expect(res.body.pagination.hasNextPage).toBe(true);
  });

  it('caps the limit query param at 100', async () => {
    const res = await request(app).get('/urls?limit=99999');
    expect(res.status).toBe(200);
    expect(res.body.pagination.limit).toBe(100);
  });
});

describe('GET /health', () => {
  it('returns 200 when all dependencies are healthy', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.checks).toEqual({ mongo: 'up', redis: 'up', kafka: 'up' });
  });
});
