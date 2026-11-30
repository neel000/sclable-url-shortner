/**
 * Validates that the given string is a well-formed http/https URL.
 * Rejects malformed strings and unsafe schemes (e.g. javascript:, file:,
 * data:) so they never get stored and later served as a redirect target.
 */
function isValidUrl(value) {
  if (typeof value !== 'string') return false;

  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch (error) {
    return false;
  }
}

module.exports = { isValidUrl };
