/**
 * Import the DEFRA / UK Government GHG Conversion Factors workbook (xlsx)
 * into Postgres.
 *
 * Usage:
 *   node scripts/import-defra.js            # skips if already imported
 *   node scripts/import-defra.js --force    # always rebuild
 *
 * Input : data_docs/ghg-conversion-factors-2026-full-set.xlsx
 * Output: `defra_factors` table
 *
 * Only the sheets relevant to this API are imported. Each sheet contains
 * repeated header blocks of the form:
 *
 *        |        |      | Diesel   | Diesel            | ...   <- group row
 *   Activity | Type | Unit | kg CO2e | kg CO2e of CO2... | ...   <- header row
 *   Vans | Class I | tonne.km | 0.879 | ...                      <- data rows
 *
 * The scanner finds every header row (a row containing the cell 'Activity'),
 * reads label columns (Activity/Type/Material/Size/Country/Unit/Year) and
 * emits one DB row per data row x each plain 'kg CO2e' column, using the
 * group-row cell above it as the variant label (e.g. 'Diesel',
 * 'Average laden', 'Primary material production').
 */
const fs = require("node:fs");
const path = require("node:path");
const ExcelJS = require("exceljs");
const { pool, waitForDb, query, close } = require("../src/lib/db");

const XLSX_PATH = path.join(
  __dirname,
  "..",
  "data_docs",
  "ghg-conversion-factors-2026-full-set.xlsx"
);
const YEAR = "2026";
const SHEETS = ["Freighting goods", "Material use", "UK electricity"];
const force = process.argv.includes("--force");

/** Extract a plain value from an exceljs cell (formulas, rich text, ...). */
function cellValue(cell) {
  let v = cell.value;
  if (v && typeof v === "object") {
    if (v.richText) v = v.richText.map((t) => t.text).join("");
    else if (v.result !== undefined) v = v.result;
    else if (v.text !== undefined) v = v.text;
    else if (v instanceof Date) v = v.toISOString();
  }
  return v === null || v === undefined ? "" : v;
}

const cellText = (cell) => String(cellValue(cell)).replace(/\s+/g, " ").trim();

const toNumber = (v) => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const n = parseFloat(String(v).replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
};

const LABEL_HEADERS = new Set([
  "Activity",
  "Type",
  "Material",
  "Size",
  "Country",
  "Unit",
  "Year",
]);

/** Scan one worksheet, returning factor rows. */
function scanSheet(ws) {
  const out = [];
  const maxCol = Math.min(ws.columnCount, 80);

  for (let r = 1; r <= ws.rowCount; r++) {
    const headerRow = ws.getRow(r);
    let isHeader = false;
    for (let c = 1; c <= Math.min(maxCol, 6); c++) {
      if (cellText(headerRow.getCell(c)) === "Activity") {
        isHeader = true;
        break;
      }
    }
    if (!isHeader) continue;

    // Build column map from this header row + the group row above it.
    const groupRow = ws.getRow(r - 1);
    const labelCols = {};
    const valueCols = [];
    for (let c = 1; c <= maxCol; c++) {
      const h = cellText(headerRow.getCell(c));
      if (!h) continue;
      if (LABEL_HEADERS.has(h)) {
        // First occurrence wins (merged headers can repeat text).
        if (!(h in labelCols)) labelCols[h] = c;
      } else if (h === "kg CO2e") {
        valueCols.push({ col: c, variant: cellText(groupRow.getCell(c)) });
      }
    }
    if (labelCols.Activity === undefined || valueCols.length === 0) continue;

    // Read data rows until the block ends.
    for (let dr = r + 1; dr <= ws.rowCount; dr++) {
      const row = ws.getRow(dr);
      const activity = cellText(row.getCell(labelCols.Activity));

      // A new header block or FAQ section ends this table.
      if (activity === "Activity" || activity === "FAQs") break;

      const type =
        labelCols.Type !== undefined
          ? cellText(row.getCell(labelCols.Type))
          : labelCols.Material !== undefined
            ? cellText(row.getCell(labelCols.Material))
            : labelCols.Country !== undefined
              ? cellText(row.getCell(labelCols.Country))
              : "";
      if (!activity && !type) break; // blank row -> end of block

      const size =
        labelCols.Size !== undefined ? cellText(row.getCell(labelCols.Size)) : "";
      const unit =
        labelCols.Unit !== undefined ? cellText(row.getCell(labelCols.Unit)) : "";
      const year =
        labelCols.Year !== undefined
          ? cellText(row.getCell(labelCols.Year))
          : YEAR;

      for (const vc of valueCols) {
        const value = toNumber(cellValue(row.getCell(vc.col)));
        if (value === null) continue;
        out.push({
          sheet: ws.name,
          activity,
          type,
          size,
          unit,
          variant: vc.variant,
          year,
          value,
        });
      }
      r = dr; // continue outer scan after this block
    }
  }
  return out;
}

async function alreadyImported() {
  try {
    const { rows } = await query(
      "SELECT value FROM meta WHERE key = 'defra_factor_count'"
    );
    return rows[0] ? parseInt(rows[0].value, 10) : 0;
  } catch {
    return 0;
  }
}

async function main() {
  if (!fs.existsSync(XLSX_PATH)) {
    console.error(`Workbook not found: ${XLSX_PATH}`);
    process.exit(1);
  }

  console.log("Waiting for Postgres...");
  await waitForDb();

  if (!force) {
    const existing = await alreadyImported();
    if (existing > 0) {
      console.log(
        `DEFRA data already imported (${existing} factors; use --force to rebuild).`
      );
      return;
    }
  }

  console.log("Parsing DEFRA workbook...");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(XLSX_PATH);

  const factors = [];
  for (const name of SHEETS) {
    const ws = wb.getWorksheet(name);
    if (!ws) throw new Error(`Sheet not found in workbook: ${name}`);
    const rows = scanSheet(ws);
    console.log(`  ${name}: ${rows.length} factors`);
    factors.push(...rows);
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("DROP TABLE IF EXISTS defra_factors");
    await client.query(`
      CREATE TABLE defra_factors (
        id       SERIAL PRIMARY KEY,
        sheet    TEXT NOT NULL,
        activity TEXT NOT NULL,
        type     TEXT,
        size     TEXT,
        unit     TEXT,
        variant  TEXT,
        year     TEXT,
        value    DOUBLE PRECISION NOT NULL
      )
    `);

    const COLS = 8;
    const BATCH = 500;
    for (let start = 0; start < factors.length; start += BATCH) {
      const slice = factors.slice(start, start + BATCH);
      const values = [];
      const placeholders = slice.map((f, i) => {
        values.push(f.sheet, f.activity, f.type, f.size, f.unit, f.variant, f.year, f.value);
        const b = i * COLS;
        return `(${Array.from({ length: COLS }, (_, k) => `$${b + k + 1}`).join(",")})`;
      });
      await client.query(
        `INSERT INTO defra_factors (sheet, activity, type, size, unit, variant, year, value)
         VALUES ${placeholders.join(",")}`,
        values
      );
    }
    await client.query(
      "CREATE INDEX idx_defra_sheet_activity ON defra_factors(sheet, activity)"
    );

    await client.query(
      `INSERT INTO meta (key, value) VALUES
         ('defra_imported_at', $1),
         ('defra_source_file', $2),
         ('defra_factor_count', $3)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [new Date().toISOString(), path.basename(XLSX_PATH), String(factors.length)]
    );

    await client.query("COMMIT");
    console.log(`Imported ${factors.length} DEFRA factors into Postgres.`);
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
