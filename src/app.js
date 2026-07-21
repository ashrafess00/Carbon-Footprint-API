const express = require("express");
const helmet = require("helmet");
const config = require("./config");
const { ApiError } = require("./lib/errors");
const requestLog = require("./middleware/request-log");
const rapidApiAuth = require("./middleware/rapidapi-auth");
const estimateRoutes = require("./routes/estimate");
const referenceRoutes = require("./routes/reference");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", config.trustProxy);
app.use(helmet());
app.use(requestLog);
app.use(express.json({ limit: "100kb" }));

// Health check (useful for hosting platforms and RapidAPI monitors).
// Deliberately exempt from the RapidAPI gate so uptime probes work.
app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

// All /v1 traffic must come through the RapidAPI gateway (when configured).
app.use("/v1", rapidApiAuth);

app.use("/v1/estimate", estimateRoutes);
app.use("/v1", referenceRoutes);

// 404 for unknown routes.
app.use((_req, res) => {
  res.status(404).json({
    error: {
      code: "not_found",
      message:
        "Unknown route. Available: POST /v1/estimate/{order|shipping|packaging|product|electricity|factor}, GET /v1/{factors|regions|modes|materials|items|categories|countries|methodology}.",
    },
  });
});

// Central error handler.
app.use((err, _req, res, _next) => {
  if (err instanceof ApiError) {
    return res.status(err.status).json(err.toJSON());
  }
  // Malformed JSON body from express.json().
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({
      error: { code: "invalid_json", message: "Request body is not valid JSON." },
    });
  }
  console.error(err);
  return res.status(500).json({
    error: { code: "internal_error", message: "Internal server error." },
  });
});

module.exports = app;
