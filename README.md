# Carbon Footprint API (E-commerce)

Estimate the CO₂-equivalent emissions of e-commerce orders — **shipping**, **packaging**, **products**, and **electricity** — powered by two official datasets:

- **ADEME Base Carbone** (French Environment Agency): 6,518 emission factors — EU region, product presets, world electricity mixes for **149 countries**
- **UK DEFRA GHG Conversion Factors 2026**: 361 factors — UK region (freight, materials, 2026 grid electricity)

Every response cites the exact factor id, source, method, and a confidence level: transparency by design. Shipping & packaging support a `region` switch (`EU` default, `UK`).

## Quick start (Docker Compose — recommended)

```bash
docker compose up --build        # starts Postgres + API, imports data on first boot
# API on http://localhost:3000   |   Postgres on host port 5433
```

On first boot the API container imports `data_docs/base-carboner.csv` into Postgres (idempotent — skipped on later boots), resolves the curated factors, then serves. Data persists in the `pgdata` volume.

```bash
docker compose exec api node --test    # run the test suite inside the stack
docker compose down                    # stop  (add -v to also wipe the DB volume)
```

## Local dev (without Docker)

Requires a reachable Postgres (Node.js ≥ 18). Point the app at it via env vars — see `.env.example`:

```bash
npm install
PGHOST=localhost PGPORT=5433 npm run import   # load the CSV into Postgres
PGHOST=localhost PGPORT=5433 npm start         # serve
PGHOST=localhost PGPORT=5433 npm test          # test
```

(Port 5433 in these examples targets the Compose Postgres; use 5432 for a native local install.)

## Data pipeline

```
data_docs/base-carboner.csv                       (ADEME export, 18k rows)
data_docs/ghg-conversion-factors-2026-full-set.xlsx  (DEFRA 2026 workbook)
        │  npm run import   (ademe -> factors: 6,518 rows; defra -> defra_factors: 361 rows)
        ▼
Postgres  factors + defra_factors + meta          (persisted in the pgdata volume)
        │  resolved & cached in memory at startup (src/data/factors.js)
        ▼
src/data/curated.js        (EU:  stable API ids -> exact ADEME factor ids)
src/data/curated-defra.js  (UK:  stable API ids -> exact DEFRA rows)
src/data/countries.js      (ISO codes -> ADEME world electricity mixes)
```

No factor value is ever hardcoded. Curated DEFRA matches must resolve to **exactly one** row or startup fails — a changed spreadsheet layout can never silently serve wrong numbers. To refresh data: replace a file in `data_docs/` and run `npm run import:ademe -- --force` or `npm run import:defra -- --force`.

## Endpoints

### `POST /v1/estimate/order` — whole-order estimate (headline endpoint)

Any combination of `shipping`, `packaging`, `products` (at least one required). Optional top-level `region` (`"EU"` default | `"UK"`) selects the factor set for shipping & packaging.

```jsonc
// Request
{
  "region": "UK",                                            // optional, default "EU"
  "shipping":  { "weight_kg": 3, "distance_km": 250, "mode": "van" },
  "packaging": [{ "material": "cardboard", "weight_kg": 0.4 }],
  "products": [
    { "item": "jeans" },                                     // item preset (most precise)
    { "item": "tshirt_cotton", "quantity": 2 },
    { "category": "cosmetics", "price": 25, "currency": "EUR" } // spend-based fallback
  ]
}
```

```jsonc
// Response
{
  "total_co2e_kg": 49.463,
  "unit": "kg CO2e",
  "breakdown": { "shipping": 0.632, "packaging": 0.156, "products": 48.675 },
  "details": [ /* one entry per line item: factor, ademe_id, source, method, confidence */ ],
  "methodology": "/v1/methodology"
}
```

### `POST /v1/estimate/shipping`

| Field | Type | Required | Notes |
|---|---|---|---|
| `weight_kg` | number > 0 | ✅ | Parcel weight |
| `distance_km` | number > 0 | ✅ | Transport distance |
| `mode` | string | ✅ | `van`, `truck_rigid`, `truck_articulated`, `rail`, `sea`, `air_short`, `air_long` (+ `van_electric` in UK) |
| `region` | `EU` \| `UK` | – | Default `EU` (ADEME); `UK` uses DEFRA 2026 factors |

