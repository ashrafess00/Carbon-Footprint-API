/**
 * Curated mapping: stable API ids -> real ADEME Base Carbone factors.
 *
 * Each entry references an exact ADEME factor by `ademe_id` (verified in the
 * imported database) plus an optional `scale` to convert the ADEME unit into
 * the unit our API works in:
 *   kgCO2e/tonne  -> x 0.001 = kgCO2e/kg
 *   kgCO2e/keuro  -> x 0.001 = kgCO2e/eur
 *   kgCO2e/t.km   -> used as-is (we compute tonne-km)
 *   kgCO2e/unité  -> used as-is (per item)
 *
 * Values themselves are NEVER written here — they are resolved from the
 * database at startup, so re-importing a newer ADEME export refreshes
 * everything automatically.
 */

/** Shipping modes — kgCO2e per tonne-km. Diesel variants chosen as defaults
 * (the dominant fuel in e-commerce logistics). */
const shippingModes = {
  van: {
    ademe_id: 43735, // VUL < 3,5 t, diesel (7% biodiesel)
    label: "Delivery van (< 3.5 t, diesel)",
  },
  truck_rigid: {
    ademe_id: 43716, // Rigide 12–20 t, diesel
    label: "Rigid truck (12–20 t, diesel)",
  },
  truck_articulated: {
    ademe_id: 43643, // Articulé 34–40 t, diesel
    label: "Articulated truck (34–40 t, diesel)",
  },
  rail: {
    ademe_id: 43728, // Train, motorisation moyenne, chargement moyen
    label: "Rail freight (average traction, average load)",
  },
  sea: {
    ademe_id: 28241, // Cargo 10 000–20 000 t, HFO-MGO (GLEC)
    label: "Sea freight (cargo ship 10–20 kt)",
  },
  air_short: {
    ademe_id: 43656, // Avion cargo 26–100 t, 500–1000 km, with contrails
    label: "Air freight (500–1000 km, incl. contrails)",
  },
  air_long: {
    ademe_id: 43660, // Avion cargo 26–100 t, 1000–2000 km, with contrails
    label: "Air freight (1000–2000 km, incl. contrails)",
  },
};

/** Packaging materials — ADEME gives kgCO2e/tonne, we scale to per kg. */
const packagingMaterials = {
  cardboard: { ademe_id: 26737, scale: 0.001, label: "Cardboard (virgin)" },
  cardboard_recycled: { ademe_id: 26738, scale: 0.001, label: "Cardboard (recycled)" },
  paper_pulp: { ademe_id: 26739, scale: 0.001, label: "Paper pulp (average, virgin)" },
  plastic: { ademe_id: 20836, scale: 0.001, label: "Plastic (average, virgin)" },
  plastic_recycled: { ademe_id: 20843, scale: 0.001, label: "Plastic (average, recycled)" },
  plastic_pet: { ademe_id: 20832, scale: 0.001, label: "Plastic — PET (virgin)" },
  plastic_hdpe: { ademe_id: 20830, scale: 0.001, label: "Plastic — HDPE (virgin)" },
  plastic_ldpe: { ademe_id: 20831, scale: 0.001, label: "Plastic — LDPE (virgin)" },
  glass: { ademe_id: 26741, scale: 0.001, label: "Glass (virgin)" },
  glass_recycled: { ademe_id: 26742, scale: 0.001, label: "Glass (recycled)" },
  aluminium: { ademe_id: 26731, scale: 0.001, label: "Aluminium (virgin)" },
  aluminium_recycled: { ademe_id: 26732, scale: 0.001, label: "Aluminium (recycled)" },
  steel: { ademe_id: 26729, scale: 0.001, label: "Steel / tinplate (virgin)" },
  steel_recycled: { ademe_id: 26730, scale: 0.001, label: "Steel / tinplate (recycled)" },
};

/**
 * Item presets — real ADEME per-unit factors (kgCO2e/unité) for common
 * e-commerce products. The store sends just an item id + quantity; no weight
 * or price needed. This is the "bridge" between real orders and factor data.
 */
