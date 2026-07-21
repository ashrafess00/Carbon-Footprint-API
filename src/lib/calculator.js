/**
 * Core calculation engine.
 *
 * Every public function takes a plain payload, validates it, picks the right
 * emission factor and returns a result object with:
 *   co2e_kg     — the answer
 *   method      — distance_weight_based | mass_based | item_based | spend_based | factor_direct
 *   confidence  — high | medium | low
 *   factor      — the factor used, with unit, ADEME id and source (transparency)
 */

const { getFactors } = require("../data/factors");
const { normalizeName } = require("../data/countries");
const { getFactorById } = require("./db");
const { badRequest } = require("./errors");

/** Validate the region and return its factor set. Default: EU. */
function getRegion(region = "EU") {
  const { regions } = getFactors();
  const key = String(region).toUpperCase();
  if (!regions[key]) {
    throw badRequest(
      "unknown_region",
      `Unknown region '${region}'. Supported regions: ${Object.keys(regions).join(", ")}.`,
      { supported_regions: Object.keys(regions) }
    );
  }
  return { key, set: regions[key] };
}

const round = (x, places = 3) => {
  const p = 10 ** places;
  return Math.round(x * p) / p;
};

/** Validate that value is a finite number > 0. */
function requirePositiveNumber(value, field, where) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw badRequest(
      "invalid_field",
      `Field '${field}'${where ? ` in ${where}` : ""} must be a number greater than 0.`,
      { field, received: value === undefined ? null : value }
    );
  }
}

function requireObject(value, name) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw badRequest("invalid_body", `'${name}' must be a JSON object.`);
  }
}

function requireQuantity(quantity, where) {
  if (
    typeof quantity !== "number" ||
    !Number.isInteger(quantity) ||
    quantity <= 0
  ) {
    throw badRequest(
      "invalid_field",
      `Field 'quantity' in ${where} must be a positive integer.`,
      { field: "quantity", received: quantity }
    );
  }
}

function factorSummary(id, factor) {
  return {
    id,
    label: factor.label,
    co2e_kg_per_unit: round(factor.co2e_kg_per_unit, 6),
    activity_unit: factor.activity_unit,
    ...(factor.ademe_id ? { ademe_id: factor.ademe_id } : {}),
    ...(factor.ademe_name ? { ademe_name: factor.ademe_name } : {}),
    source: factor.source,
  };
}

/**
 * Shipping: weight_kg x distance_km x mode factor (per tonne-km).
 */
function estimateShipping(payload) {
  requireObject(payload, "shipping");
  const { weight_kg, distance_km, mode, region } = payload;

  requirePositiveNumber(weight_kg, "weight_kg", "shipping");
  requirePositiveNumber(distance_km, "distance_km", "shipping");

  const { key: regionKey, set } = getRegion(region);
  const factor = set.shippingModes[mode];
  if (!factor) {
    throw badRequest(
      "unknown_shipping_mode",
      `Unknown shipping mode '${mode}' for region ${regionKey}. See GET /v1/modes for the supported list.`,
      { region: regionKey, supported_modes: Object.keys(set.shippingModes) }
    );
  }

  const tonne_km = (weight_kg / 1000) * distance_km;
  const co2e_kg = tonne_km * factor.co2e_kg_per_unit;

  return {
    type: "shipping",
    co2e_kg: round(co2e_kg),
    method: "distance_weight_based",
    confidence: "high",
    region: regionKey,
    input: { weight_kg, distance_km, mode, tonne_km: round(tonne_km, 6) },
    factor: factorSummary(mode, factor),
  };
}

/**
 * Packaging: sum over items of weight_kg x material factor (per kg).
 */
function estimatePackaging(items, region) {
  if (!Array.isArray(items) || items.length === 0) {
    throw badRequest(
      "invalid_body",
      "'packaging' must be a non-empty array of { material, weight_kg } items."
    );
  }

  const { key: regionKey, set } = getRegion(region);
  const details = items.map((item, i) => {
    requireObject(item, `packaging[${i}]`);
    const { material, weight_kg } = item;

    const factor = set.packagingMaterials[material];
    if (!factor) {
      throw badRequest(
        "unknown_material",
        `Unknown packaging material '${material}' for region ${regionKey} at packaging[${i}]. See GET /v1/materials for the supported list.`,
        { region: regionKey, supported_materials: Object.keys(set.packagingMaterials) }
      );
    }
    requirePositiveNumber(weight_kg, "weight_kg", `packaging[${i}]`);

    return {
      type: "packaging",
      co2e_kg: round(weight_kg * factor.co2e_kg_per_unit),
      method: "mass_based",
      confidence: "high",
      region: regionKey,
      input: { material, weight_kg },
      factor: factorSummary(material, factor),
    };
  });

  return {
    co2e_kg: round(details.reduce((sum, d) => sum + d.co2e_kg, 0)),
    items: details,
  };
}

