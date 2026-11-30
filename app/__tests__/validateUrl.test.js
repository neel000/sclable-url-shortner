const { isValidUrl } = require('../utils/validateUrl');

describe('isValidUrl', () => {
  it.each(['https://example.com', 'http://example.com', 'https://example.com/path?query=1'])(
    'accepts valid http(s) url: %s',
    (url) => {
      expect(isValidUrl(url)).toBe(true);
    }
  );

  it.each([
    'google.com',
    'not a url at all',
    '',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'ftp://example.com/file',
    null,
    undefined,
    123,
  ])('rejects invalid or unsafe input: %p', (value) => {
    expect(isValidUrl(value)).toBe(false);
  });
});
