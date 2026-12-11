# Smart Factory RFID Digital Twin - REST & WebSocket API Reference

This document specifies the complete HTTP REST API, `/ws/factory` WebSocket stream, and EU ESPR Digital Product Passport JSON-LD schema exposed by the FastAPI backend (`backend/app/routes/factory.py`, `backend/app/schemas/factory.py`), as well as the ESP32 terminal edge ingestion contract (`firmware/src/main.cpp`).

Interactive OpenAPI documentation is automatically served at:
- **Swagger UI**: `http://localhost:8000/docs`
- **ReDoc**: `http://localhost:8000/redoc`

---

## 1. Base URLs & Error Conventions

| Protocol | Default Local Endpoint | Description |
| :--- | :--- | :--- |
| **REST API** | `http://localhost:8000/api` | JSON request/response endpoints |
| **WebSocket** | `ws://localhost:8000/ws/factory` | Real-time `FactorySnapshot` broadcast & pull channel |

### Standard Error Responses

| HTTP Status | Condition |
| :--- | :--- |
| `404 Not Found` | Referenced `station_id`, `bundle_id`, or `order_id` does not exist. |
| `422 Unprocessable Entity` | Pydantic v2 validation error (e.g., empty `station_id`, `rfid_uid`, or `supervisor_id`). |

> **Domain Rejection Convention**: Business-rule rejections during RFID scanning (such as `OTHER_DEVICE_END_TOKEN`, `INCOMPLETE_STAGES`, `TOKEN_LOCKED`, or `OVER_COMPLETION_REJECTED`) return `200 OK` with `success: false`, a deterministic `outcome` code, an audit log entry, and the current `FactorySnapshot` so shop-floor terminals can display actionable feedback without treating valid scans as transport failures.

---

## 2. REST Endpoints

### 2.1 Health Check

`GET /api/health`

Returns service readiness and configured application name.

**Example Request**
```bash
curl -s http://localhost:8000/api/health
```

**Response (`200 OK` - `HealthResponse`)**
```json
{
  "status": "ok",
  "service": "smart-factory-rfid-digital-twin"
}
```

---

### 2.2 Get Factory Digital Twin Snapshot

`GET /api/factory/state`

Returns the complete point-in-time `FactorySnapshot` containing hall efficiency, active production order progress, all 4 stations (`ST-CUT-01`, `ST-SEW-01`, `ST-ASM-01`, `ST-QC-01`), bundle stage histories, worker daily metrics, and recent scan audit logs.

**Example Request**
```bash
curl -s http://localhost:8000/api/factory/state
```

**Response (`200 OK` - `FactorySnapshot`)**
```json
{
  "hall_efficiency": 100.0,
  "active_order": {
    "order_id": "ORD-2026-001",
    "style_code": "ST-POLO-01",
    "target_pieces": 48,
    "completed_pieces": 12,
    "status": "in_production"
  },
  "stations": [
    {
      "station_id": "ST-CUT-01",
      "name": "Cutting Table 01",
      "stage_code": "CUT",
      "stage_order": 1,
      "is_cutting": true,
      "is_final": false,
      "status": "online",
      "operator_id": "WRK-001",
      "operator_name": "Operator One",
      "active_bundle_id": null,
      "target_cycle_sec": 30.0,
      "efficiency_pct": 100.0,
      "efficiency_warning": "normal",
      "heartbeat_age_sec": 0.42
    }
  ],
  "bundles": [
    {
      "bundle_id": "BND-001",
      "rfid_uid": "BND-001",
      "order_id": "ORD-2026-001",
      "pieces_per_token": 12,
      "completed_pieces": 12,
      "deficit_pieces": 0,
      "current_stage": "QC",
      "status": "completed",
      "stage_history": [
        { "stage_code": "CUT", "status": "completed", "duration_sec": 16.5, "efficiency_pct": 91.75, "pass_number": 1 },
        { "stage_code": "SEW", "status": "completed", "duration_sec": 33.0, "efficiency_pct": 91.75, "pass_number": 1 },
        { "stage_code": "ASM", "status": "completed", "duration_sec": 24.8, "efficiency_pct": 91.7, "pass_number": 1 },
        { "stage_code": "QC", "status": "completed", "duration_sec": 16.5, "efficiency_pct": 91.75, "pass_number": 1 }
      ]
    }
  ],
  "workers": [
    {
      "worker_id": "WRK-001",
      "rfid_uid": "WRK-001",
      "name": "Operator One",
      "role": "operator",
      "active_station_id": "ST-CUT-01",
      "bundles_completed": 1,
      "pieces_completed": 0,
      "daily_efficiency_pct": 91.75,
      "warning": "normal"
    }
  ],
  "recent_scans": [
    {
      "timestamp": "2026-12-10T19:55:00+00:00",
      "station_id": "ST-QC-01",
      "rfid_uid": "BND-001",
      "action": "FINAL_SORT",
      "outcome": "BUNDLE_COMPLETED",
      "message": "Bundle BND-001 finalized: 12/12 pieces (deficit 0)."
    }
  ]
}
```

---