/**
 * Electricity: kwh x country grid-mix factor.
 * `country` accepts an ISO code ("US", "DE") or a country name ("germany").
 */
function estimateElectricity(payload) {
  requireObject(payload, "body");
  const { kwh, country } = payload;

  requirePositiveNumber(kwh, "kwh");
  if (typeof country !== "string" || country.trim() === "") {
    throw badRequest(
      "invalid_field",
      "Field 'country' is required (ISO code like 'US' or a name like 'germany'). See GET /v1/countries.",
      { field: "country" }
    );
  }

  const { electricity } = getFactors();
  const code = country.trim().toUpperCase();
  const entry =
    electricity.byCountry[code] ||
    electricity.byCountry[electricity.aliases[normalizeName(country)]];

  if (!entry) {
    throw badRequest(
      "unknown_country",
      `No electricity grid factor for '${country}'. See GET /v1/countries for the supported list.`,
      { country }
    );
  }

  return {
    type: "electricity",
    co2e_kg: round(kwh * entry.co2e_kg_per_kwh),
    method: "grid_mix",
    confidence: entry.country === "GB" ? "high" : "medium",
    input: { kwh, country: entry.country, country_name: entry.name },
    factor: {
      id: `electricity.${entry.country}`,
      label: `Grid electricity — ${entry.name}`,
      co2e_kg_per_unit: entry.co2e_kg_per_kwh,
      activity_unit: "kwh",
      ...(entry.ademe_id ? { ademe_id: entry.ademe_id } : {}),
      source: entry.source,
    },
    ...(entry.vintage_note ? { note: entry.vintage_note } : {}),
  };
}

/**
 * Product: three estimation paths, from most to least precise.
 *   1. item          — curated ADEME per-unit factor  (confidence: medium)
 *   2. category+weight — real per-kg factor, only where ADEME has one (food)
 *   3. category+price  — spend-based monetary ratio   (confidence: low)
 */
function estimateProduct(payload, where = "product") {
  requireObject(payload, where);
  const { item, category, weight_kg, price, currency = "EUR", quantity = 1 } = payload;
  requireQuantity(quantity, where);

  const { itemPresets, productCategories, currencyToEur } = getFactors();

  // Path 1 — item preset (real per-unit ADEME factor).
  if (item !== undefined) {
    const factor = itemPresets[item];
    if (!factor) {
      throw badRequest(
        "unknown_item",
        `Unknown item '${item}'. See GET /v1/items for the supported presets, or use 'category' + 'price'.`,
        { supported_items: Object.keys(itemPresets) }
      );
    }
    return {
      type: "product",
      co2e_kg: round(factor.co2e_kg_per_unit * quantity),
      method: "item_based",
      confidence: "medium",
      input: { item, quantity },
      factor: factorSummary(item, factor),
    };
  }

  const cat = productCategories[category];
  if (!cat) {
    throw badRequest(
      "unknown_category",
      `Unknown product category '${category}'. See GET /v1/categories for the supported list.`,
      { supported_categories: Object.keys(productCategories) }
    );
  }

  // Path 2 — mass-based, only for categories with real per-kg data.
  if (weight_kg !== undefined) {
    if (!cat.mass_based) {
      throw badRequest(
        "mass_based_unavailable",
        `Category '${category}' has no per-kg emission factor in the ADEME dataset. ` +
          `Use an 'item' preset (GET /v1/items) or provide 'price' for a spend-based estimate.`,
        {
          categories_with_mass_based: Object.keys(productCategories).filter(
            (id) => productCategories[id].mass_based
          ),
        }
      );
    }
    requirePositiveNumber(weight_kg, "weight_kg", where);
    const factor = cat.mass_based;
    return {
      type: "product",
      co2e_kg: round(weight_kg * factor.co2e_kg_per_unit * quantity),
      method: "mass_based",
      confidence: "medium",
      input: { category, weight_kg, quantity },
      factor: factorSummary(`${category}.mass_based`, factor),
    };
  }

  // Path 3 — spend-based fallback.
  if (price !== undefined) {
    requirePositiveNumber(price, "price", where);
    const rate = currencyToEur[currency];
    if (!rate) {
      throw badRequest(
        "unknown_currency",
        `Unsupported currency '${currency}'. Supported: ${Object.keys(currencyToEur).join(", ")}.`,
        { supported_currencies: Object.keys(currencyToEur) }
      );
    }
    const factor = cat.spend_based;
    const price_eur = price * rate;
    return {
      type: "product",
      co2e_kg: round(price_eur * factor.co2e_kg_per_unit * quantity),
      method: "spend_based",
      confidence: "low",
      input: { category, price, currency, price_eur: round(price_eur, 2), quantity },
      factor: factorSummary(`${category}.spend_based`, factor),
    };
  }

  throw badRequest(
    "missing_estimation_basis",
    `Each ${where} needs an 'item' preset (most precise), or 'category' + 'weight_kg' (food only), or 'category' + 'price' (spend-based fallback).`,
    { field: "item | weight_kg | price" }
  );
}

