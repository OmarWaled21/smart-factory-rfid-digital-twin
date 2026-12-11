# Smart Factory RFID Digital Twin - System Architecture

## 1. Edge-to-Cloud RFID Pipeline (`flowchart TD`)

The platform unifies deterministic **ESP32 shop-floor RFID terminals**, a **FastAPI + SQLAlchemy digital twin engine**, and an **offline-resilient Next.js command center** over a synchronized REST + WebSocket pipeline.

```mermaid
flowchart TD
    subgraph Edge["ESP32-WROOM-32 Shop-Floor Terminal (C++17)"]
        PN532["PN532 ISO14443A Reader (VSPI)"]
        RTC["DS3231 RTC (I2C, Year >= 2024 Guard)"]
        Debounce["ScanDebouncer (3500ms Boot, 800ms Cooldown, 3000ms Hold)"]
        AntiFlap["AntiFlappingMonitor (3-Fail Offline + Wi-Fi Alarm)"]
        NvsQ["OfflineScanQueue&lt;64&gt; (NVS FIFO Ring Buffer)"]
        GLCD["ST7920 128x64 GLCD + Piezo Buzzer"]
        WDT["WatchdogKeeper -> External 555 Timer (GPIO 4)"]

        PN532 --> Debounce
        RTC --> Debounce
        Debounce -->|Accepted Tag| AntiFlap
        AntiFlap -->|Offline / Fail| NvsQ
        NvsQ -->|Reconnect FIFO Flush| AntiFlap
        Debounce --> GLCD
        AntiFlap --> GLCD
        WDT -.->|2000ms / 10ms Pulse| Edge
    end

    subgraph Cloud["FastAPI Digital Twin Backend (Python 3.12)"]
        Routes["REST Routes (/api/factory/*) & WS (/ws/factory)"]
        Router["ScanRouterService (6-Level Priority Router)"]
        SeqSvc["SequenceService (Stage History, Rework & Bypass)"]
        EffSvc["EfficiencyService (Piecewise Curve & Rollups)"]
        DppSvc["DppService (EU ESPR JSON-LD + GTIN-14)"]
        SimSvc["SimulatorService (Deterministic Line Progression)"]
        Repo["IFactoryRepository (SQLAlchemyFactoryRepository)"]
        DB[("SQLite / PostgreSQL Database")]
        WSMgr["WebSocketConnectionManager"]

        Routes --> Router
        Routes --> SimSvc
        Routes --> DppSvc
        Router --> SeqSvc
        Router --> EffSvc
        Router --> Repo
        SimSvc --> Router
        Repo --> DB
        Routes --> WSMgr
    end

    subgraph UI["Next.js Digital Twin Frontend (React 19 + TypeScript)"]
        Hook["useFactoryTwin Hook"]
        ApiClient["FactoryApiClient"]
        OfflineSim["FactoryOfflineSimulator (Fallback Twin)"]
        Floor["FactoryFloorTwin & RfidScannerConsole"]
        SeqPanel["BundleSequencePanel & EfficiencyLeaderboard"]
        DppModal["DigitalProductPassportModal"]

        Hook --> ApiClient
        ApiClient -->|Backend Unreachable| OfflineSim
        Hook --> Floor
        Hook --> SeqPanel
        Hook --> DppModal
    end

    AntiFlap <-->|"JSON Scan Events (HTTP / WebSocket)"| Routes
    ApiClient <-->|"REST JSON + Live /ws/factory Broadcasts"| Routes
    WSMgr -->|"FactorySnapshot Push"| Hook
```

---

## 2. Priority Scan Routing, Sequence Integrity & Rework (`sequenceDiagram`)

Every incoming RFID scan at `POST /api/factory/scan` is evaluated by `ScanRouterService.process_scan()` in strict 6-level priority order:

