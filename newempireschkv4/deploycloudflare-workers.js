const CACHE_TTL = {
  static: 86400,
  api: 60,
  admin: 0,
};

const SECURITY_HEADERS = {
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-XSS-Protection': '1; mode=block',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

function getOrigin(env) {
  const origin = env.ORIGIN;
  if (!origin) return null;

  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function copyResponse(originRes, securityHeaders = SECURITY_HEADERS) {
  const headers = new Headers(originRes.headers);
  for (const [name, value] of Object.entries(securityHeaders)) {
    headers.set(name, value);
  }
  return new Response(originRes.body, {
    status: originRes.status,
    statusText: originRes.statusText,
    headers,
  });
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const method = request.method;

    if (method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: {
          ...SECURITY_HEADERS,
          'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': request.headers.get('Access-Control-Request-Headers') || 'Content-Type',
        },
      });
    }

    const origin = getOrigin(env);
    if (!origin) {
      return new Response('Worker origin is not configured', {
        status: 500,
        headers: SECURITY_HEADERS,
      });
    }

    try {
      // ── Static ──
      if (url.pathname === '/' || url.pathname.startsWith('/public/') || url.pathname === '/admin') {
        const originUrl = new URL(url.pathname + url.search, origin);
        const headers = new Headers(request.headers);
        headers.delete('host');
        headers.delete('content-length');
        const originRes = await fetch(originUrl.toString(), {
          method,
          headers,
          body: ['GET', 'HEAD'].includes(method) ? undefined : request.body,
        });

        const res = copyResponse(originRes);
        if (url.pathname.startsWith('/public/')) {
          res.headers.set('Cache-Control', `public, max-age=${CACHE_TTL.static}`);
        } else if (url.pathname === '/admin') {
          res.headers.set('Cache-Control', `private, no-store, max-age=${CACHE_TTL.admin}`);
        } else {
          res.headers.set('Cache-Control', 'no-cache');
        }
        return res;
      }

      // ── API ──
      if (url.pathname.startsWith('/api/') || url.pathname === '/health') {
        const originUrl = new URL(url.pathname + url.search, origin);
        const headers = new Headers(request.headers);
        headers.delete('host');
        headers.delete('content-length');

        const originReq = new Request(originUrl.toString(), {
          method,
          headers,
          body: ['GET', 'HEAD'].includes(method) ? undefined : request.body,
        });

        const originRes = await fetch(originReq);
        const res = copyResponse(originRes);

        if (method === 'GET' && url.pathname.startsWith('/api/checker/results')) {
          res.headers.set('Cache-Control', `public, max-age=${CACHE_TTL.api}`);
        } else if (method !== 'GET') {
          res.headers.set('Cache-Control', 'no-store');
        }
        return res;
      }

      return new Response('Not Found', { status: 404, headers: SECURITY_HEADERS });
    } catch (error) {
      return new Response('Bad Gateway', {
        status: 502,
        headers: SECURITY_HEADERS,
      });
    }
  },
};
