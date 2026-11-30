const { generateShortId, encodeBase62, toFixedLength, ID_LENGTH, SPACE_SIZE } = require('../utils/base62');

describe('base62.encodeBase62', () => {
  it('encodes 0 as the first charset character', () => {
    expect(encodeBase62(0n)).toBe('0');
  });

  it('round-trips increasing values to longer strings', () => {
    expect(encodeBase62(61n).length).toBe(1);
    expect(encodeBase62(62n).length).toBe(2);
  });
});

describe('base62.toFixedLength', () => {
  it('left-pads short strings with zeros to the default length', () => {
    expect(toFixedLength('1')).toBe('0'.repeat(ID_LENGTH - 1) + '1');
  });

  it('does not truncate strings already at the target length', () => {
    const input = 'a'.repeat(ID_LENGTH);
    expect(toFixedLength(input)).toBe(input);
  });
});

describe('base62.generateShortId', () => {
  it('always returns a string of the fixed id length', () => {
    for (const counter of [0, 1, 2, 100, 1_000_000]) {
      expect(generateShortId(counter).length).toBe(ID_LENGTH);
    }
  });

  it('is a bijection: distinct counters never produce the same id', () => {
    const seen = new Set();
    for (let counter = 0; counter < 2000; counter += 1) {
      const id = generateShortId(counter);
      expect(seen.has(id)).toBe(false);
      seen.add(id);
    }
  });

  it('is deterministic for the same counter value', () => {
    expect(generateShortId(42)).toBe(generateShortId(42));
  });

  it('mixes letters and digits across many ids (not all-zero padding)', () => {
    const ids = Array.from({ length: 20 }, (_, i) => generateShortId(i));
    const combined = ids.join('');
    expect(/[a-zA-Z]/.test(combined)).toBe(true);
    expect(/[0-9]/.test(combined)).toBe(true);
  });

  it('never exceeds the advertised id space', () => {
    const id = generateShortId(SPACE_SIZE - 1n);
    expect(id.length).toBe(ID_LENGTH);
  });
});
