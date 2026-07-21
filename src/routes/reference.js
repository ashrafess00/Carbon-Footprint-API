const { Router } = require("express");
const { getFactors } = require("../data/factors");
const { searchFactors, getFactorById, getMeta } = require("../lib/db");
const { badRequest } = require("../lib/errors");

const router = Router();

const listify = (obj) =>
  Object.entries(obj).map(([id, f]) => ({ id, ...f }));

/** Merge per-region factor tables into [{ id, regions: { EU: {...}, UK: {...} } }]. */
function listifyRegional(pick) {
  const { regions } = getFactors();
  const ids = new Set();
  for (const set of Object.values(regions)) {
    for (const id of Object.keys(pick(set))) ids.add(id);
  }
  return [...ids].map((id) => {
    const entry = { id, regions: {} };
    for (const [regionKey, set] of Object.entries(regions)) {
      const f = pick(set)[id];
      if (f) entry.regions[regionKey] = f;
    }
    return entry;
  });
}

// Curated factors overview — transparency endpoint.
router.get("/factors", async (_req, res) => {
  const { regions, itemPresets, productCategories, currencyToEur, electricity } =
    getFactors();
  res.json({
    regions: Object.fromEntries(
      Object.entries(regions).map(([k, v]) => [k, v.label])
    ),
    shipping_modes: listifyRegional((s) => s.shippingModes),
    packaging_materials: listifyRegional((s) => s.packagingMaterials),
    item_presets: listify(itemPresets),
    product_categories: listify(productCategories),
    electricity_countries: Object.keys(electricity.byCountry).length,
    supported_currencies: Object.keys(currencyToEur),
    database: await getMeta(),
  });
});

// Search the full ADEME database (6,500+ factors).
router.get("/factors/search", async (req, res) => {
  const q = (req.query.q || "").trim();
  if (q.length < 2) {
    throw badRequest(
      "invalid_query",
      "Query parameter 'q' is required (min 2 characters). Example: /v1/factors/search?q=jeans"
    );
  }
  const limit = Math.min(parseInt(req.query.limit, 10) || 20, 100);
  const results = await searchFactors(q, limit);
  res.json({ query: q, count: results.length, results });
});

// One ADEME factor by id.
router.get("/factors/:id", async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id <= 0) {
    throw badRequest("invalid_field", "Factor id must be a positive integer.");
  }
  const row = await getFactorById(id);
  if (!row) {
    return res.status(404).json({
      error: {
        code: "unknown_factor",
        message: `No ADEME factor with id ${id}. Find factors via GET /v1/factors/search?q=...`,
      },
    });
  }
  res.json(row);
});

// Supported regions.
router.get("/regions", (_req, res) => {
  const { regions } = getFactors();
  res.json({
    default: "EU",
    regions: Object.entries(regions).map(([id, r]) => ({
      id,
      label: r.label,
      shipping_modes: Object.keys(r.shippingModes),
      packaging_materials: Object.keys(r.packagingMaterials),
    })),
  });
});

// Supported shipping modes (per region).
router.get("/modes", (_req, res) => {
  res.json({ modes: listifyRegional((s) => s.shippingModes) });
});

// Supported packaging materials (per region).
router.get("/materials", (_req, res) => {
  res.json({ materials: listifyRegional((s) => s.packagingMaterials) });
});

// Item presets — real per-unit factors for common e-commerce products.
router.get("/items", (_req, res) => {
  res.json({ items: listify(getFactors().itemPresets) });
});

// Supported product categories.
router.get("/categories", (_req, res) => {
  res.json({ categories: listify(getFactors().productCategories) });
});

// Countries with electricity grid factors.
router.get("/countries", (_req, res) => {
  const { electricity } = getFactors();
  const countries = Object.values(electricity.byCountry)
    .map((c) => ({
      country: c.country,
      name: c.name,
      co2e_kg_per_kwh: c.co2e_kg_per_kwh,
      source: c.source,
    }))
    .sort((a, b) => a.country.localeCompare(b.country));
  res.json({ count: countries.length, countries });
});

// Human-readable methodology — trust is a feature.
router.get("/methodology", (_req, res) => {
  res.json({
    summary:
      "Every estimate is: activity amount x emission factor. Factors come from the ADEME Base Carbone database (EU region, products, world electricity) and the UK DEFRA GHG Conversion Factors 2026 (UK region, UK electricity). Every response cites the exact factor used.",
    regions: {
      EU: "ADEME Base Carbone — default region for shipping & packaging",
      UK: "DEFRA GHG Conversion Factors 2026 — pass region: 'UK'",
    },
    methods: {
      distance_weight_based: {
        formula: "co2e_kg = (weight_kg / 1000) * distance_km * factor_per_tonne_km",
        used_for: "shipping (regions: EU, UK)",
        confidence: "high",
      },
      mass_based: {
        formula: "co2e_kg = weight_kg * factor_per_kg * quantity",
        used_for:
          "packaging (regions: EU, UK); products only in categories with real per-kg data (food)",
        confidence: "packaging: high, products: medium",
      },
      item_based: {
        formula: "co2e_kg = factor_per_item * quantity",
        used_for: "product item presets (t-shirt, smartphone, sofa, ...) — ADEME/France scope",
        confidence: "medium (per-unit life-cycle factors for typical products)",
      },
      spend_based: {
        formula: "co2e_kg = price_eur * factor_per_eur * quantity",
        used_for: "products (fallback when only category + price is known)",
        confidence: "low (economy-wide monetary ratios)",
      },
      grid_mix: {
        formula: "co2e_kg = kwh * country_grid_factor",
        used_for:
          "electricity in 149+ countries (ADEME world mixes; UK uses the DEFRA 2026 factor)",
        confidence:
          "high for UK (2026 factor); medium elsewhere (older multi-year averages)",
      },
      factor_direct: {
        formula: "co2e_kg = amount * factor_value",
        used_for:
          "POST /v1/estimate/factor with any of the 6,500+ database factors; amount is in the factor's own unit",
        confidence: "depends on the chosen factor",
      },
    },
    sources: [
      "ADEME Base Carbone (French Environment Agency) — full database export",
      "UK Government / DEFRA GHG Conversion Factors 2026 (full set)",
      "Includes Agribalyse (food), GLEC Framework (freight), FEDEREC (materials)",
    ],
    attribution: {
      ademe:
        "Contains data from ADEME Base Carbone®, used under the Licence Ouverte / Open Licence (Etalab).",
      defra:
        "Contains public sector information from the UK Government GHG Conversion Factors, licensed under the Open Government Licence v3.0.",
    },
    notes:
      "Values are kg CO2-equivalent. EU factors are France/Europe-scoped, UK factors are UK-scoped; applying either elsewhere is an approximation. Product presets are life-cycle averages for typical products, not per-SKU assessments. ADEME world electricity mixes are multi-year averages and may lag recent grid decarbonization.",
  });
});

module.exports = router;