const itemPresets = {
  // Apparel
  tshirt_cotton: { ademe_id: 27044, category: "apparel", label: "T-shirt (cotton)" },
  tshirt_polyester: { ademe_id: 27045, category: "apparel", label: "T-shirt (polyester)" },
  shirt_cotton: { ademe_id: 27041, category: "apparel", label: "Shirt (cotton)" },
  shirt_viscose: { ademe_id: 27042, category: "apparel", label: "Shirt (viscose)" },
  polo: { ademe_id: 27046, category: "apparel", label: "Polo shirt" },
  jeans: { ademe_id: 27043, category: "apparel", label: "Jeans (cotton)" },
  sweater_wool: { ademe_id: 27050, category: "apparel", label: "Sweater (wool)" },
  sweater_acrylic: { ademe_id: 27047, category: "apparel", label: "Sweater (acrylic)" },
  sweater_recycled_cotton: { ademe_id: 27051, category: "apparel", label: "Sweater (recycled cotton)" },
  fleece_recycled: { ademe_id: 27048, category: "apparel", label: "Fleece (recycled polyester)" },
  coat: { ademe_id: 27052, category: "apparel", label: "Coat (average composition)" },
  // Footwear
  shoes_sport: { ademe_id: 27060, category: "footwear", label: "Sport shoes" },
  shoes_leather: { ademe_id: 27058, category: "footwear", label: "Leather shoes" },
  shoes_fabric: { ademe_id: 27059, category: "footwear", label: "Fabric shoes" },
  // Electronics
  smartphone: { ademe_id: 27010, category: "electronics", label: "Smartphone (classic)" },
  smartphone_large: { ademe_id: 27013, category: "electronics", label: "Smartphone (> 5.5\")" },
  laptop: { ademe_id: 27002, category: "electronics", label: "Laptop" },
  desktop_pc: { ademe_id: 27003, category: "electronics", label: "Desktop PC (office)" },
  tablet: { ademe_id: 27007, category: "electronics", label: "Tablet (9–11\")" },
  monitor: { ademe_id: 27005, category: "electronics", label: "Monitor (21.5\")" },
  tv_medium: { ademe_id: 26999, category: "electronics", label: "TV (30–40\")" },
  tv_large: { ademe_id: 27000, category: "electronics", label: "TV (40–49\")" },
  game_console: { ademe_id: 27023, category: "electronics", label: "Game console (home)" },
  game_console_portable: { ademe_id: 27024, category: "electronics", label: "Game console (portable)" },
  camera_compact: { ademe_id: 27030, category: "electronics", label: "Camera (compact)" },
  soundbar: { ademe_id: 27034, category: "electronics", label: "Soundbar" },
  // Appliances
  fridge: { ademe_id: 26976, category: "appliances", label: "Fridge (combined)" },
  freezer_chest: { ademe_id: 26978, category: "appliances", label: "Freezer (chest)" },
  washing_machine: { ademe_id: 26983, category: "appliances", label: "Washing machine (7 kg)" },
  dishwasher: { ademe_id: 26984, category: "appliances", label: "Dishwasher (standard)" },
  microwave: { ademe_id: 26989, category: "appliances", label: "Microwave" },
  oven: { ademe_id: 26986, category: "appliances", label: "Oven (built-in electric)" },
  kettle: { ademe_id: 28306, category: "appliances", label: "Kettle" },
  vacuum_cleaner: { ademe_id: 26990, category: "appliances", label: "Vacuum cleaner (with bag)" },
  // Furniture
  sofa_fabric: { ademe_id: 26964, category: "furniture", label: "Sofa (fabric)" },
  sofa_leather: { ademe_id: 26965, category: "furniture", label: "Sofa (leather)" },
  chair_wood: { ademe_id: 26958, category: "furniture", label: "Chair (wood)" },
  chair_plastic: { ademe_id: 26959, category: "furniture", label: "Chair (plastic)" },
  wardrobe: { ademe_id: 26963, category: "furniture", label: "Wardrobe" },
  bed_frame: { ademe_id: 26970, category: "furniture", label: "Bed frame" },
  mattress_foam: { ademe_id: 26969, category: "furniture", label: "Mattress (foam)" },
  mattress_spring: { ademe_id: 26971, category: "furniture", label: "Mattress (spring)" },
  // Media & sports
  book: { ademe_id: 20587, category: "books_media", label: "Book (300 g)" },
  ball_football: { ademe_id: 27038, category: "sports_equipment", label: "Football" },
  ball_basketball: { ademe_id: 27039, category: "sports_equipment", label: "Basketball" },
};

/**
 * Product categories — spend-based factors from ADEME "Ratios monétaires"
 * (kgCO2e/keuro 2023, scaled to per EUR). Used as fallback when the caller
 * only knows category + price.
 */
const productCategories = {
  apparel: { spend_ademe_id: 43405, label: "Clothing & apparel" },
  footwear: { spend_ademe_id: 43405, label: "Shoes & footwear" },
  home_textiles: { spend_ademe_id: 43405, label: "Home textiles" },
  electronics: { spend_ademe_id: 43420, label: "Consumer electronics" },
  appliances: { spend_ademe_id: 43355, label: "Home appliances" },
  furniture: { spend_ademe_id: 43360, label: "Furniture" },
  books_media: { spend_ademe_id: 43370, label: "Books, print & media" },
  food_ambient: { spend_ademe_id: 43410, label: "Food & grocery" },
  cosmetics: { spend_ademe_id: 43380, label: "Cosmetics & personal care" },
  toys: { spend_ademe_id: 43365, label: "Toys & games" },
  sports_equipment: { spend_ademe_id: 43365, label: "Sports & outdoor equipment" },
  jewelry_accessories: { spend_ademe_id: 43365, label: "Jewelry & accessories" },
  garden_diy: { spend_ademe_id: 43425, label: "Garden & DIY" },
  pet_supplies: { spend_ademe_id: 43410, label: "Pet supplies" },
  general_merchandise: { spend_ademe_id: 43365, label: "General merchandise" },
};

/** Static currency -> EUR rates, used only for low-confidence spend-based
 * estimates. Refresh when refreshing factor data. */
const currencyToEur = {
  EUR: 1.0,
  USD: 0.9,
  GBP: 1.15,
};

module.exports = {
  shippingModes,
  packagingMaterials,
  itemPresets,
  productCategories,
  currencyToEur,
};
