/**
 * Curated mapping for the UK region: stable API ids -> exact DEFRA rows
 * (GHG Conversion Factors 2026, `defra_factors` table).
 *
 * Each entry has a `match` object that must resolve to EXACTLY ONE row in
 * the database at startup — resolution fails fast otherwise, so a changed
 * spreadsheet layout can never silently serve wrong numbers.
 *
 * Units:
 *   Freighting goods  -> kgCO2e per tonne.km (used as-is)
 *   Material use      -> kgCO2e per tonne    (scale x 0.001 -> per kg)
 *   UK electricity    -> kgCO2e per kWh      (used as-is)
 */

/** Shipping modes — same ids as the EU set, plus UK-only electric variants. */
const shippingModes = {
  van: {
    label: "Delivery van (average, diesel, UK)",
    match: {
      sheet: "Freighting goods",
      activity: "Vans",
      type: "Average (up to 3.5 tonnes)",
      unit: "tonne.km",
      variant: "Diesel",
    },
  },
  van_electric: {
    label: "Delivery van (average, battery electric, UK)",
    match: {
      sheet: "Freighting goods",
      activity: "Vans",
      type: "Average (up to 3.5 tonnes)",
      unit: "tonne.km",
      variant: "Battery Electric Vehicle",
    },
  },
  truck_rigid: {
    label: "Rigid truck (average, diesel, average laden, UK)",
    match: {
      sheet: "Freighting goods",
      activity: "HGV (non-refrigerated, all diesel)",
      type: "Average non-refrigerated rigids",
      unit: "tonne.km",
      variant: "Average laden",
    },
  },
  truck_articulated: {
    label: "Articulated truck (average, diesel, average laden, UK)",
    match: {
      sheet: "Freighting goods",
      activity: "HGV (non-refrigerated, all diesel)",
      type: "Average non-refrigerated artics",
      unit: "tonne.km",
      variant: "Average laden",
    },
  },
  rail: {
    label: "Rail freight (UK)",
    match: {
      sheet: "Freighting goods",
      activity: "Rail",
      type: "Freight train",
      unit: "tonne.km",
      variant: "",
    },
  },
  sea: {
    label: "Sea freight (container ship, average, UK factors)",
    match: {
      sheet: "Freighting goods",
      activity: "Cargo ship",
      type: "Container ship",
      size: "Average",
      unit: "tonne.km",
      variant: "",
    },
  },
  air_short: {
    label: "Air freight (short-haul, incl. radiative forcing, UK)",
    match: {
      sheet: "Freighting goods",
      activity: "Freight flights",
      type: "Short-haul, to/from UK",
      unit: "tonne.km",
      variant: "With RF",
    },
  },
  air_long: {
    label: "Air freight (long-haul, incl. radiative forcing, UK)",
    match: {
      sheet: "Freighting goods",
      activity: "Freight flights",
      type: "Long-haul, to/from UK",
      unit: "tonne.km",
      variant: "With RF",
    },
  },
};

/** Packaging materials — DEFRA 'Material use', per tonne -> scaled to kg. */
const material = (type, variant) => ({
  sheet: "Material use",
  type,
  unit: "tonnes",
  variant,
});
const PRIMARY = "Primary material production";
const RECYCLED = "Closed-loop source";

const packagingMaterials = {
  cardboard: {
    label: "Cardboard / board (virgin, UK)",
    scale: 0.001,
    match: material("Paper and board: board", PRIMARY),
  },
  cardboard_recycled: {
    label: "Cardboard / board (recycled, UK)",
    scale: 0.001,
    match: material("Paper and board: board", RECYCLED),
  },
  paper: {
    label: "Paper (virgin, UK)",
    scale: 0.001,
    match: material("Paper and board: paper", PRIMARY),
  },
  paper_recycled: {
    label: "Paper (recycled, UK)",
    scale: 0.001,
    match: material("Paper and board: paper", RECYCLED),
  },
  plastic: {
    label: "Plastic (average, virgin, UK)",
    scale: 0.001,
    match: material("Plastics: average plastics", PRIMARY),
  },
  plastic_recycled: {
    label: "Plastic (average, recycled, UK)",
    scale: 0.001,
    match: material("Plastics: average plastics", RECYCLED),
  },
  plastic_pet: {
    label: "Plastic — PET (virgin, UK)",
    scale: 0.001,
    match: material("Plastics: PET (incl. forming)", PRIMARY),
  },
  plastic_hdpe: {
    label: "Plastic — HDPE (virgin, UK)",
    scale: 0.001,
    match: material("Plastics: HDPE (incl. forming)", PRIMARY),
  },
  plastic_ldpe: {
    label: "Plastic — LDPE/LLDPE (virgin, UK)",
    scale: 0.001,
    match: material("Plastics: LDPE and LLDPE (incl. forming)", PRIMARY),
  },
  glass: {
    label: "Glass (virgin, UK)",
    scale: 0.001,
    match: material("Glass", PRIMARY),
  },
  glass_recycled: {
    label: "Glass (recycled, UK)",
    scale: 0.001,
    match: material("Glass", RECYCLED),
  },
  aluminium: {
    label: "Aluminium cans/foil (virgin, UK)",
    scale: 0.001,
    match: material("Metal: aluminium cans and foil (excl. forming)", PRIMARY),
  },
  aluminium_recycled: {
    label: "Aluminium cans/foil (recycled, UK)",
    scale: 0.001,
    match: material("Metal: aluminium cans and foil (excl. forming)", RECYCLED),
  },
  steel: {
    label: "Steel cans (virgin, UK)",
    scale: 0.001,
    match: material("Metal: steel cans", PRIMARY),
  },
  steel_recycled: {
    label: "Steel cans (recycled, UK)",
    scale: 0.001,
    match: material("Metal: steel cans", RECYCLED),
  },
};

/** UK grid electricity — kgCO2e per kWh (2026 factor). */
const electricity = {
  label: "UK grid electricity (2026)",
  match: {
    sheet: "UK electricity",
    activity: "Electricity generated",
    unit: "kWh",
  },
};

module.exports = { shippingModes, packagingMaterials, electricity };
