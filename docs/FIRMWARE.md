# Smart Factory RFID Digital Twin — ESP32 Production Terminal Firmware

## 1. Firmware Architecture Overview

The shop-floor RFID production terminal (`STN-SEW-01`) runs on an **ESP32-WROOM-32** (`esp32dev`, Arduino framework over FreeRTOS) and isolates deterministic terminal logic from hardware peripherals:

- **`firmware/include/TerminalLogic.h`**: Pure, zero-dependency C++17 domain module implementing:
  - `ScanDebouncer`: Enforces a `3500 ms` boot stabilization window, `800 ms` inter-scan cooldown, `3000 ms` same-UID hold suppression, and `60 s` (`60000 ms`) GLCD display UID expiration.
  - `AntiFlappingMonitor`: Requires `3` consecutive HTTP/WS sync failures before declaring the server offline, and runs the non-blocking `wifiLostAlarm()` state machine (`10 s` disconnect delay followed by `600 ms` ON / `30 ms` OFF / `600 ms` ON / `120 s` silent rest).
  - `OfflineScanQueue<64>`: Fixed-layout, POD-serializable NVS ring buffer storing missed scans when offline and flushing them in strict FIFO order on reconnect (overwriting oldest entries on capacity overflow).
  - `WatchdogKeeper`: Drives the external 555 hardware watchdog at a `2000 ms` heartbeat cadence (`10 ms` HIGH pulse) with `5000 ms` loop-stall detection that halts heartbeats to allow hardware reset.
- **`firmware/src/main.cpp`**: Hardware Abstraction Layer (HAL) integrating the **PN532** ISO14443A reader (Hardware VSPI), **ST7920** 128x64 GLCD (U8g2 Software SPI), **DS3231** precision RTC (`year >= 2024` validity guard), NVS `Preferences` persistence, `WebSocketsClient` + `HTTPClient` dual-path sync, and non-blocking piezo buzzer output.
- **`firmware/include/Config.h.example`**: Sanitized pinout, network, and timing configuration template (`YOUR_WIFI_SSID`, `factory.example.local`, `STN-SEW-01`).
- **`firmware/test/test_native/test_terminal_logic.cpp`**: Host-side Unity C++17 test suite verifying all timing invariants, anti-flapping thresholds, ring buffer wrap-around/flush, and `uint32_t` timer rollover safety.

---

## 2. Hardware Pinout Table (ESP32-WROOM-32 DevKit v1)

| Subsystem | Signal Name | ESP32 GPIO | Bus / Mode | Active Logic / Interface | Electrical & Integration Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **PN532 RFID** | `PIN_PN532_SS` | `GPIO 5` | VSPI Chip Select | Active-LOW (`NSS`) | Hardware SPI CS; 10k pull-up keeps reader deselected at boot |
| **PN532 RFID** | `PIN_PN532_RST` | `GPIO 16` | Digital Output | Active-LOW Reset (`15 ms`) | Dedicated reset line recovers PN532 from RF lockups |
| **PN532 RFID** | `PIN_PN532_SCK` | `GPIO 18` | VSPI Clock | `3.3V` SPI Mode 0 | Hardware VSPI `SCLK` |
| **PN532 RFID** | `PIN_PN532_MISO` | `GPIO 19` | VSPI MISO | `3.3V` Input | Hardware VSPI `MISO` |
| **PN532 RFID** | `PIN_PN532_MOSI` | `GPIO 23` | VSPI MOSI | `3.3V` Output | Hardware VSPI `MOSI` |
| **ST7920 GLCD** | `PIN_GLCD_SCK` | `GPIO 15` | U8g2 SW SPI (`E`) | `3.3V` -> `5V` logic | Clock (`E`); verify ST7920 `PSB` pin tied `LOW` for serial mode |
| **ST7920 GLCD** | `PIN_GLCD_MOSI` | `GPIO 2` | U8g2 SW SPI (`RW`) | `3.3V` -> `5V` logic | Serial data (`SID`/`RW`); keep free of heavy external pull-up during boot |
| **ST7920 GLCD** | `PIN_GLCD_CS` | `GPIO 13` | U8g2 SW SPI (`RS`) | Active-HIGH (`RS`/`CS`) | Chip select for ST7920 128x64 monochrome graphical LCD |
| **DS3231 RTC** | `PIN_I2C_SDA` | `GPIO 21` | Hardware I2C (`SDA`) | `3.3V` Open-Drain (`4.7k` PU) | Temperature-compensated RTC with CR2032 backup cell |
| **DS3231 RTC** | `PIN_I2C_SCL` | `GPIO 22` | Hardware I2C (`SCL`) | `3.3V` Open-Drain (`4.7k` PU) | I2C clock (`100 kHz` / `400 kHz`) |
| **555 Watchdog** | `PIN_WDT_HEARTBEAT` | `GPIO 4` | Digital Output | `10 ms` HIGH / `2000 ms` | AC-coupled reset pulse discharges 555 timing cap; stall `>= 5000 ms` triggers reset |
| **Piezo Buzzer** | `PIN_BUZZER` | `GPIO 17` | Digital Output | Active-HIGH (`3.3V` gate) | Drives NPN/MOSFET low-side switch + flyback diode for active 5V piezo buzzer |

