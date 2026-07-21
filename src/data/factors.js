/**
 * Runtime factor store — resolved from Postgres once at startup and cached
 * in memory, so the hot estimation path stays synchronous and fast.
 *
 * Two regional factor sets:
 *   EU — ADEME Base Carbone (curated.js -> ademe ids)
 *   UK — DEFRA GHG Conversion Factors 2026 (curated-defra.js -> exact rows)
 * plus a world electricity table (ADEME country mixes, UK overridden by the
 * newer DEFRA 2026 factor).
 *
 * If the database or any curated factor is missing/ambiguous, init throws so
 * the server fails fast at startup rather than serving wrong numbers.
 */
const curatedEu = require("./curated");
const curatedUk = require("./curated-defra");
const { countries, normalizeName } = require("./countries");
const {
  getFactorsByIds,
  medianValueForUnit,
  findDefraFactors,
  getElectricityMixes,
} = require("../lib/db");

let cache = null;

const mapValues = (obj, fn) =>
  Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, fn(k, v)]));

// --- EU (ADEME) resolution --------------------------------------------------

function resolveAdeme(apiId, entry, byId, expectedUnitPattern, targetUnit) {
  const row = byId.get(entry.ademe_id);
  if (!row) {
    throw new Error(
      `Curated factor '${apiId}' -> ADEME id ${entry.ademe_id} not found in database. ` +
        `Re-run 'npm run import' or fix src/data/curated.js.`
    );
  }
  if (expectedUnitPattern && !expectedUnitPattern.test(row.unit_fr || "")) {
    throw new Error(
      `Curated factor '${apiId}' (ADEME ${entry.ademe_id}) has unit '${row.unit_fr}', ` +
        `which does not match expected ${expectedUnitPattern}.`
    );
  }
  const scale = entry.scale ?? 1;
  return {
    label: entry.label,
    co2e_kg_per_unit: row.value * scale,
    activity_unit: targetUnit,
    ademe_id: entry.ademe_id,
    ademe_name: [row.name_fr, row.attr_fr, row.frontier_fr]
      .filter(Boolean)
      .join(" | "),
    source: `ADEME Base Carbone (id ${entry.ademe_id})`,
    location: row.location,
    valid_until: row.validity || null,
  };
}

function collectAdemeIds() {
  const ids = new Set();
  for (const e of Object.values(curatedEu.shippingModes)) ids.add(e.ademe_id);
  for (const e of Object.values(curatedEu.packagingMaterials)) ids.add(e.ademe_id);
  for (const e of Object.values(curatedEu.itemPresets)) ids.add(e.ademe_id);
  for (const e of Object.values(curatedEu.productCategories)) ids.add(e.spend_ademe_id);
  return [...ids];
}

// --- UK (DEFRA) resolution --------------------------------------------------

async function resolveDefra(apiId, entry, targetUnit) {
  const rows = await findDefraFactors(entry.match);
  if (rows.length !== 1) {
    throw new Error(
      `Curated UK factor '${apiId}' matched ${rows.length} DEFRA rows (expected exactly 1). ` +
        `Check src/data/curated-defra.js against the imported workbook.`
    );
  }
  const row = rows[0];
  const scale = entry.scale ?? 1;
  return {
    label: entry.label,
    co2e_kg_per_unit: row.value * scale,
    activity_unit: targetUnit,
    defra_name: [row.activity, row.type, row.size, row.variant]
      .filter(Boolean)
      .join(" | "),
    source: `DEFRA GHG Conversion Factors ${row.year} (${row.sheet})`,
    location: "United Kingdom",
  };
}

// --- Electricity ------------------------------------------------------------

