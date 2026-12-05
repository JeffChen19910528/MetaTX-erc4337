// Hardened JSON-RPC front end of the bundler.
const express = require("express");
const crypto = require("crypto");
const { RejectError } = require("./validate");

const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

function safeEqual(a, b) {
  const x = crypto.createHash("sha256").update(a).digest();
  const y = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(x, y);
}

// Token bucket per client address, O(1) per request.
function rateLimiter(ratePerSec, now = Date.now) {
  const buckets = new Map();
  return (key) => {
    const t = now();
    let b = buckets.get(key);
    if (!b) {
      if (buckets.size >= 10000) buckets.delete(buckets.keys().next().value);
      buckets.set(key, (b = { tokens: ratePerSec * 2, at: t }));
    }
    b.tokens = Math.min(ratePerSec * 2, b.tokens + ((t - b.at) / 1000) * ratePerSec);
    b.at = t;
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
  };
}

function createApp({ bundler, entryPointAddress, host = "127.0.0.1", apiKey = "", allowedHosts = [], ratePerSec = 2000 }) {
  if (!LOOPBACK.has(host) && !apiKey) {
    throw new Error("BUNDLER_API_KEY is required when the bundler listens on a non-loopback address");
  }
  const hosts = new Set([...LOOPBACK, "[::1]", ...allowedHosts]);
  const allow = rateLimiter(ratePerSec);
  const app = express();
  app.disable("x-powered-by");

  app.use((req, res, next) => {
    const name = String(req.headers.host || "").toLowerCase().replace(/:\d+$/, "");
    if (!hosts.has(name)) return res.status(403).send({ error: "Host not allowed" });
    if (!allow(req.socket.remoteAddress)) return res.status(429).send({ error: "Too many requests" });
    if (apiKey && !safeEqual(String(req.headers["x-api-key"] || ""), apiKey)) {
      return res.status(401).send({ error: "Unauthorized" });
    }
    next();
  });
  app.use(express.json({ limit: "32kb" }));

  app.post("/", (req, res) => {
    const { method, params } = req.body || {};
    if (method !== "eth_sendUserOperation") {
      return res.status(400).send({ error: "Only eth_sendUserOperation is supported" });
    }
    if (!Array.isArray(params) || params.length !== 2 || typeof params[1] !== "string") {
      return res.status(400).send({ error: "params must be [userOp, entryPoint]" });
    }
    if (params[1].toLowerCase() !== entryPointAddress.toLowerCase()) {
      return res.status(400).send({ error: "EntryPoint address mismatch" });
    }
    bundler.admit(params[0]);
    res.send({ result: "UserOperation queued" });
  });

  // Never echo internals (stack traces, paths) back to the client.
  app.use((err, req, res, next) => {
    if (err instanceof RejectError) return res.status(err.status).send({ error: err.message });
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error("⚠️ request failed:", err.message);
    res.status(status).send({ error: status === 500 ? "Internal error" : "Bad request" });
  });

  return app;
}

module.exports = { createApp, rateLimiter };
