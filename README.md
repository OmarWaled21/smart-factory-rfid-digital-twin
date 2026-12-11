# Smart Factory RFID Digital Twin

[![CI](https://img.shields.io/badge/CI-GitHub_Actions-2088FF?style=flat-square&logo=githubactions&logoColor=white)](.github/workflows/ci.yml)
[![Python](https://img.shields.io/badge/Python-3.12-3776AB?style=flat-square&logo=python&logoColor=white)](backend/requirements.txt)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?style=flat-square&logo=fastapi&logoColor=white)](backend/app/main.py)
[![Next.js](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white)](frontend/package.json)
[![ESP32](https://img.shields.io/badge/ESP32-C%2B%2B17_Firmware-E7352C?style=flat-square&logo=espressif&logoColor=white)](firmware/platformio.ini)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)

A deterministic **Cyber-Physical Smart Factory Digital Twin** for apparel and textile manufacturing. It connects **ESP32-WROOM-32 RFID shop-floor terminals**, a **FastAPI + SQLAlchemy routing, efficiency, and EU ESPR Digital Product Passport backend**, and an **offline-resilient Next.js + TypeScript real-time digital twin UI**.

---

## Key Engineering Highlights

### 1. Edge Hardware & Deterministic Firmware (`firmware/`)
- **PN532 ISO14443A RFID Reader (Hardware VSPI)**: Bounded `40 ms` polling with dedicated active-LOW hardware reset recovery (`GPIO 16`), `3500 ms` boot stabilization, `800 ms` inter-scan cooldown, and `3000 ms` same-UID hold suppression.
- **ST7920 128x64 Graphical LCD (U8g2 SW SPI)**: Real-time shop-floor operator feedback displaying station ID, link status (`WS LIVE`, `HTTP OK`, `OFFLINE`, `NO WIFI`), NVS queue depth, and a `60 s` auto-expiring UID display.
- **External 555 Hardware Watchdog (`GPIO 4`)**: `WatchdogKeeper` emits a `10 ms` HIGH pulse every `2000 ms` while the main loop is healthy, and suppresses heartbeats if stalled `>= 5000 ms` so the external 555 timer cleanly resets the ESP32.
- **DS3231 RTC Validity Guard & NVS FIFO Backlog**: Rejects uninitialized RTC epochs (`year < 2024`), persists missed scans in a zero-heap 64-slot POD ring buffer (`OfflineScanQueue<64>`), and prevents alert fatigue via a `3`-failure anti-flapping threshold and non-blocking Wi-Fi lost piezo cadence (`10 s` delay -> `600 ms` ON / `30 ms` OFF / `600 ms` ON / `120 s` rest).

### 2. Backend Domain & Digital Twin Engine (`backend/`)
- **6-Level Strict-Priority Scan Router (`ScanRouterService`)**: Deterministic routing across `ADMIN-*` inspection, `END-*` station-bound stage completion, `WRK-*` operator login/logout, `BND-*` cutting allocation (`TOKEN_LOCKED` guard), intermediate stage entry with multi-pass **rework** (`pass_number`), and final QC sorting with over-completion rejection and deficit tracking.
- **Sequence Integrity & Supervisor Bypass (`SequenceService`)**: Blocks final QC (`INCOMPLETE_STAGES`) when any prior stage is missing, and unlocks via audited `POST /api/factory/bundles/{bundle_id}/bypass`.
- **Piecewise Efficiency Hierarchy (`EfficiencyService`)**: Three-segment stage efficiency curve (`100%` up to `T/3`, linear `100% -> 80%` up to `T`, proportional decay to `10%` floor past `T`), rolled up to worker daily averages and non-cutting hall efficiency.
- **EU ESPR Digital Product Passport (`DppService`)**: Generates JSON-LD passports (`@context`, `@type: DigitalProductPassport`, GS1 mod-10 `gtin14`, material provenance, carbon footprint `kg CO2e`, repairability score, and `XD + YP` dozens/remainder KPIs).

### 3. Real-Time & Offline-Resilient Digital Twin UI (`frontend/`)
- **Next.js 16 + React 19 + Tailwind CSS v4**: Interactive floor topology (`FactoryFloorTwin`), RFID scanner console (`RfidScannerConsole`), bundle sequence & bypass panel (`BundleSequencePanel`), efficiency leaderboard (`EfficiencyLeaderboard`), and EU ESPR DPP inspector (`DigitalProductPassportModal`).
- **Live `/ws/factory` + Seamless Offline Fallback**: `FactoryApiClient` streams live FastAPI state over WebSocket and transparently switches to `FactoryOfflineSimulator` when hosted without a backend.

---

## System Architecture

```mermaid
flowchart TD
    subgraph Edge["ESP32 Edge Terminal (C++17)"]
        PN532["PN532 RFID (VSPI)"]
        ST7920["ST7920 128x64 GLCD"]
        WDT555["555 Hardware Watchdog (GPIO 4)"]
        Logic["TerminalLogic.h (Debounce, Anti-Flap, NVS FIFO Queue)"]
        PN532 --> Logic
        Logic --> ST7920
        Logic --> WDT555
    end

    subgraph Backend["FastAPI Backend (Python 3.12)"]
        API["REST (/api/factory/*) & WS (/ws/factory)"]
        Router["ScanRouterService (6-Level Priority)"]
        Seq["SequenceService (Rework & Bypass)"]
        Eff["EfficiencyService (Piecewise Curve)"]
        DPP["DppService (EU ESPR JSON-LD)"]
        Sim["SimulatorService"]
        DB[("SQLite / SQLAlchemy")]
        API --> Router
        API --> Sim
        API --> DPP
        Router --> Seq
        Router --> Eff
        Router --> DB
        Sim --> Router
    end

    subgraph Frontend["Next.js Digital Twin (React 19 + TypeScript)"]
        Hook["useFactoryTwin Hook"]
        Client["FactoryApiClient + Offline Simulator"]
        Views["Floor Twin / Scanner Console / Sequence Panel / DPP Modal"]
        Hook --> Client
        Views --> Hook
    end

    Logic <-->|"RFID Scan Payloads"| API
    Client <-->|"REST JSON + /ws/factory"| API
```

For deep-dive sequence diagrams (Priority Scan Routing, Rework & Supervisor Bypass), the mathematical piecewise efficiency model, and SOLID layering, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). For full endpoint schemas and EU ESPR JSON-LD examples, see [docs/API.md](docs/API.md). For hardware pinouts and power/memory budgets, see [docs/FIRMWARE.md](docs/FIRMWARE.md).

---

## Quick Start

### Option 1: Docker Compose (Recommended)

```bash
cp .env.example .env
docker compose up --build
```

- **Digital Twin Dashboard**: `http://localhost:3000`
- **FastAPI Swagger UI**: `http://localhost:8000/docs`
- **Health Endpoint**: `http://localhost:8000/api/health`

### Option 2: Local Development

#### 1. Backend (Python 3.12 + FastAPI)
```bash
cd backend
cp .env.example .env
python -m venv .venv
# Linux/macOS: source .venv/bin/activate
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

#### 2. Frontend (Node.js 22 + Next.js)
```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev
```

#### 3. Edge Firmware (PlatformIO)
```bash
cd firmware
cp include/Config.h.example include/Config.h
# Configure Wi-Fi and server placeholders in include/Config.h (never commit Config.h)
pio run -e esp32dev
```

---

## Testing & CI

All three layers are continuously verified via [`.github/workflows/ci.yml`](.github/workflows/ci.yml):

| Layer | Command | Scope |
| :--- | :--- | :--- |
| **Backend** | `cd backend && pytest --cov=app --cov-report=term-missing tests/unit tests/integration` | Piecewise efficiency, sequence integrity & rework, DPP JSON-LD, priority scan router, REST & `/ws/factory` integration tests |
| **Frontend** | `cd frontend && npm run lint && npm run typecheck && npm test && npm run build` | ESLint, TypeScript strict check, Vitest unit/component suites, Next.js production build |
| **Firmware** | `cd firmware && pio test -e native -v` | Host-native C++17 Unity suite (`ScanDebouncer`, `AntiFlappingMonitor`, `OfflineScanQueue`, `WatchdogKeeper`, RTC guard & rollover) |

---

## Repository Structure

```text
smart-factory-rfid-digital-twin/
|-- .github/workflows/
|   `-- ci.yml                       # Backend pytest, Frontend lint/tsc/vitest/build, Firmware native Unity tests
|-- backend/
|   |-- app/
|   |   |-- core/                    # Typed Pydantic settings & SQLAlchemy engine/session
|   |   |-- models/                  # Order, Station, Bundle, Worker, StageExecution, ScanAuditLog ORM models
|   |   |-- repositories/            # IFactoryRepository abstraction & SQLAlchemy seeding implementation
|   |   |-- routes/                  # FastAPI REST endpoints & /ws/factory WebSocket stream
|   |   |-- schemas/                 # Pydantic v2 DTOs & DigitalProductPassport JSON-LD schema
|   |   |-- services/                # ScanRouter, Sequence, Efficiency, DPP, SnapshotBuilder, Simulator, WSManager
|   |   `-- main.py                  # App factory & zero-config SQLite startup
|   |-- tests/
|   |   |-- unit/                    # Unit tests for DPP, efficiency, scan router, sequence integrity
|   |   `-- integration/             # End-to-end HTTP + WebSocket tests
|   |-- .env.example
|   |-- Dockerfile
|   `-- requirements.txt
|-- frontend/
|   |-- src/
|   |   |-- app/                     # Next.js App Router entry & global styles
|   |   |-- components/              # Dashboard, Floor Twin, Scanner Console, Sequence Panel, Leaderboard, DPP Modal
|   |   |-- hooks/                   # useFactoryTwin reactive state + WebSocket hook
|   |   |-- services/                # FactoryApiClient + FactoryOfflineSimulator fallback
|   |   |-- types/                   # TypeScript factory & DPP contracts
|   |   |-- utils/                   # Piecewise efficiency & formatting helpers
|   |   `-- __tests__/               # Vitest unit & component tests
|   |-- .env.example
|   |-- Dockerfile
|   `-- package.json
|-- firmware/
|   |-- include/
|   |   |-- Config.h.example         # Sanitized GPIO pinout, network & timing constants
|   |   `-- TerminalLogic.h          # Hardware-independent C++17 debounce, anti-flap, FIFO queue & 555 WDT logic
|   |-- src/
|   |   `-- main.cpp                 # ESP32 HAL (PN532 VSPI, ST7920 SW SPI, DS3231 I2C, NVS, WS/HTTP)
|   |-- test/test_native/
|   |   `-- test_terminal_logic.cpp  # Host-native Unity unit tests
|   `-- platformio.ini
|-- docs/
|   |-- API.md                       # REST + /ws/factory + EU ESPR JSON-LD specification
|   |-- ARCHITECTURE.md              # Edge-to-cloud Mermaid diagrams, rework sequence & piecewise efficiency math
|   `-- FIRMWARE.md                  # Pinout table, buzzer matrix, power/memory budget & timing diagrams
|-- .env.example
|-- .gitignore
|-- docker-compose.yml
`-- LICENSE
```

---

## License

Released under the [MIT License](LICENSE) — Copyright (c) 2026 Omar Waled.
