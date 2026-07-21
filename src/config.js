/**
 * Central configuration, read from environment variables.
 *
 * Postgres connection: prefer DATABASE_URL (e.g. from docker-compose or a
 * hosting provider); otherwise fall back to individual PG* variables with
 * local-dev defaults. We pass ONE or the OTHER to pg — never both — to avoid
 * ambiguity about which wins.
 */
const poolMax = parseInt(process.env.PG_POOL_MAX, 10) || 10;

const db = process.env.DATABASE_URL
  ? { connectionString: process.env.DATABASE_URL, max: poolMax }
  : {
      host: process.env.PGHOST || "localhost",
      port: parseInt(process.env.PGPORT, 10) || 5432,
      user: process.env.PGUSER || "carbon",
      password: process.env.PGPASSWORD || "carbon",
      database: process.env.PGDATABASE || "carbon",
      max: poolMax,
    };

module.exports = {
  port: parseInt(process.env.PORT, 10) || 3000,
  nodeEnv: process.env.NODE_ENV || "development",
  db,
  // When set, /v1 requests must carry a matching X-RapidAPI-Proxy-Secret
  // header. Leave unset locally and in tests to disable the gate.
  rapidApiProxySecret: process.env.RAPIDAPI_PROXY_SECRET || null,
  // Trust N proxy hops (RapidAPI gateway + host load balancer) so req.ip
  // reflects the real client. Default 1 in production, 0 otherwise.
  trustProxy:
    process.env.TRUST_PROXY !== undefined
      ? parseInt(process.env.TRUST_PROXY, 10)
      : process.env.NODE_ENV === "production"
        ? 1
        : 0,
};
