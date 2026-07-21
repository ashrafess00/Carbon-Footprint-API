/**
 * Import the ADEME Base Carbone CSV export into Postgres.
 *
 * Usage:
 *   node scripts/import-ademe.js            # skips if already imported
 *   node scripts/import-ademe.js --force    # always rebuild the table
 *
 * Input : data_docs/base-carboner.csv  (full ADEME Base Carbone export, UTF-8)
 * Output: `factors` + `meta` tables in the configured Postgres database
 *
 * Only rows that are usable emission factors are kept:
 *   Type Ligne          = "Elément"           (not "Poste" sub-components)
 *   Type de l'élément   = "Facteur d'émission" (not "Données source")
 *   Statut              != "Archivé"
 *   Total poste non décomposé is a number     (the kgCO2e factor value)
 */
const fs = require("node:fs");
const path = require("node:path");
const { pool, waitForDb, query, close } = require("../src/lib/db");
const { parseCsv } = require("./lib/parse-csv");

const CSV_PATH = path.join(__dirname, "..", "data_docs", "base-carboner.csv");
const force = process.argv.includes("--force");

const parseNum = (s) => {
  if (s === "" || s === undefined) return NaN;
  return parseFloat(String(s).replace(",", "."));
};

async function tableIsPopulated() {
  try {
    const { rows } = await query(
      "SELECT value FROM meta WHERE key = 'factor_count'"
    );
    return rows[0] ? parseInt(rows[0].value, 10) : 0;
  } catch {
    return 0; // table doesn't exist yet
  }
}

async function main() {
  if (!fs.existsSync(CSV_PATH)) {
    console.error(`CSV not found: ${CSV_PATH}`);
    process.exit(1);
  }

  console.log("Waiting for Postgres...");
  await waitForDb();

  if (!force) {
    const existing = await tableIsPopulated();
    if (existing > 0) {
      console.log(
        `Database already has ${existing} factors (use --force to rebuild).`
      );
      return;
    }
  }

  console.log("Parsing CSV...");
  const rows = parseCsv(fs.readFileSync(CSV_PATH, "utf8"));
  const header = rows[0];
  const col = (name) => {
    const idx = header.findIndex((h) => h === name);
    if (idx === -1) throw new Error(`Column not found in CSV: ${name}`);
    return idx;
  };

  const C = {
    type: col("Type Ligne"),
    id: col("Identifiant de l'élément"),
    elemType: col("Type de l'élément"),
    status: col("Statut de l'élément"),
    nameFr: col("Nom base français"),
    nameEn: col("Nom base anglais"),
    attrFr: col("Nom attribut français"),
    attrEn: col("Nom attribut anglais"),
    frontierFr: col("Nom frontière français"),
    category: col("Code de la catégorie"),
    tagsFr: col("Tags français"),
    unitFr: col("Unité français"),
    unitEn: col("Unité anglais"),
    source: col("Source"),
    program: col("Programme"),
    location: col("Localisation géographique"),
    subLocFr: col("Sous-localisation géographique français"),
    validity: col("Période de validité"),
    uncertainty: col("Incertitude"),
    modified: col("Date de modification"),
    total: col("Total poste non décomposé"),
  };

  const usable = [];
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (row[C.type] !== "Elément") continue;
    if (row[C.elemType] !== "Facteur d'émission") continue;
    if (/^Archiv/.test(row[C.status] || "")) continue;
    if (!Number.isFinite(parseNum(row[C.total]))) continue;
    usable.push(row);
  }
  console.log(
    `Rows in file: ${rows.length - 1}, usable factors: ${usable.length}`
  );

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DROP TABLE IF EXISTS factors");
    await client.query("DROP TABLE IF EXISTS meta");
    await client.query(`
      CREATE TABLE factors (
        ademe_id     INTEGER NOT NULL,
        status       TEXT,
        name_fr      TEXT NOT NULL,
        name_en      TEXT,
        attr_fr      TEXT,
        attr_en      TEXT,
        frontier_fr  TEXT,
        category     TEXT,
        tags_fr      TEXT,
        unit_fr      TEXT,
        unit_en      TEXT,
        value        DOUBLE PRECISION NOT NULL,
        source       TEXT,
        program      TEXT,
        location     TEXT,
        sub_location TEXT,
        validity     TEXT,
        uncertainty  TEXT,
        modified     TEXT
      );
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
    `);

    // Bulk insert in batches using multi-row VALUES.
    const COLS = 19;
    const BATCH = 500;
    const seen = new Set();
    let duplicates = 0;

    for (let start = 0; start < usable.length; start += BATCH) {
      const slice = usable.slice(start, start + BATCH);
      const values = [];
      const placeholders = slice.map((row, i) => {
        const ademeId = parseInt(row[C.id], 10);
        if (seen.has(ademeId)) duplicates++;
        seen.add(ademeId);
        values.push(
          ademeId,
          row[C.status] || null,
          row[C.nameFr] || "",
          row[C.nameEn] || null,
          row[C.attrFr] || null,
          row[C.attrEn] || null,
          row[C.frontierFr] || null,
          row[C.category] || null,
          row[C.tagsFr] || null,
          row[C.unitFr] || null,
          row[C.unitEn] || null,
          parseNum(row[C.total]),
          row[C.source] || null,
          row[C.program] || null,
          row[C.location] || null,
          row[C.subLocFr] || null,
          row[C.validity] || null,
          row[C.uncertainty] || null,
          row[C.modified] || null
        );
        const base = i * COLS;
        return `(${Array.from({ length: COLS }, (_, k) => `$${base + k + 1}`).join(",")})`;
      });
      await client.query(
        `INSERT INTO factors (
          ademe_id, status, name_fr, name_en, attr_fr, attr_en, frontier_fr,
          category, tags_fr, unit_fr, unit_en, value, source, program,
          location, sub_location, validity, uncertainty, modified
        ) VALUES ${placeholders.join(",")}`,
        values
      );
    }

    await client.query(
      "CREATE INDEX idx_factors_ademe_id ON factors(ademe_id)"
    );
    await client.query(
      "CREATE INDEX idx_factors_category ON factors(category)"
    );
    await client.query("CREATE INDEX idx_factors_unit ON factors(unit_fr)");

    const meta = [
      ["imported_at", new Date().toISOString()],
      ["source_file", path.basename(CSV_PATH)],
      ["factor_count", String(usable.length)],
    ];
    for (const [key, value] of meta) {
      await client.query(
        "INSERT INTO meta (key, value) VALUES ($1, $2)",
        [key, value]
      );
    }

    await client.query("COMMIT");

    if (duplicates > 0) {
      console.warn(
        `Warning: ${duplicates} duplicate ademe_id values found (kept all rows).`
      );
    }
    console.log(`Imported ${usable.length} factors into Postgres.`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

main()
  .then(() => close())
  .catch(async (err) => {
    console.error(err.message);
    await close();
    process.exit(1);
  });
