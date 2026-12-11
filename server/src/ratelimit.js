// Tiny fixed-window rate limiter (per client IP), so a single client can't flood token or room
// creation. In-memory, which matches the rest of the app's single-process state.
export function rateLimit({ limit, windowMs = 60_000, now = () => Date.now(), message = 'Too many requests. Please wait a moment and try again.' }) {
  const hits = new Map(); // key -> { count, reset }
  let lastSweep = now();
  return (req, res, next) => {
    const t = now();
    if (t - lastSweep > windowMs) {
      for (const [k, v] of hits) if (v.reset <= t) hits.delete(k);
      lastSweep = t;
    }
    const key = req.ip || req.socket?.remoteAddress || 'unknown';
    let h = hits.get(key);
    if (!h || h.reset <= t) hits.set(key, (h = { count: 0, reset: t + windowMs }));
    h.count++;
    res.setHeader('RateLimit-Limit', String(limit));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, limit - h.count)));
    if (h.count > limit) {
      res.setHeader('Retry-After', String(Math.ceil((h.reset - t) / 1000)));
      return res.status(429).json({ error: message });
    }
    next();
  };
}

/** Conservative security headers that don't get in the way of WebRTC, workers or WebAssembly. */
export function securityHeaders({ frameAncestors = "'self'" } = {}) {
  return (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy', `frame-ancestors ${frameAncestors}`);
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self), fullscreen=(self), geolocation=(), payment=()');
    next();
  };
}
