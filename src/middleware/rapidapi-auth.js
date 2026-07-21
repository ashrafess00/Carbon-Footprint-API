/**
 * RapidAPI gateway authentication.
 *
 * RapidAPI forwards every proxied request with a secret header
 * (X-RapidAPI-Proxy-Secret). Verifying it ensures requests actually came
 * through RapidAPI — so nobody can hit the origin URL directly and bypass
 * your metering/billing.
 *
 * If no secret is configured (local dev, tests), the gate is disabled and
 * all requests pass through.
 */
const crypto = require("node:crypto");
const config = require("../config");

function timingSafeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  // Compare against a fixed-length digest so length differences don't leak
  // and never throw on mismatched buffer lengths.
  const ah = crypto.createHash("sha256").update(ab).digest();
  const bh = crypto.createHash("sha256").update(bb).digest();
  return crypto.timingSafeEqual(ah, bh);
}

function rapidApiAuth(req, res, next) {
  const secret = config.rapidApiProxySecret;
  if (!secret) return next(); // gate disabled

  const provided = req.get("X-RapidAPI-Proxy-Secret");
  if (provided && timingSafeEqual(provided, secret)) return next();

  return res.status(403).json({
    error: {
      code: "forbidden",
      message:
        "This API must be called through the RapidAPI gateway. Direct access is not allowed.",
    },
  });
}

module.exports = rapidApiAuth;
