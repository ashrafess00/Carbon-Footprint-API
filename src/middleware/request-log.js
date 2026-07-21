/**
 * Minimal structured request logging (one JSON line per request).
 * Disabled under NODE_ENV=test to keep test output clean.
 */
const config = require("../config");

function requestLog(req, res, next) {
  if (config.nodeEnv === "test") return next();

  const start = process.hrtime.bigint();
  res.on("finish", () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    console.log(
      JSON.stringify({
        t: new Date().toISOString(),
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        ms: Math.round(ms),
        ip: req.ip,
      })
    );
  });
  next();
}

module.exports = requestLog;
