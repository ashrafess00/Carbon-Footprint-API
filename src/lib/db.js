/**
 * Postgres access to the ADEME factor database.
 * The `factors` table is populated from the CSV export by `npm run import`.
 */
const { Pool } = require("pg");
const config = require("../config");

const pool = new Pool(config.db);

// Surface unexpected idle-client errors instead of crashing silently.
pool.on("error", (err) => {
  console.error("Unexpected Postgres pool error:", err.message);
});

const query = (text, params) => pool.query(text, params);

/**
 * Wait until Postgres accepts connections. Useful at startup when the DB
 * container may not be ready yet (docker-compose).
 */
async function waitForDb({ retries = 30, delayMs = 1000 } = {}) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await pool.query("SELECT 1");
      return;
    } catch (err) {
      if (attempt === retries) {
        throw new Error(
          `Could not connect to Postgres after ${retries} attempts: ${err.message}`
        );
      }
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

/** Fetch one factor by its ADEME id. */
async function getFactorById(ademeId) {
  const { rows } = await query(
    "SELECT * FROM factors WHERE ademe_id = $1 LIMIT 1",
    [ademeId]
  );
  return rows[0] || null;
}

/** Fetch many factors by ADEME id in a single round-trip. */
async function getFactorsByIds(ademeIds) {
  const { rows } = await query(
    "SELECT * FROM factors WHERE ademe_id = ANY($1::int[])",
    [ademeIds]
  );
  return new Map(rows.map((r) => [r.ademe_id, r]));
}

/** Case-insensitive substring search over names, attributes and tags. */
async function searchFactors(q, limit = 20) {
  const like = `%${q.toLowerCase()}%`;
  const { rows } = await query(
    `SELECT ademe_id, name_fr, name_en, attr_fr, attr_en, frontier_fr,
            category, unit_fr, unit_en, value, source, location, validity
     FROM factors
     WHERE lower(name_fr) LIKE $1
        OR lower(coalesce(name_en, '')) LIKE $1
        OR lower(coalesce(attr_fr, '')) LIKE $1
        OR lower(coalesce(attr_en, '')) LIKE $1
        OR lower(coalesce(tags_fr, '')) LIKE $1
     ORDER BY length(name_fr) ASC
     LIMIT $2`,
    [like, limit]
  );
  return rows;
}

/** Median value across all factors matching a unit (used for derived stats). */
async function medianValueForUnit(unitFr) {
  const { rows } = await query(
    `SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY value) AS median,
            count(*)::int AS count
     FROM factors WHERE unit_fr = $1`,
    [unitFr]
  );
  if (!rows[0] || rows[0].count === 0) return null;
  return { median: Number(rows[0].median), count: rows[0].count };
}

/**
 * Find DEFRA rows matching an exact spec ({sheet, activity, type, size,
 * unit, variant}). Missing keys are not constrained.
 */
async function findDefraFactors(match) {
  const clauses = [];
  const params = [];
  for (const key of ["sheet", "activity", "type", "size", "unit", "variant"]) {
    if (match[key] !== undefined) {
      params.push(match[key]);
      clauses.push(`coalesce(${key === "type" ? "type" : key}, '') = $${params.length}`);
    }
  }
  const { rows } = await query(
    `SELECT * FROM defra_factors WHERE ${clauses.join(" AND ")}`,
    params
  );
  return rows;
}

/**
 * All ADEME world electricity grid mixes (kgCO2e/kWh, 'mix moyen'),
 * keyed by the French country name in sub_location.
 */
async function getElectricityMixes() {
  const { rows } = await query(
    `SELECT ademe_id, sub_location, value, validity, modified
     FROM factors
     WHERE category LIKE 'Electricité > Mix réseau électrique%'
       AND unit_fr = 'kgCO2e/kWh'
       AND attr_fr = 'mix moyen'
       AND coalesce(sub_location, '') <> ''`
  );
  return rows;
}

/** Import metadata (imported_at, factor_count, ...). */
async function getMeta() {
  const { rows } = await query("SELECT key, value FROM meta");
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

async function close() {
  await pool.end();
}

module.exports = {
  pool,
  query,
  waitForDb,
  getFactorById,
  getFactorsByIds,
  searchFactors,
  medianValueForUnit,
  findDefraFactors,
  getElectricityMixes,
  getMeta,
  close,
};