### 2.3 Process RFID Scan Event

`POST /api/factory/scan`

Routes an incoming RFID scan through the 6-level `ScanRouterService`, updates SQLite state, appends a `ScanAuditLogModel` entry, and broadcasts the resulting `FactorySnapshot` to all `/ws/factory` WebSocket clients.

**Request Body (`ScanRequest`)**
```json
{
  "station_id": "ST-QC-01",
  "rfid_uid": "BND-001",
  "completed_pieces": 12
}
```

| Field | Type | Required | Description |
| :--- | :--- | :--- | :--- |
| `station_id` | `string` | Yes | Target station ID (e.g., `ST-CUT-01`, `ST-SEW-01`, `ST-ASM-01`, `ST-QC-01`). |
| `rfid_uid` | `string` | Yes | Scanned RFID token (`ADMIN-*`, `END-*`, `WRK-*`, or `BND-*`). |
| `completed_pieces` | `integer \| null` | No | Optional piece count submitted at `is_final` QC stations (`0 <= pieces <= remaining`). |

**Supported Priority Outcomes**

| Prefix / Context | `action` | Possible `outcome` Values |
| :--- | :--- | :--- |
| `ADMIN-*` | `ADMIN_INSPECT` | `INSPECTED` |
| `END-*` | `END_STAGE` | `STAGE_COMPLETED`, `OTHER_DEVICE_END_TOKEN`, `NO_ACTIVE_BUNDLE` |
| `WRK-*` | `WORKER_LOGIN` / `WORKER_LOGOUT` / `WORKER_AUTH` | `LOGGED_IN`, `LOGGED_OUT`, `UNKNOWN_WORKER` |
| `BND-*` (Cutting) | `CUTTING_ALLOCATE` | `ALLOCATED`, `TOKEN_LOCKED`, `BUNDLE_ALREADY_OPEN` |
| `BND-*` (Intermediate) | `STAGE_ENTRY` | `STAGE_STARTED`, `BUNDLE_ALREADY_OPEN`, `BUNDLE_ALREADY_COMPLETED` |
| `BND-*` (Final QC) | `FINAL_SORT` / `STAGE_ENTRY` | `STAGE_STARTED`, `BUNDLE_COMPLETED`, `BUNDLE_COMPLETED_WITH_DEFICIT`, `INCOMPLETE_STAGES`, `OVER_COMPLETION_REJECTED` |
| Unknown / Unregistered | `BUNDLE_LOOKUP` / `UNKNOWN_TOKEN` | `UNKNOWN_BUNDLE`, `UNRECOGNIZED_RFID` |

**Response (`200 OK` - `ScanResult`)**
```json
{
  "success": true,
  "action": "FINAL_SORT",
  "outcome": "BUNDLE_COMPLETED",
  "message": "Bundle BND-001 finalized: 12/12 pieces (deficit 0).",
  "station_id": "ST-QC-01",
  "rfid_uid": "BND-001",
  "bundle_id": "BND-001",
  "snapshot": { "...": "Full FactorySnapshot" }
}
```

---

### 2.4 Supervisor Stage Bypass

`POST /api/factory/bundles/{bundle_id}/bypass`

Authorizes supervisor bypass for any `skipped` (or pending non-final) stages of a bundle blocked by `INCOMPLETE_STAGES`, logs `SUPERVISOR_BYPASS`, and broadcasts an updated `FactorySnapshot` over `/ws/factory`.

**Request Body (`BypassRequest`)**
```json
{
  "supervisor_id": "SUP-01"
}
```

**Response (`200 OK` - `BundleState`)**
```json
{
  "bundle_id": "BND-003",
  "rfid_uid": "BND-003",
  "order_id": "ORD-2026-001",
  "pieces_per_token": 12,
  "completed_pieces": 0,
  "deficit_pieces": 0,
  "current_stage": "ASM",
  "status": "in_progress",
  "stage_history": [
    { "stage_code": "CUT", "status": "completed", "duration_sec": 12.4, "efficiency_pct": 97.6, "pass_number": 1 },
    { "stage_code": "SEW", "status": "bypassed", "duration_sec": null, "efficiency_pct": null, "pass_number": 1 },
    { "stage_code": "ASM", "status": "completed", "duration_sec": 18.0, "efficiency_pct": 98.0, "pass_number": 1 },
    { "stage_code": "QC", "status": "pending", "duration_sec": null, "efficiency_pct": null, "pass_number": 1 }
  ]
}
```

---

### 2.5 Advance Digital Twin Simulation Step

`POST /api/factory/simulator/step`

Executes one deterministic production line progression step (closing a busy station from final-to-cutting, advancing an `in_progress` bundle to the next free stage, or allocating a `pending` bundle at cutting) and broadcasts the resulting `FactorySnapshot` to `/ws/factory` subscribers.

**Example Request**
```bash
curl -s -X POST http://localhost:8000/api/factory/simulator/step
```

**Response (`200 OK`)**: Returns `FactorySnapshot`.

---

### 2.6 EU ESPR Digital Product Passport (JSON-LD)

`GET /api/factory/dpp/{order_id}`