1. **Priority 1 (`ADMIN-*`)**: Immediate station inspection (`ADMIN_INSPECT` / `INSPECTED`) without altering active bundle state.
2. **Priority 2 (`END-*`)**: Dedicated station end-token verification (`OTHER_DEVICE_END_TOKEN` if bound to another station, `NO_ACTIVE_BUNDLE` if idle, otherwise `STAGE_COMPLETED` or final bundle sort).
3. **Priority 3 (`WRK-*`)**: Operator or assistant shift toggle (`WORKER_LOGIN` / `WORKER_LOGOUT`), automatically clearing prior station assignments.
4. **Priority 4 (`BND-*` at Cutting `is_cutting=True`)**: Allocates a `pending` bundle (`CUTTING_ALLOCATE` -> `ALLOCATED`) and rejects re-allocation (`TOKEN_LOCKED`).
5. **Priority 5 (`BND-*` at Intermediate Stages `SEW`, `ASM`)**: Opens stage execution with `pass_number = get_next_pass_number()`, supporting multi-pass **rework** even after prior stage completion.
6. **Priority 6 (`BND-*` at Final QC `is_final=True`)**: Enforces complete prior stage history (`completed` or `bypassed`), validates `0 <= completed_pieces <= remaining` (`OVER_COMPLETION_REJECTED`), updates deficits, recalculates worker/order KPIs, and feeds the EU ESPR Digital Product Passport.

```mermaid
sequenceDiagram
    autonumber
    participant Reader as PN532 Terminal / UI Console
    participant API as FastAPI (/api/factory/scan)
    participant Router as ScanRouterService
    participant Seq as SequenceService
    participant Eff as EfficiencyService
    participant DB as SQLAlchemy Repo
    participant WS as /ws/factory Subscribers

    Reader->>API: POST /api/factory/scan (ST-CUT-01, BND-003)
    API->>Router: process_scan() [Priority 4: Cutting]
    Router->>DB: Allocate BND-003 (status=in_progress, pass=1)
    Router-->>WS: Broadcast FactorySnapshot (ALLOCATED)

    Reader->>API: POST /api/factory/scan (ST-CUT-01, END-CUT-01)
    API->>Router: process_scan() [Priority 2: End Token]
    Router->>Eff: calculate_stage_efficiency(duration_sec, 30.0)
    Eff-->>Router: efficiency_pct, warning
    Router-->>WS: Broadcast FactorySnapshot (STAGE_COMPLETED)

    Note over Reader,DB: Bundle skips SEW and goes directly to ASM, then rework pass 2 at ASM
    Reader->>API: POST /api/factory/scan (ST-ASM-01, BND-003)
    Router->>Seq: get_next_pass_number("ASM", executions) -> pass 1
    Reader->>API: POST /api/factory/scan (ST-ASM-01, END-ASM-01)
    Reader->>API: POST /api/factory/scan (ST-ASM-01, BND-003) [Rework]
    Router->>Seq: get_next_pass_number("ASM", executions) -> pass 2
    Reader->>API: POST /api/factory/scan (ST-ASM-01, END-ASM-01)

    Reader->>API: POST /api/factory/scan (ST-QC-01, BND-003, completed_pieces=12)
    API->>Router: process_scan() [Priority 6: Final QC]
    Router->>Seq: get_incomplete_prior_stages(["CUT","SEW","ASM","QC"], "QC")
    Seq-->>Router: ["SEW"] (skipped)
    Router-->>Reader: 200 OK (success=false, outcome=INCOMPLETE_STAGES)

    Note over Reader,WS: Supervisor authorizes skipped stage bypass
    Reader->>API: POST /api/factory/bundles/BND-003/bypass (supervisor_id=SUP-01)
    API->>Seq: bypass_skipped_stages() -> insert SEW status=bypassed
    API-->>WS: Broadcast updated FactorySnapshot

    Reader->>API: POST /api/factory/scan (ST-QC-01, BND-003, completed_pieces=12)
    Router->>Seq: get_incomplete_prior_stages() -> [] (CUT completed, SEW bypassed, ASM completed)
    Router->>Eff: calculate_stage_efficiency() & update worker/order KPIs
    Router-->>WS: Broadcast FactorySnapshot (BUNDLE_COMPLETED)
```

