const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const app = require("../src/app");
const { waitForDb, close } = require("../src/lib/db");
const { initFactors } = require("../src/data/factors");

let server;
let baseUrl;

before(async () => {
  await waitForDb();
  await initFactors();
  server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  await close();
});

const post = async (path, body) => {
  const res = await fetch(baseUrl + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
};

const get = async (path) => {
  const res = await fetch(baseUrl + path);
  return { status: res.status, body: await res.json() };
};

test("health check", async () => {
  const { status, body } = await get("/health");
  assert.equal(status, 200);
  assert.equal(body.status, "ok");
});

// --- Shipping ---------------------------------------------------------------

test("shipping estimate: 2.5 kg over 320 km by van (real ADEME factor)", async () => {
  const { status, body } = await post("/v1/estimate/shipping", {
    weight_kg: 2.5,
    distance_km: 320,
    mode: "van",
  });
  assert.equal(status, 200);
  // (2.5/1000) * 320 = 0.8 tkm; 0.8 * 0.842 (ADEME 43735) = 0.6736 -> 0.674
  assert.equal(body.co2e_kg, 0.674);
  assert.equal(body.method, "distance_weight_based");
  assert.equal(body.confidence, "high");
  assert.equal(body.factor.ademe_id, 43735);
  assert.ok(body.factor.source.includes("ADEME"));
});

test("shipping estimate: unknown mode returns 400 with supported list", async () => {
  const { status, body } = await post("/v1/estimate/shipping", {
    weight_kg: 1,
    distance_km: 10,
    mode: "drone",
  });
  assert.equal(status, 400);
  assert.equal(body.error.code, "unknown_shipping_mode");
  assert.ok(body.error.details.supported_modes.includes("van"));
});

test("shipping estimate: UK region uses DEFRA factor", async () => {
  const { status, body } = await post("/v1/estimate/shipping", {
    weight_kg: 2.5,
    distance_km: 320,
    mode: "van",
    region: "UK",
  });
  assert.equal(status, 200);
  // 0.8 tkm * 0.63511 (DEFRA vans avg diesel) = 0.508088 -> 0.508
  assert.equal(body.co2e_kg, 0.508);
  assert.equal(body.region, "UK");
  assert.ok(body.factor.source.includes("DEFRA"));
});

test("shipping estimate: UK-only electric van mode", async () => {
  const { status, body } = await post("/v1/estimate/shipping", {
    weight_kg: 10,
    distance_km: 100,
    mode: "van_electric",
    region: "UK",
  });
  assert.equal(status, 200);
  // 1 tkm * 0.14699 = 0.147
  assert.equal(body.co2e_kg, 0.147);
});

test("shipping estimate: van_electric not available in EU -> 400", async () => {
  const { status, body } = await post("/v1/estimate/shipping", {
    weight_kg: 10,
    distance_km: 100,
    mode: "van_electric",
  });
  assert.equal(status, 400);
  assert.equal(body.error.code, "unknown_shipping_mode");
});

test("shipping estimate: unknown region -> 400", async () => {
  const { status, body } = await post("/v1/estimate/shipping", {
    weight_kg: 1,
    distance_km: 10,
    mode: "van",
    region: "MARS",
  });
  assert.equal(status, 400);
  assert.equal(body.error.code, "unknown_region");
});

// --- Packaging --------------------------------------------------------------

test("packaging estimate: cardboard + plastic (real ADEME factors)", async () => {
  const { status, body } = await post("/v1/estimate/packaging", {
    items: [
      { material: "cardboard", weight_kg: 0.3 },
      { material: "plastic", weight_kg: 0.05 },
    ],
  });
  assert.equal(status, 200);
  // cardboard: 0.3 * 0.390 (ADEME 26737) = 0.117
  // plastic:   0.05 * 2.383 (ADEME 20836) = 0.119
  assert.equal(body.co2e_kg, 0.236);
  assert.equal(body.items.length, 2);
  assert.equal(body.items[0].factor.ademe_id, 26737);
});

test("packaging estimate: raw array body also accepted", async () => {
  const { status, body } = await post("/v1/estimate/packaging", [
    { material: "paper_pulp", weight_kg: 0.1 },
  ]);
  assert.equal(status, 200);
  assert.equal(body.co2e_kg, 0.03); // 0.1 * 0.297 (ADEME 26739)
});

test("packaging estimate: UK region uses DEFRA material factors", async () => {
  const { status, body } = await post("/v1/estimate/packaging", {
    region: "UK",
    items: [{ material: "cardboard", weight_kg: 0.3 }],
  });
  assert.equal(status, 200);
  // 0.3 * 1.19823866 (DEFRA board primary /1000) = 0.359
  assert.equal(body.co2e_kg, 0.359);
  assert.ok(body.items[0].factor.source.includes("DEFRA"));
});

// --- Electricity ------------------------------------------------------------

test("electricity estimate: US grid mix", async () => {
  const { status, body } = await post("/v1/estimate/electricity", {
    kwh: 100,
    country: "US",
  });
  assert.equal(status, 200);
  assert.equal(body.co2e_kg, 52.2); // 100 * 0.522
  assert.equal(body.method, "grid_mix");
  assert.equal(body.confidence, "medium");
  assert.ok(body.note); // vintage note present
});

test("electricity estimate: UK uses newer DEFRA 2026 factor", async () => {
  const { status, body } = await post("/v1/estimate/electricity", {
    kwh: 100,
    country: "GB",
  });
  assert.equal(status, 200);
  assert.equal(body.co2e_kg, 13.096); // 100 * 0.13096
  assert.equal(body.confidence, "high");
  assert.ok(body.factor.source.includes("DEFRA"));
});

test("electricity estimate: country by name works", async () => {
  const { status, body } = await post("/v1/estimate/electricity", {
    kwh: 10,
    country: "germany",
  });
  assert.equal(status, 200);
  assert.equal(body.input.country, "DE");
  assert.equal(body.co2e_kg, 4.61); // 10 * 0.461
});

test("electricity estimate: unknown country -> 400", async () => {
  const { status, body } = await post("/v1/estimate/electricity", {
    kwh: 10,
    country: "atlantis",
  });
  assert.equal(status, 400);
  assert.equal(body.error.code, "unknown_country");
});

// --- Products ---------------------------------------------------------------

test("product estimate: item preset (real per-unit factor)", async () => {
  const { status, body } = await post("/v1/estimate/product", {
    item: "tshirt_cotton",
  });
  assert.equal(status, 200);
  assert.equal(body.co2e_kg, 5.2); // ADEME 27044
  assert.equal(body.method, "item_based");
  assert.equal(body.confidence, "medium");
  assert.equal(body.factor.ademe_id, 27044);
});

test("product estimate: item preset quantity multiplies", async () => {
  const { body } = await post("/v1/estimate/product", {
    item: "jeans",
    quantity: 2,
  });
  assert.equal(body.co2e_kg, 46.4); // 2 * 23.2 (ADEME 27043)
});

test("product estimate: unknown item -> 400 with preset list", async () => {
  const { status, body } = await post("/v1/estimate/product", {
    item: "spaceship",
  });
  assert.equal(status, 400);
  assert.equal(body.error.code, "unknown_item");
  assert.ok(body.error.details.supported_items.includes("jeans"));
});

test("product estimate: spend-based fallback when only price given", async () => {
  const { status, body } = await post("/v1/estimate/product", {
    category: "apparel",
    price: 30,
    currency: "USD",
  });
  assert.equal(status, 200);
  // 30 USD * 0.9 = 27 EUR; 27 * 0.271 (ADEME 43405 /1000) = 7.317
  assert.equal(body.co2e_kg, 7.317);
  assert.equal(body.method, "spend_based");
  assert.equal(body.confidence, "low");
});

test("product estimate: mass-based works for food (derived from Agribalyse)", async () => {
  const { status, body } = await post("/v1/estimate/product", {
    category: "food_ambient",
    weight_kg: 2,
  });
  assert.equal(status, 200);
  assert.equal(body.method, "mass_based");
  assert.ok(body.co2e_kg > 0);
  assert.ok(body.factor.source.includes("Agribalyse"));
});

test("product estimate: mass-based unavailable for apparel -> helpful 400", async () => {
  const { status, body } = await post("/v1/estimate/product", {
    category: "apparel",
    weight_kg: 0.2,
  });
  assert.equal(status, 400);
  assert.equal(body.error.code, "mass_based_unavailable");
});

test("product estimate: no item, weight or price -> 400", async () => {
  const { status, body } = await post("/v1/estimate/product", {
    category: "apparel",
  });
  assert.equal(status, 400);
  assert.equal(body.error.code, "missing_estimation_basis");
});

// --- Direct factor estimation ------------------------------------------------

test("factor estimate: any ADEME factor by id", async () => {
  const { status, body } = await post("/v1/estimate/factor", {
    factor_id: 26737, // Carton neuf, kgCO2e/tonne
    amount: 2,
  });
  assert.equal(status, 200);
  assert.equal(body.co2e_kg, 780); // 2 tonnes * 390
  assert.equal(body.method, "factor_direct");
  assert.equal(body.input.amount_unit, "kgCO2e/tonne");
});

test("factor estimate: unknown id -> 400", async () => {
  const { status, body } = await post("/v1/estimate/factor", {
    factor_id: 99999999,
    amount: 1,
  });
  assert.equal(status, 400);
  assert.equal(body.error.code, "unknown_factor");
});

// --- Orders -----------------------------------------------------------------

test("order estimate: full order returns total + breakdown + details", async () => {
  const { status, body } = await post("/v1/estimate/order", {
    shipping: { weight_kg: 2.5, distance_km: 320, mode: "van" },
    packaging: [
      { material: "cardboard", weight_kg: 0.3 },
      { material: "plastic", weight_kg: 0.05 },
    ],
    products: [{ item: "tshirt_cotton" }],
  });
  assert.equal(status, 200);
  assert.equal(body.breakdown.shipping, 0.674);
  assert.equal(body.breakdown.packaging, 0.236);
  assert.equal(body.breakdown.products, 5.2);
  assert.equal(body.total_co2e_kg, 6.11);
  assert.equal(body.details.length, 4);
  assert.ok(body.methodology);
});

test("order estimate: region UK applies to shipping and packaging", async () => {
  const { status, body } = await post("/v1/estimate/order", {
    region: "UK",
    shipping: { weight_kg: 2.5, distance_km: 320, mode: "van" },
    packaging: [{ material: "cardboard", weight_kg: 0.3 }],
  });
  assert.equal(status, 200);
  assert.equal(body.breakdown.shipping, 0.508); // DEFRA van
  assert.equal(body.breakdown.packaging, 0.359); // DEFRA board
  assert.equal(body.details[0].region, "UK");
});

test("order estimate: partial order (shipping only) works", async () => {
  const { status, body } = await post("/v1/estimate/order", {
    shipping: { weight_kg: 1, distance_km: 100, mode: "truck_rigid" },
  });
  assert.equal(status, 200);
  assert.equal(body.breakdown.packaging, 0);
  assert.equal(body.breakdown.products, 0);
  assert.equal(body.total_co2e_kg, body.breakdown.shipping);
});

test("order estimate: empty body -> 400", async () => {
  const { status, body } = await post("/v1/estimate/order", {});
  assert.equal(status, 400);
  assert.equal(body.error.code, "empty_order");
});

test("negative weight -> 400", async () => {
  const { status, body } = await post("/v1/estimate/shipping", {
    weight_kg: -5,
    distance_km: 100,
    mode: "van",
  });
  assert.equal(status, 400);
  assert.equal(body.error.code, "invalid_field");
});

test("malformed JSON -> 400 invalid_json", async () => {
  const res = await fetch(baseUrl + "/v1/estimate/order", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{not json",
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error.code, "invalid_json");
});

// --- Reference & search -------------------------------------------------------

test("reference endpoints list curated factors", async () => {
  const factors = await get("/v1/factors");
  assert.equal(factors.status, 200);
  assert.ok(factors.body.shipping_modes.length >= 7);
  assert.ok(factors.body.packaging_materials.length >= 12);
  assert.ok(factors.body.item_presets.length >= 30);
  assert.ok(factors.body.product_categories.length >= 15);
  assert.equal(factors.body.database.factor_count, "6518");

  const modes = await get("/v1/modes");
  assert.ok(modes.body.modes.find((m) => m.id === "van"));

  const items = await get("/v1/items");
  assert.ok(items.body.items.find((i) => i.id === "smartphone"));

  const categories = await get("/v1/categories");
  assert.ok(categories.body.categories.find((c) => c.id === "apparel"));

  const methodology = await get("/v1/methodology");
  assert.ok(methodology.body.methods.item_based);
});

test("regions endpoint lists EU and UK", async () => {
  const { status, body } = await get("/v1/regions");
  assert.equal(status, 200);
  assert.equal(body.default, "EU");
  const ids = body.regions.map((r) => r.id);
  assert.ok(ids.includes("EU") && ids.includes("UK"));
  const uk = body.regions.find((r) => r.id === "UK");
  assert.ok(uk.shipping_modes.includes("van_electric"));
});

test("countries endpoint lists electricity coverage", async () => {
  const { status, body } = await get("/v1/countries");
  assert.equal(status, 200);
  assert.ok(body.count >= 140);
  const us = body.countries.find((c) => c.country === "US");
  assert.equal(us.co2e_kg_per_kwh, 0.522);
  const gb = body.countries.find((c) => c.country === "GB");
  assert.ok(gb.source.includes("DEFRA"));
});

test("modes endpoint returns per-region factors", async () => {
  const { body } = await get("/v1/modes");
  const van = body.modes.find((m) => m.id === "van");
  assert.ok(van.regions.EU && van.regions.UK);
  assert.notEqual(
    van.regions.EU.co2e_kg_per_unit,
    van.regions.UK.co2e_kg_per_unit
  );
});

test("factor search finds jeans", async () => {
  const { status, body } = await get("/v1/factors/search?q=jean");
  assert.equal(status, 200);
  assert.ok(body.results.some((r) => r.ademe_id === 27043));
});

test("factor search: query too short -> 400", async () => {
  const { status, body } = await get("/v1/factors/search?q=a");
  assert.equal(status, 400);
  assert.equal(body.error.code, "invalid_query");
});

test("factor detail by id", async () => {
  const { status, body } = await get("/v1/factors/27043");
  assert.equal(status, 200);
  assert.equal(body.name_fr, "Jean");
  assert.equal(body.value, 23.2);
});

test("factor detail: unknown id -> 404", async () => {
  const { status, body } = await get("/v1/factors/99999999");
  assert.equal(status, 404);
  assert.equal(body.error.code, "unknown_factor");
});

test("unknown route -> 404", async () => {
  const { status, body } = await get("/v1/nope");
  assert.equal(status, 404);
  assert.equal(body.error.code, "not_found");
});