> **Boot Strapping Note:** `GPIO 2`, `GPIO 5`, `GPIO 13`, and `GPIO 15` are ESP32 strapping/boot-sensitive pins. High-impedance CMOS inputs on the ST7920 (`SCK=15`, `MOSI=2`) and PN532 `NSS=5` must not pull `GPIO 2` HIGH or `GPIO 15` LOW externally during reset.

---

## 3. Timing & State Diagrams

### 3.1 Scan Debounce, Sync & Offline Ring Buffer Flow

```mermaid
flowchart TD
    Boot["Boot (t = 0 ms)"] --> Stab{"Elapsed >= 3500 ms?"}
    Stab -- "No" --> RejectBoot["Reject: BOOT_STABILIZING"]
    Stab -- "Yes" --> Poll["PN532 ISO14443A Poll (40 ms timeout)"]
    Poll -- "Tag detected" --> Cool{"Since last scan >= 800 ms?"}
    Cool -- "No" --> RejectCool["Reject: INTER_SCAN_COOLDOWN"]
    Cool -- "Yes" --> Same{"Same UID & < 3000 ms?"}
    Same -- "Yes" --> RejectHold["Reject: SAME_UID_HOLD"]
    Same -- "No" --> Accept["Accept UID & Start 60 s GLCD Timer"]
    Accept --> RtcCheck{"DS3231 Year >= 2024?"}
    RtcCheck -- "Yes" --> StampValid["Attach epoch + ISO-8601 (rtc_valid=true)"]
    RtcCheck -- "No" --> StampInvalid["Set epoch=0, iso=null (rtc_valid=false)"]
    StampValid --> TrySend["POST /api/factory/scan (HTTP JSON)"]
    StampInvalid --> TrySend
    TrySend -- "ACK / 2xx" --> OnlineOk["recordServerSuccess() -> Beep OK"]
    TrySend -- "Fail" --> FailCnt["recordServerFailure() (Offline if >= 3)"]
    FailCnt --> Enqueue["Enqueue to NVS OfflineScanQueue (FIFO, cap 64)"]
```

### 3.2 Non-Blocking `wifiLostAlarm()` & Server Anti-Flapping State Machine

```mermaid
stateDiagram-v2
    [*] --> IDLE
    IDLE --> WAIT_DISCONNECT_DELAY : "wifiConnected == false"
    WAIT_DISCONNECT_DELAY --> IDLE : "wifiConnected == true"
    WAIT_DISCONNECT_DELAY --> PULSE_1_ON : "elapsed >= 10000 ms (Buzzer ON)"

    PULSE_1_ON --> PULSE_GAP_OFF : "elapsed >= 600 ms (Buzzer OFF)"
    PULSE_1_ON --> IDLE : "wifiConnected == true"

    PULSE_GAP_OFF --> PULSE_2_ON : "elapsed >= 30 ms (Buzzer ON)"
    PULSE_GAP_OFF --> IDLE : "wifiConnected == true"

    PULSE_2_ON --> REST_SILENT : "elapsed >= 600 ms (Buzzer OFF)"
    PULSE_2_ON --> IDLE : "wifiConnected == true"

    REST_SILENT --> PULSE_1_ON : "elapsed >= 120000 ms (Repeat Alarm)"
    REST_SILENT --> IDLE : "wifiConnected == true"
```

---

## 4. Buzzer Feedback Matrix

The buzzer (`PIN_BUZZER`, `GPIO 17`) is driven strictly by non-blocking `millis()` state machines inside `loop()`. Network-loss alarms take priority over short operator scan confirmation pulses.

| Event / Condition | Trigger Source | Cadence / Pattern | Priority | Operator Meaning |
| :--- | :--- | :--- | :--- | :--- |
| **Scan Sent Live** | `transmitScanPayload() == true` | `1x` pulse: `80 ms` ON | Normal | Tag accepted and delivered to digital twin server |
| **Scan Queued Offline** | `transmitScanPayload() == false` | `2x` pulses: `60 ms` ON / `60 ms` OFF / `60 ms` ON | Normal | Tag accepted and saved safely to NVS ring buffer |
| **Wi-Fi Lost Alarm** | `wifiLostAlarm()` after `10 s` disconnect | `600 ms` ON / `30 ms` OFF / `600 ms` ON / `120 s` rest | High (Overrides scan beeps) | Terminal disconnected from shop-floor Wi-Fi > `10 s` |
| **Suppressed / Debounced** | `BOOT_STABILIZING`, `INTER_SCAN_COOLDOWN`, `SAME_UID_HOLD` | Silent (`0 ms`) | None | Prevents operator fatigue from held/bounced RFID tags |

