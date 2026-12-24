/**
 * Test-only fetch interceptor for outgoing Web Push requests.
 *
 * Loaded with `node --import` in the isolated Node test server (and imported
 * directly by the test runner for the Cloudflare handler shim). Only requests
 * to `https://push.test` are intercepted; everything else passes through to the
 * real fetch untouched. Nothing here is used by the application itself.
 */
import { appendFileSync } from 'node:fs';

const logPath = process.env.PUSH_MOCK_LOG || '';
const realFetch = globalThis.fetch.bind(globalThis);

const record = (entry) => {
  if (logPath) appendFileSync(logPath, `${JSON.stringify(entry)}\n`);
};

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return realFetch(input, init);
  }
  if (parsed.origin !== 'https://push.test') return realFetch(input, init);

  const body = init.body ? Buffer.from(init.body).toString('base64') : '';
  const headers = init.headers && typeof init.headers === 'object' ? { ...init.headers } : {};

  if (parsed.pathname.startsWith('/neterr/')) {
    record({ endpoint: url, outcome: 'neterr', at: Date.now() });
    throw new TypeError('mock push network failure');
  }

  let status = 201;
  if (parsed.pathname.startsWith('/gone/')) status = 410;
  else if (parsed.pathname.startsWith('/missing/')) status = 404;
  else if (parsed.pathname.startsWith('/fail/')) status = 500;

  record({ endpoint: url, status, at: Date.now(), headers, body });
  return new Response(null, { status });
};
