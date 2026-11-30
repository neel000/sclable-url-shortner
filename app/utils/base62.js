// Base62 alphabet: digits + lowercase + uppercase (62 characters total)
const CHARSET = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
const BASE = 62n;

const ID_LENGTH = 7;
const SPACE_SIZE = 62n ** 7n; 
const MULTIPLIER = 2176477521915n;

// Converts a non-negative BigInt into its Base62 representation
function encodeBase62(num) {
  if (num === 0n) return CHARSET[0];

  let result = '';
  while (num > 0n) {
    result = CHARSET[Number(num % BASE)] + result;
    num /= BASE;
  }
  return result;
}

// Left-pads a Base62 string with '0' so every short id has a fixed length
function toFixedLength(str, length = ID_LENGTH, padChar = '0') {
  return str.padStart(length, padChar);
}


function generateShortId(counter) {
  const permuted = (BigInt(counter) * MULTIPLIER) % SPACE_SIZE;
  return toFixedLength(encodeBase62(permuted));
}

module.exports = { encodeBase62, toFixedLength, generateShortId, ID_LENGTH, SPACE_SIZE };