/**
 * Advanced: estimate directly against ANY of the ADEME factors in the
 * database. `amount` must be expressed in the factor's own unit.
 */
async function estimateByFactor(payload) {
  requireObject(payload, "body");
  const { factor_id, amount } = payload;

  if (!Number.isInteger(factor_id) || factor_id <= 0) {
    throw badRequest(
      "invalid_field",
      "Field 'factor_id' must be a positive integer (an ADEME factor id — find one via GET /v1/factors/search).",
      { field: "factor_id", received: factor_id === undefined ? null : factor_id }
    );
  }
  requirePositiveNumber(amount, "amount");

  const row = await getFactorById(factor_id);
  if (!row) {
    throw badRequest(
      "unknown_factor",
      `No ADEME factor with id ${factor_id}. Find factors via GET /v1/factors/search?q=...`,
      { factor_id }
    );
  }

  return {
    type: "factor",
    co2e_kg: round(amount * row.value),
    method: "factor_direct",
    confidence: "depends_on_factor",
    input: { factor_id, amount, amount_unit: row.unit_fr },
    factor: {
      id: row.ademe_id,
      label: [row.name_fr, row.attr_fr, row.frontier_fr].filter(Boolean).join(" | "),
      co2e_kg_per_unit: row.value,
      activity_unit: row.unit_fr,
      source: `ADEME Base Carbone (id ${row.ademe_id})`,
      location: row.location,
    },
  };
}

/**
 * Whole order: any combination of shipping, packaging and products.
 */
function estimateOrder(payload) {
  requireObject(payload, "body");
  const { shipping, packaging, products, region } = payload;

  if (shipping === undefined && packaging === undefined && products === undefined) {
    throw badRequest(
      "empty_order",
      "Provide at least one of 'shipping', 'packaging' or 'products'."
    );
  }

  const details = [];
  const breakdown = { shipping: 0, packaging: 0, products: 0 };

  if (shipping !== undefined) {
    // Top-level region applies unless the shipping object sets its own.
    const result = estimateShipping({ region, ...shipping });
    breakdown.shipping = result.co2e_kg;
    details.push(result);
  }

  if (packaging !== undefined) {
    const result = estimatePackaging(packaging, region);
    breakdown.packaging = result.co2e_kg;
    details.push(...result.items);
  }

  if (products !== undefined) {
    if (!Array.isArray(products) || products.length === 0) {
      throw badRequest(
        "invalid_body",
        "'products' must be a non-empty array of product objects."
      );
    }
    const results = products.map((p, i) => estimateProduct(p, `products[${i}]`));
    breakdown.products = round(results.reduce((sum, r) => sum + r.co2e_kg, 0));
    details.push(...results);
  }

  return {
    total_co2e_kg: round(
      breakdown.shipping + breakdown.packaging + breakdown.products
    ),
    unit: "kg CO2e",
    breakdown,
    details,
  };
}

module.exports = {
  estimateShipping,
  estimatePackaging,
  estimateProduct,
  estimateElectricity,
  estimateByFactor,
  estimateOrder,
  round,
};
