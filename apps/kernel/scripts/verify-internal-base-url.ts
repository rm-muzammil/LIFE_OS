import assert from 'node:assert/strict';
import { getInternalBaseUrl } from '@/lib/internal-base-url';

const request = { nextUrl: { origin: 'https://deployment.example.test' } };

assert.equal(
  getInternalBaseUrl(request, {
    INTERNAL_BASE_URL: 'https://internal.example.test',
    VERCEL_PROJECT_PRODUCTION_URL: 'production.example.test',
  }),
  'https://internal.example.test',
  'INTERNAL_BASE_URL takes precedence'
);
assert.equal(
  getInternalBaseUrl(request, {
    VERCEL_PROJECT_PRODUCTION_URL: 'production.example.test',
  }),
  'https://production.example.test',
  'production URL is normalized to HTTPS'
);
assert.equal(
  getInternalBaseUrl(request, {}),
  'https://deployment.example.test',
  'request origin is the final fallback'
);
assert.throws(
  () => getInternalBaseUrl(request, { INTERNAL_BASE_URL: 'http://internal.example.test' }),
  /INTERNAL_BASE_URL must be a valid HTTPS origin without a path/,
  'configured internal URL rejects non-HTTPS'
);
assert.throws(
  () => getInternalBaseUrl(request, { INTERNAL_BASE_URL: 'https://internal.example.test/api' }),
  /INTERNAL_BASE_URL must be a valid HTTPS origin without a path/,
  'configured internal URL rejects paths'
);

console.log('PASS internal base URL precedence and validation');