Formula: `(weight_kg / 1000) × distance_km × factor_per_tonne_km`

### `POST /v1/estimate/packaging`

Body: `{ "items": [ { "material", "weight_kg" }, ... ], "region"? }` (raw array also accepted). 14–16 materials per region incl. virgin/recycled variants of cardboard, paper, plastic (avg/PET/HDPE/LDPE), glass, aluminium, steel — see `GET /v1/materials`.

### `POST /v1/estimate/electricity`

| Field | Type | Required | Notes |
|---|---|---|---|
| `kwh` | number > 0 | ✅ | Electricity consumed |
| `country` | string | ✅ | ISO code (`US`, `DE`, `GB`…) or name (`"germany"`) — 149 countries, see `GET /v1/countries` |

Grid-mix factors from ADEME world mixes; the UK uses the newer DEFRA 2026 factor (0.13096 kg/kWh). Use for warehouse energy, EV charging, data-center usage, etc.

### `POST /v1/estimate/product`

Three estimation paths, most precise first:

| Path | Send | Method | Confidence |
|---|---|---|---|
| **Item preset** | `item` (+ `quantity`) | `item_based` — real ADEME per-unit LCA factor | medium |
| Category + weight | `category`, `weight_kg` | `mass_based` — only where real per-kg data exists (food) | medium |
| Category + price | `category`, `price`, `currency?` | `spend_based` — ADEME monetary ratios 2023 | low |

~45 item presets (T-shirt, jeans, sneakers, smartphone, laptop, TV, sofa, fridge, …) — see `GET /v1/items`. 15 categories — see `GET /v1/categories`. Currencies: EUR, USD, GBP.

### `POST /v1/estimate/factor` — advanced

Estimate against **any** of the 6,518 database factors: `{ "factor_id": 26737, "amount": 2 }` where `amount` is in the factor's own unit (returned in the response).

### Reference endpoints (GET)

| Route | Returns |
|---|---|
| `/v1/factors` | Curated factors overview (per region) + database metadata |
| `/v1/factors/search?q=jeans&limit=20` | Search the full ADEME database (FR + EN names) |
| `/v1/factors/:id` | One raw ADEME factor by id |
| `/v1/regions` | Supported regions and what each offers |
| `/v1/countries` | 149 countries with electricity grid factors |
| `/v1/modes`, `/v1/materials`, `/v1/items`, `/v1/categories` | Supported inputs (modes/materials are per-region) |
| `/v1/methodology` | Formulas, methods, confidence levels, sources |
| `/health` | `{ "status": "ok" }` |

## Errors

All errors are JSON with a machine-readable code and, where useful, the list of valid inputs:

```json
{
  "error": {
    "code": "unknown_shipping_mode",
    "message": "Unknown shipping mode 'drone'. See GET /v1/modes for the supported list.",
    "details": { "supported_modes": ["van", "truck_rigid", "..."] }
  }
}
```

Codes: `invalid_body`, `invalid_field`, `invalid_json`, `invalid_query`, `unknown_region`, `unknown_shipping_mode`, `unknown_material`, `unknown_item`, `unknown_category`, `unknown_currency`, `unknown_country`, `unknown_factor`, `mass_based_unavailable`, `missing_estimation_basis`, `empty_order`, `not_found`.

## Data & methodology

- **Core formula:** `emissions = activity amount × emission factor`.
- **Sources:** ADEME Base Carbone (French Environment Agency; includes Agribalyse for food, GLEC for freight, FEDEREC for materials) and UK DEFRA GHG Conversion Factors 2026. EU factors are France/Europe-scoped, UK factors UK-scoped; applying either elsewhere is an approximation.
- **Curated defaults:** diesel variants for road freight (dominant fuel), virgin materials for packaging (recycled variants available), air freight including contrail / radiative-forcing effects.
- **Electricity:** ADEME world grid mixes (149 countries, multi-year averages — flagged via a `note`); the UK uses the 2026 DEFRA factor.
- The food category's per-kg factor is **derived** (median of all 2,436 Agribalyse per-kg factors) and labeled as such.
- Item presets are life-cycle averages for typical products, not per-SKU assessments — the `confidence` field says so.