---

## 5. JSON Scan Payload & WebSocket Protocol

### 5.1 Terminal -> Server Scan Event (`POST /api/factory/scan`)

Sent immediately on live scan (`"offline_queued": false`) or during FIFO backlog replay (`"offline_queued": true`). Matches the FastAPI `ScanRequest` contract (`station_id`, `rfid_uid`) while including edge diagnostics and DS3231 timestamp metadata.

```json
{
  "event": "rfid_scan",
  "station_id": "STN-SEW-01",
  "firmware_version": "1.0.0",
  "rfid_uid": "04A1B2C3",
  "seq": 42,
  "uptime_ms": 184320,
  "rtc_valid": true,
  "offline_queued": false,
  "timestamp_epoch": 1765396599,
  "timestamp_iso": "2025-12-10T19:56:39Z"
}
```

#### DS3231 Year Validity Guard (`year >= 2024`)
If the DS3231 RTC is uninitialized, missing, or reports `lostPower()` with a year `< 2024`, the terminal refuses to emit fabricated factory timestamps and sets:

```json
{
  "rtc_valid": false,
  "timestamp_epoch": 0,
  "timestamp_iso": null
}
```

The backend digital twin service can then fall back to server ingestion time for live scans or mark replayed offline events for reconciliation.

### 5.2 Server -> Terminal WebSocket Stream (`/ws/factory`)

`WebSocketsClient` maintains a persistent connection to `/ws/factory` for real-time digital twin connectivity supervision (`recordServerSuccess()` / `recordServerFailure()`) and optional status banner updates:

```json
{
  "status": "ok",
  "display_message": "BUNDLE #408 OK"
}
```

When received on `WStype_TEXT`, the firmware resets the anti-flapping failure counter via `recordServerSuccess()` and updates the ST7920 GLCD status banner.

---

## 6. Memory, Power & Watchdog Budget

### 6.1 Memory Footprint (`ESP32-WROOM-32`: 520 KB SRAM / 4 MB Flash)
- **Domain Logic (`TerminalLogic.h`)**: Zero dynamic heap allocation (`new`/`std::string` avoided).
- **`OfflineScanQueue<64>`**: Fixed POD `StorageBlock` (`40 bytes` per `QueuedScanRecord` x `64` + `20-byte` header = `~2,580 bytes` RAM and single NVS blob under namespace `rfid_term`, key `scan_queue`).
- **U8g2 Full-Buffer ST7920 Framebuffer (`_F_SW_SPI`)**: `128 x 64 / 8 = 1,024 bytes` static RAM.

### 6.2 Power Budget (`5V` Shop-Floor Supply + `3.3V` Buck Regulator)
| Rail | Subsystem | Typical Current | Peak Current | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `3.3V` | ESP32-WROOM-32 (Wi-Fi STA) + DS3231 | `110 mA` | `320 mA` | Wi-Fi TX bursts; requires `>= 470 uF` bulk capacitance |
| `3.3V` | PN532 RF Field Active (ISO14443A poll) | `90 mA` | `150 mA` | `40 ms` bounded polling interval |
| `5.0V` | ST7920 128x64 GLCD + LED Backlight | `65 mA` | `120 mA` | Series current-limit resistor on `BLA`/`BLK` backlight |
| `5.0V` | Active Piezo Buzzer + External 555 WDT | `20 mA` | `45 mA` | Driven via transistor stage from `GPIO 17` |

### 6.3 External 555 Hardware Watchdog (`GPIO 4`)
`WatchdogKeeper` generates a `10 ms` HIGH pulse every `2000 ms` only while `feedLoop(millis())` is called within the last `5000 ms`. If `loop()` deadlocks (e.g., SPI bus hang), `WatchdogKeeper::tick()` suppresses heartbeat pulses at `>= 5000 ms`, allowing the external 555 RC timer to pull ESP32 `EN` LOW and execute a clean hardware recovery.

---

## 7. Build & Native Unit Test Commands

1. Copy `firmware/include/Config.h.example` to `firmware/include/Config.h` and configure production Wi-Fi/server values.
2. Build & flash target ESP32 firmware with PlatformIO:
   ```powershell
   pio run -e esp32dev
   ```
3. Run pure C++17 Unity unit tests natively (via PlatformIO `[env:native]` or MSVC `cl.exe` linked against Unity):
   ```powershell
   pio test -e native
   ```
