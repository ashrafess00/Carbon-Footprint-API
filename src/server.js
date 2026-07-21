const app = require("./app");
const config = require("./config");
const { waitForDb, close } = require("./lib/db");
const { initFactors } = require("./data/factors");

async function start() {
  console.log("Connecting to Postgres...");
  await waitForDb();

  console.log("Resolving curated factors from database...");
  await initFactors();

  const server = app.listen(config.port, () => {
    console.log(
      `Carbon Footprint API listening on http://localhost:${config.port}`
    );
  });

  const shutdown = async (signal) => {
    console.log(`\n${signal} received, shutting down...`);
    server.close(async () => {
      await close();
      process.exit(0);
    });
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

start().catch((err) => {
  console.error("Startup failed:", err.message);
  process.exit(1);
});
