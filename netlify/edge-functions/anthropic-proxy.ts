/// <reference types="https://edge.netlify.com" />

// Proxies requests at /api/anthropic/* to https://api.anthropic.com/*,
// injecting the ANTHROPIC_API_KEY held server-side. Streaming SSE responses
// pass through unchanged because we hand the upstream body straight to the
// client Response.

const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length'
]);

export default async (request: Request): Promise<Response> => {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) {
    return new Response(
      JSON.stringify({
        error: 'ANTHROPIC_API_KEY is not configured on the server.'
      }),
      { status: 500, headers: { 'content-type': 'application/json' } }
    );
  }

  const url = new URL(request.url);
  const targetPath = url.pathname.replace(/^\/api\/anthropic/, '');
  if (!targetPath.startsWith('/v1/')) {
    return new Response('Not found', { status: 404 });
  }
  const targetUrl = `https://api.anthropic.com${targetPath}${url.search}`;

  const headers = new Headers();
  for (const [name, value] of request.headers) {
    if (!HOP_BY_HOP.has(name.toLowerCase())) {
      headers.set(name, value);
    }
  }
  // Strip anything the browser may have sent; the proxy is the source of auth.
  headers.delete('x-api-key');
  headers.delete('authorization');
  headers.delete('anthropic-dangerous-direct-browser-access');
  headers.set('x-api-key', apiKey);
  if (!headers.has('anthropic-version')) {
    headers.set('anthropic-version', '2023-06-01');
  }

  const init: RequestInit & { duplex?: 'half' } = {
    method: request.method,
    headers,
    redirect: 'manual'
  };
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    init.body = request.body;
    init.duplex = 'half';
  }

  const upstream = await fetch(targetUrl, init);

  const respHeaders = new Headers();
  for (const [name, value] of upstream.headers) {
    if (!HOP_BY_HOP.has(name.toLowerCase())) {
      respHeaders.set(name, value);
    }
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: respHeaders
  });
};

export const config = {
  path: '/api/anthropic/*'
};
