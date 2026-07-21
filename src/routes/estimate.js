const { Router } = require("express");
const {
  estimateShipping,
  estimatePackaging,
  estimateProduct,
  estimateElectricity,
  estimateByFactor,
  estimateOrder,
} = require("../lib/calculator");

const router = Router();

const METHODOLOGY_URL = "/v1/methodology";

/** Wrap a result with common response metadata. */
const respond = (res, result) =>
  res.json({ ...result, methodology: METHODOLOGY_URL });

// Whole-order estimate — the headline endpoint.
router.post("/order", (req, res) => {
  respond(res, estimateOrder(req.body));
});

// Shipping only.
router.post("/shipping", (req, res) => {
  respond(res, estimateShipping(req.body));
});

// Packaging only. Accepts { items: [...], region? } or a raw array.
router.post("/packaging", (req, res) => {
  const items = Array.isArray(req.body) ? req.body : req.body?.items;
  const region = Array.isArray(req.body) ? undefined : req.body?.region;
  respond(res, estimatePackaging(items, region));
});

// Electricity: kWh x per-country grid mix (149 countries + UK 2026 factor).
router.post("/electricity", (req, res) => {
  respond(res, estimateElectricity(req.body));
});

// Single product.
router.post("/product", (req, res) => {
  respond(res, estimateProduct(req.body));
});

// Advanced: estimate against any ADEME factor in the database.
// `amount` is expressed in the factor's own unit.
router.post("/factor", async (req, res) => {
  respond(res, await estimateByFactor(req.body));
});

module.exports = router;
