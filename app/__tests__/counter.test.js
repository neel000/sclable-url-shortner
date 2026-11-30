const mockProducerSend = jest.fn();
const mockAdminFetchTopicOffsets = jest.fn();

jest.mock('../kafka/client', () => ({
  producer: () => ({
    connect: jest.fn().mockResolvedValue(),
    send: mockProducerSend,
    disconnect: jest.fn().mockResolvedValue(),
  }),
  admin: () => ({
    connect: jest.fn().mockResolvedValue(),
    createTopics: jest.fn().mockResolvedValue(),
    fetchTopicOffsets: mockAdminFetchTopicOffsets,
    disconnect: jest.fn().mockResolvedValue(),
  }),
}));

const { getNextSequence, getCurrentCount, setBaseOffset } = require('../kafka/counter');

describe('counter base offset seeding', () => {
  // Simulates index.js seeding the counter from an existing MongoDB URL
  // count (e.g. 1000 documents already present without going through Kafka).
  beforeAll(() => {
    setBaseOffset(1000);
  });

  it('adds the seeded base offset to a newly produced sequence number', async () => {
    mockProducerSend.mockResolvedValue([{ baseOffset: '4' }]);

    const seq = await getNextSequence();

    expect(seq).toBe(1005n); // seedOffset(1000) + kafkaBaseOffset(4) + 1
  });

  it('adds the seeded base offset when reading the current count', async () => {
    mockAdminFetchTopicOffsets.mockResolvedValue([{ partition: 0, offset: '7' }]);

    const count = await getCurrentCount();

    expect(count).toBe(1007n); // seedOffset(1000) + kafkaCount(7)
  });
});