Generates an **EU Ecodesign for Sustainable Products Regulation (ESPR)** compliant JSON-LD Digital Product Passport for the requested order, including a mod-10 GS1 `gtin14`, material provenance, estimated carbon footprint (`kg CO2e`), recycled content percentage, repairability score, and garment **dozens + remainder** (`XD + YP`) KPI formatting.

**Example Request**
```bash
curl -s http://localhost:8000/api/factory/dpp/ORD-2026-001
```

**Response (`200 OK` - `DigitalProductPassport` JSON-LD)**
```json
{
  "@context": {
    "@vocab": "https://schema.org/",
    "espr": "https://ec.europa.eu/espr/dpp/v1/",
    "gtin14": "https://schema.org/gtin14",
    "carbon_footprint_kg_co2e": "espr:carbonFootprintKgCO2e",
    "recycled_content_pct": "espr:recycledContentPercentage",
    "repairability_score": "espr:repairabilityScore"
  },
  "@type": "DigitalProductPassport",
  "order_id": "ORD-2026-001",
  "style_code": "ST-POLO-01",
  "gtin14": "01841234567893",
  "materials": [
    {
      "material_name": "Organic Combed Cotton",
      "percentage": 75.0,
      "origin_country": "EG",
      "recycled": false
    },
    {
      "material_name": "Recycled Polyester (rPET)",
      "percentage": 20.0,
      "origin_country": "TR",
      "recycled": true
    },
    {
      "material_name": "Elastane",
      "percentage": 5.0,
      "origin_country": "DE",
      "recycled": false
    }
  ],
  "weight_kg": 2.88,
  "carbon_footprint_kg_co2e": 34.2,
  "recycled_content_pct": 20.0,
  "repairability_score": 8.4,
  "kpis": {
    "target_pieces": 48,
    "completed_pieces": 12,
    "dozens_remainder": "1D + 0P",
    "completion_percentage": 25.0
  }
}
```

#### JSON-LD Schema Field Summary

| Field | JSON-LD Mapping / Type | Description |
| :--- | :--- | :--- |
| `@context` | Object | Maps `@vocab` (`schema.org`) and `espr` (`https://ec.europa.eu/espr/dpp/v1/`) vocabulary terms. |
| `@type` | `string` (`"DigitalProductPassport"`) | Semantic entity type for EU ESPR compliance parsers. |
| `order_id` | `string` | Production order identifier (`ORD-2026-001`). |
| `style_code` | `string` | Garment style SKU (`ST-POLO-01`). |
| `gtin14` | `string` (`schema:gtin14`) | 14-digit GS1 identifier with validated mod-10 check digit. |
| `materials` | `DppMaterial[]` | Fiber composition (`material_name`, `percentage`, ISO-2 `origin_country`, `recycled`). |
| `weight_kg` | `number` | Estimated order batch mass (`0.24 kg/piece`). |
| `carbon_footprint_kg_co2e` | `number` (`espr:carbonFootprintKgCO2e`) | Embodied footprint estimate (`2.85 kg CO2e/piece`). |
| `recycled_content_pct` | `number` (`espr:recycledContentPercentage`) | Sum of percentages where `recycled == true`. |
| `repairability_score` | `number` (`espr:repairabilityScore`) | Standardized repairability index (`0.0 - 10.0`). |
| `kpis` | `DppKpis` | `target_pieces`, `completed_pieces`, `dozens_remainder` (`XD + YP`), `completion_percentage`. |

---

## 3. WebSocket Stream (`/ws/factory`)

`WS ws://localhost:8000/ws/factory`

1. **On Connect**: The server immediately pushes the current `FactorySnapshot` JSON frame.
2. **Server Push Broadcasts**: Any mutation via `POST /api/factory/scan`, `POST /api/factory/bundles/{bundle_id}/bypass`, or `POST /api/factory/simulator/step` broadcasts the updated `FactorySnapshot` JSON payload to all active subscribers via `WebSocketConnectionManager.broadcast_snapshot()`.
3. **Client Refresh Ping**: Sending any text message (e.g., `"ping"`) causes the server to expire cached ORM state and reply with a fresh `FactorySnapshot` JSON frame.

---

## 4. ESP32 Edge Terminal Wire Contract (`firmware/src/main.cpp`)

Shop-floor ESP32 terminals transmit hardware-debounced ISO14443A tag events over WebSocket (`/ws/rfid`) or HTTP fallback (`POST /api/v1/rfid/scans`) with the following JSON structure:

```json
{
  "event": "rfid_scan",
  "station_id": "STN-SEW-01",
  "firmware_version": "1.0.0",
  "uid": "04A1B2C3",
  "seq": 42,
  "uptime_ms": 184320,
  "rtc_valid": true,
  "offline_queued": false,
  "timestamp_epoch": 1765396599,
  "timestamp_iso": "2025-12-10T19:56:39Z"
}
```

If the DS3231 RTC reports `year < 2024` or power loss, `rtc_valid` is set to `false`, `timestamp_epoch` is `0`, and `timestamp_iso` is `null` to prevent fabricated timestamps from entering production audit logs.