---

## 3. Piecewise Efficiency Curve & Hierarchical Aggregation

The backend `EfficiencyService` (`backend/app/services/efficiency_service.py`) eliminates step-function distortion and artificial clamping near fast cycles by applying a continuous **three-segment piecewise efficiency curve** against each station's target cycle time $T$ (`target_cycle_sec`) and measured execution duration $t$ (`duration_sec`):

$$
E_{\text{stage}}(t, T) =
\begin{cases}
100.0\%, & t \le \dfrac{T}{3} \quad (\text{warning} = \text{normal}) \\[10pt]
100.0 - \dfrac{t - T/3}{T - T/3} \times 20.0, & \dfrac{T}{3} < t \le T \quad (\text{warning} = \text{normal}) \\[10pt]
\max\!\left(10.0,\; 80.0 - \dfrac{t - T}{T} \times 80.0\right), & t > T \quad (\text{warning} = \text{slow})
\end{cases}
$$

### Curve Regions & Thresholds

| Region | Duration Condition | Efficiency Range | Warning Flag | Engineering Rationale |
| :--- | :--- | :--- | :--- | :--- |
| **Optimal Ceiling** | $t \le T / 3$ | `100.0%` | `normal` | Rewards fast, clean completions without distorting averages above `100%`. |
| **Linear Nominal Band** | $T/3 < t \le T$ | `100.0%` down to `80.0%` | `normal` | Smoothly grades pace variations within the engineered standard allowed minute (SAM). |
| **Over-Cycle Decay** | $t > T$ | `80.0%` down to `10.0%` floor | `slow` | Applies proportional penalty past target cycle time while preserving a `10.0%` floor against extreme outliers. |

### Hierarchical Rollups

1. **Stage / Station Level**: Updated immediately when an `END-*` token or Final QC scan closes an active `StageExecutionModel` (`efficiency_pct`, `efficiency_warning`).
2. **Worker Daily Efficiency (`calculate_worker_daily_efficiency`)**: Arithmetic mean of all completed stage executions attributed to that `operator_id`. Emits `warning = "slow"` if **any** completed execution scored `< 80.0%` (or `"slow"`) OR if the worker's daily mean drops below `60.0%`.
3. **Production Hall Efficiency (`calculate_hall_efficiency`)**: Arithmetic mean of `efficiency_pct` across all non-cutting (`is_cutting = false`) stations whose status is not `offline`, preventing batch-oriented cutting tables from skewing continuous sewing/assembly line KPIs.

> **Frontend Offline Simulator Parity**: When the Next.js frontend operates in offline fallback mode (`frontend/src/utils/efficiency.ts`), `calculatePiecewiseEfficiency` computes a client-side ratio curve (`target / actual`) with a `85%` slow-worker threshold and `130%` cap for interactive sandbox simulation until live backend telemetry reconnects.

---

## 4. SOLID Architecture & Separation of Concerns

| Layer | Design Pattern / SOLID Principle | Implementation |
| :--- | :--- | :--- |
| **Repository Abstraction** | Dependency Inversion (DIP) & Interface Segregation (ISP) | `IFactoryRepository` defines persistence contracts; `SQLAlchemyFactoryRepository` implements SQLite/PostgreSQL queries cleanly. |
| **Domain Services** | Single Responsibility (SRP) & Open/Closed (OCP) | `ScanRouterService`, `SequenceService`, `EfficiencyService`, `DppService`, `SnapshotBuilder`, and `SimulatorService` each isolate a single domain rule set. |
| **Frontend State** | DIP via Hook + Transport Abstraction | React components depend only on `useFactoryTwin`, which delegates to `FactoryApiClient` and falls back seamlessly to `FactoryOfflineSimulator`. |
| **Edge Firmware** | Hardware/Domain Isolation | `TerminalLogic.h` contains zero Arduino headers (`ScanDebouncer`, `AntiFlappingMonitor`, `OfflineScanQueue<64>`, `WatchdogKeeper`) so every invariant runs natively under Unity C++17 tests. |