## Production & RapidAPI

The app is production-ready: security headers (helmet), `trust proxy`, structured JSON request logging, graceful shutdown, and a RapidAPI gateway check.

**Gateway auth.** Set `RAPIDAPI_PROXY_SECRET` (from your RapidAPI provider dashboard → Security) in production. Every `/v1/*` request must then carry a matching `X-RapidAPI-Proxy-Secret` header — requests hitting the origin URL directly are rejected with `403`, so nobody can bypass RapidAPI metering/billing. `/health` stays open for uptime probes. Unset locally/in tests, the gate is disabled.

### Deploy on a VPS (Docker, behind your reverse proxy)

For a box that already runs other services (e.g. Hetzner). Postgres stays internal; the API binds to `127.0.0.1` only, so your existing reverse proxy is the sole public entry point.

```bash
git clone <your-repo> && cd carbon-footprint
cp .env.production.example .env      # set POSTGRES_PASSWORD + RAPIDAPI_PROXY_SECRET
docker compose -f docker-compose.prod.yml up -d --build
# API now listening on 127.0.0.1:8080 (change API_BIND_PORT if taken)
curl -s localhost:8080/health         # -> {"status":"ok"}
```

Point a subdomain (e.g. `carbon-api.example.com`) at the box, then add it to your reverse proxy:

**Caddy** (auto-HTTPS):
```
carbon-api.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

**nginx** (+ certbot for TLS):
```nginx
server {
    server_name carbon-api.example.com;
    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Then set that HTTPS URL as the base in your RapidAPI listing. To update after a code/data change: `git pull && docker compose -f docker-compose.prod.yml up -d --build` (imports are idempotent).

### Deploy on Render (alternative)

`render.yaml` provisions a Docker web service + managed Postgres, wired by `DATABASE_URL`. Push to Git → Render → New → Blueprint → set `RAPIDAPI_PROXY_SECRET`. Any Docker host works — the app only needs `DATABASE_URL`, `PORT`, `NODE_ENV=production`, and `RAPIDAPI_PROXY_SECRET`.

**List on RapidAPI.** Import `openapi.yaml` to auto-generate the endpoints, params and examples; point the base URL at your deployed origin; set pricing tiers.

**Attribution (required).** Responses from `/v1/methodology` include the ADEME (Licence Ouverte / Etalab) and DEFRA (Open Government Licence v3.0) attribution text — reproduce it in your listing.

## Project structure

```
docker-compose.yml            # Postgres + API stack (local)
Dockerfile                    # API image
render.yaml                   # Render deploy blueprint (web + managed Postgres)
openapi.yaml                  # OpenAPI spec (import into RapidAPI)
data_docs/                    # input data: ADEME csv + DEFRA xlsx
scripts/import-ademe.js       # ADEME CSV -> Postgres importer (idempotent)
scripts/import-defra.js       # DEFRA xlsx -> Postgres importer (idempotent)
scripts/docker-entrypoint.sh  # container start: import both then serve
scripts/lib/parse-csv.js      # RFC4180 parser
src/
  server.js                   # entry point: wait for DB, init factors, listen
  app.js                      # express app, middleware, error handling
  config.js                   # env-based config (DATABASE_URL or PG* vars)
  middleware/rapidapi-auth.js # X-RapidAPI-Proxy-Secret gate
  middleware/request-log.js   # structured request logging
  data/curated.js             # EU: stable API ids -> ADEME factor ids
  data/curated-defra.js       # UK: stable API ids -> exact DEFRA rows
  data/countries.js           # ISO codes -> ADEME country names (electricity)
  data/factors.js             # resolves all curated ids at startup, caches
  lib/db.js                   # Postgres access (pg pool, async)
  lib/calculator.js           # calculation engine + validation
  lib/errors.js               # ApiError
  routes/estimate.js          # POST estimation endpoints
  routes/reference.js         # GET reference/search endpoints
test/api.test.js              # end-to-end HTTP tests (node --test)
test/auth.test.js             # gateway-auth unit tests
```