async function buildElectricity(ukFactor) {
  const mixes = await getElectricityMixes();
  const byFrName = new Map(mixes.map((r) => [r.sub_location, r]));

  const byCountry = {};
  const aliases = {}; // normalized name -> code (or direct key)

  for (const [code, names] of Object.entries(countries)) {
    const row = byFrName.get(names.fr);
    if (!row) continue;
    byCountry[code] = {
      country: code,
      name: names.en,
      co2e_kg_per_kwh: row.value,
      ademe_id: row.ademe_id,
      source: `ADEME Base Carbone world grid mix (id ${row.ademe_id})`,
      vintage_note:
        "ADEME world grid mixes are multi-year averages and may lag recent grid decarbonization.",
    };
    aliases[normalizeName(names.en)] = code;
    aliases[normalizeName(names.fr)] = code;
    byFrName.delete(names.fr);
  }

  // Remaining rows without an ISO mapping (French territories, sub-regions):
  // reachable via their normalized name.
  for (const [frName, row] of byFrName) {
    const key = normalizeName(frName);
    byCountry[key] = {
      country: key,
      name: frName,
      co2e_kg_per_kwh: row.value,
      ademe_id: row.ademe_id,
      source: `ADEME Base Carbone world grid mix (id ${row.ademe_id})`,
      vintage_note:
        "ADEME world grid mixes are multi-year averages and may lag recent grid decarbonization.",
    };
    aliases[key] = key;
  }

  // UK: prefer the much newer DEFRA 2026 factor over the ADEME world mix.
  byCountry.GB = {
    country: "GB",
    name: "United Kingdom",
    co2e_kg_per_kwh: ukFactor.co2e_kg_per_unit,
    source: ukFactor.source,
    vintage_note: null,
  };
  aliases[normalizeName("United Kingdom")] = "GB";
  aliases[normalizeName("Royaume-Uni")] = "GB";
  aliases.uk = "GB";

  return { byCountry, aliases };
}

// --- Init -------------------------------------------------------------------

async function initFactors() {
  if (cache) return cache;

  // EU set (batched ADEME fetch).
  const byId = await getFactorsByIds(collectAdemeIds());
  const foodStats = await medianValueForUnit("kgCO2e/kg de poids net");

  const euShipping = mapValues(curatedEu.shippingModes, (id, e) =>
    resolveAdeme(id, e, byId, /t\.km/, "tkm")
  );
  const euPackaging = mapValues(curatedEu.packagingMaterials, (id, e) =>
    resolveAdeme(id, e, byId, /kgCO2e\/(tonne|kg)/, "kg")
  );
  const itemPresets = mapValues(curatedEu.itemPresets, (id, e) => ({
    ...resolveAdeme(id, e, byId, /unité|appareil|livre/, "item"),
    category: e.category,
  }));
  const productCategories = mapValues(curatedEu.productCategories, (id, e) => {
    const spend = resolveAdeme(
      id,
      { ademe_id: e.spend_ademe_id, scale: 0.001, label: e.label },
      byId,
      /keuro/,
      "eur"
    );
    const cat = { label: e.label, spend_based: spend };
    if (id === "food_ambient" && foodStats) {
      cat.mass_based = {
        label: e.label,
        co2e_kg_per_unit: Math.round(foodStats.median * 1000) / 1000,
        activity_unit: "kg",
        source: `ADEME Agribalyse (median of ${foodStats.count} per-kg food factors)`,
        derived: true,
      };
    }
    return cat;
  });

  // UK set (DEFRA).
  const ukShipping = {};
  for (const [id, e] of Object.entries(curatedUk.shippingModes)) {
    ukShipping[id] = await resolveDefra(id, e, "tkm");
  }
  const ukPackaging = {};
  for (const [id, e] of Object.entries(curatedUk.packagingMaterials)) {
    ukPackaging[id] = await resolveDefra(id, e, "kg");
  }
  const ukElectricity = await resolveDefra(
    "electricity",
    curatedUk.electricity,
    "kwh"
  );

  // World electricity.
  const electricity = await buildElectricity(ukElectricity);

  cache = {
    regions: {
      EU: {
        label: "European Union / France (ADEME Base Carbone)",
        shippingModes: euShipping,
        packagingMaterials: euPackaging,
      },
      UK: {
        label: "United Kingdom (DEFRA GHG Conversion Factors 2026)",
        shippingModes: ukShipping,
        packagingMaterials: ukPackaging,
      },
    },
    itemPresets,
    productCategories,
    currencyToEur: curatedEu.currencyToEur,
    electricity,
  };
  return cache;
}

/** Access the cached tables. Throws if initFactors() has not run. */
function getFactors() {
  if (!cache) {
    throw new Error("Factors not initialized. Call initFactors() at startup.");
  }
  return cache;
}

module.exports = { initFactors, getFactors };
