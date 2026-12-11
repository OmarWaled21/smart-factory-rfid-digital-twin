/**
 * @file main.cpp
 * @brief ESP32 RFID Production Terminal Firmware (Arduino / FreeRTOS).
 *
 * Integrates:
 *  - PN532 ISO14443A RFID reader over Hardware VSPI
 *  - ST7920 128x64 Graphical LCD over U8g2 Software SPI
 *  - DS3231 I2C Real-Time Clock with year >= 2024 validity guard
 *  - External 555 hardware watchdog heartbeat (GPIO 4)
 *  - Non-blocking piezo buzzer feedback & Wi-Fi lost alarm (GPIO 17)
 *  - WebSocket + HTTP scan sync with NVS-persisted FIFO offline ring buffer
 */

#include <Arduino.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <RTClib.h>
#include <SPI.h>
#include <U8g2lib.h>
#include <WebSocketsClient.h>
#include <WiFi.h>
#include <Wire.h>
#include <Adafruit_PN532.h>

#include <cstdio>

#if __has_include("Config.h")
#include "Config.h"
#else
#include "Config.h.example"
#endif

#include "TerminalLogic.h"

namespace {

// -----------------------------------------------------------------------------
// Hardware Driver Instances
// -----------------------------------------------------------------------------
Adafruit_PN532 nfc(PIN_PN532_SS);
U8G2_ST7920_128X64_F_SW_SPI u8g2(
    U8G2_R0,
    /* clock=*/PIN_GLCD_SCK,
    /* data=*/PIN_GLCD_MOSI,
    /* cs=*/PIN_GLCD_CS,
    /* reset=*/U8X8_PIN_NONE);
RTC_DS3231 rtc;
WebSocketsClient webSocket;
Preferences nvsPrefs;

constexpr char NVS_NAMESPACE[] = "rfid_term";
constexpr char NVS_QUEUE_KEY[] = "scan_queue";

// -----------------------------------------------------------------------------
// Pure Domain Logic Modules
// -----------------------------------------------------------------------------
TerminalLogic::ScanDebouncer debouncer(
    TerminalLogic::ScanDebouncerConfig{
        BOOT_STABILIZATION_MS,
        INTER_SCAN_COOLDOWN_MS,
        SAME_UID_HOLD_MS,
        DISPLAY_UID_EXPIRY_MS});

TerminalLogic::AntiFlappingMonitor antiFlap(
    TerminalLogic::AntiFlappingConfig{
        ANTI_FLAP_FAILURE_COUNT,
        WIFI_LOST_ALARM_DELAY_MS,
        ALARM_PULSE_1_ON_MS,
        ALARM_PULSE_GAP_MS,
        ALARM_PULSE_2_ON_MS,
        ALARM_REST_MS});

TerminalLogic::OfflineScanQueue<OFFLINE_QUEUE_CAPACITY> offlineQueue;

TerminalLogic::WatchdogKeeper wdtKeeper(
    TerminalLogic::WatchdogConfig{
        WDT_HEARTBEAT_CADENCE_MS,
        WDT_PULSE_WIDTH_MS,
        WDT_STALE_TIMEOUT_MS});

// -----------------------------------------------------------------------------
// Runtime State
// -----------------------------------------------------------------------------
bool pn532Ready = false;
bool rtcPresent = false;
bool wsConnected = false;
bool glcdDirty = true;

uint32_t lastGlcdRenderMs = 0;
uint32_t lastFlushAttemptMs = 0;
uint32_t lastWifiReconnectMs = 0;
uint32_t liveSeqCounter = 1;

char statusBanner[24] = "BOOT STABILIZING";

// Non-blocking short operator feedback pulse state
struct ShortBeepState {
    uint8_t remainingPulses = 0;
    bool pulseOn = false;
    uint32_t phaseStartMs = 0;
    uint32_t onMs = 0;
    uint32_t offMs = 0;
} shortBeep;

void triggerShortBeep(uint8_t pulses, uint32_t onMs, uint32_t offMs, uint32_t nowMs) {
    shortBeep.remainingPulses = pulses;
    shortBeep.pulseOn = (pulses > 0);
    shortBeep.phaseStartMs = nowMs;
    shortBeep.onMs = onMs;
    shortBeep.offMs = offMs;
}

bool tickShortBeep(uint32_t nowMs) {
    if (shortBeep.remainingPulses == 0) {
        return false;
    }
    const uint32_t elapsed = static_cast<uint32_t>(nowMs - shortBeep.phaseStartMs);
    if (shortBeep.pulseOn) {
        if (elapsed >= shortBeep.onMs) {
            shortBeep.pulseOn = false;
            shortBeep.phaseStartMs = nowMs;
            if (shortBeep.remainingPulses > 0) {
                --shortBeep.remainingPulses;
            }
        }
    } else if (shortBeep.remainingPulses > 0 && elapsed >= shortBeep.offMs) {
        shortBeep.pulseOn = true;
        shortBeep.phaseStartMs = nowMs;
    }
    return shortBeep.pulseOn;
}

// -----------------------------------------------------------------------------
// NVS Queue Persistence Helpers
// -----------------------------------------------------------------------------
void loadQueueFromNvs() {
    if (!nvsPrefs.begin(NVS_NAMESPACE, true)) {
        return;
    }
    TerminalLogic::OfflineScanQueue<OFFLINE_QUEUE_CAPACITY>::StorageBlock block{};
    const size_t expectedSize = sizeof(block);
    if (nvsPrefs.getBytesLength(NVS_QUEUE_KEY) == expectedSize) {
        if (nvsPrefs.getBytes(NVS_QUEUE_KEY, &block, expectedSize) == expectedSize) {
            if (!offlineQueue.importState(block)) {
                offlineQueue.clear();
            }
        }
    }
    nvsPrefs.end();
}

void saveQueueToNvs() {
    if (!nvsPrefs.begin(NVS_NAMESPACE, false)) {
        return;
    }
    const auto& block = offlineQueue.exportState();
    nvsPrefs.putBytes(NVS_QUEUE_KEY, &block, sizeof(block));
    nvsPrefs.end();
}

// -----------------------------------------------------------------------------
// RTC & Telemetry Helpers
// -----------------------------------------------------------------------------
struct RtcSnapshot {
    bool valid = false;
    uint32_t epochSec = 0;
    char iso[24] = "RTC INVALID";
};

RtcSnapshot readRtcSnapshot() {
    RtcSnapshot snap{};
    if (!rtcPresent) {
        return snap;
    }
    const DateTime now = rtc.now();
    if (!TerminalLogic::isRtcYearValid(now.year(), RTC_MIN_VALID_YEAR)) {
        return snap;
    }
    snap.valid = true;
    snap.epochSec = now.unixtime();
    std::snprintf(
        snap.iso,
        sizeof(snap.iso),
        "%04u-%02u-%02uT%02u:%02u:%02uZ",
        static_cast<unsigned>(now.year()),
        static_cast<unsigned>(now.month()),
        static_cast<unsigned>(now.day()),
        static_cast<unsigned>(now.hour()),
        static_cast<unsigned>(now.minute()),
        static_cast<unsigned>(now.second()));
    return snap;
}

void formatEpochIso(uint32_t epochSec, char* outBuf, size_t outSize) {
    const DateTime dt(epochSec);
    std::snprintf(
        outBuf,
        outSize,
        "%04u-%02u-%02uT%02u:%02u:%02uZ",
        static_cast<unsigned>(dt.year()),
        static_cast<unsigned>(dt.month()),
        static_cast<unsigned>(dt.day()),
        static_cast<unsigned>(dt.hour()),
        static_cast<unsigned>(dt.minute()),
        static_cast<unsigned>(dt.second()));
}

String buildScanJsonPayload(
    const char* uid,
    uint32_t epochSec,
    bool rtcValid,
    uint32_t uptimeMs,
    uint32_t seq,
    bool offlineQueued) {
    JsonDocument doc;
    doc["event"] = "rfid_scan";
    doc["station_id"] = STATION_ID;
    doc["firmware_version"] = FIRMWARE_VERSION;
    doc["rfid_uid"] = uid;
    doc["seq"] = seq;
    doc["uptime_ms"] = uptimeMs;
    doc["rtc_valid"] = rtcValid;
    doc["offline_queued"] = offlineQueued;

    if (rtcValid && epochSec > 0) {
        char isoBuf[24]{};
        formatEpochIso(epochSec, isoBuf, sizeof(isoBuf));
        doc["timestamp_epoch"] = epochSec;
        doc["timestamp_iso"] = isoBuf;
    } else {
        doc["timestamp_epoch"] = 0;
        doc["timestamp_iso"] = nullptr;
    }

    String out;
    serializeJson(doc, out);
    return out;
}

// -----------------------------------------------------------------------------
// Network Sync (HTTP POST /api/factory/scan + WebSocket /ws/factory Monitor)
// -----------------------------------------------------------------------------
bool sendScanOverHttp(const String& jsonPayload) {
    if (WiFi.status() != WL_CONNECTED) {
        return false;
    }

    HTTPClient http;
    String url = String("http://") + SERVER_HOST + ":" + String(SERVER_HTTP_PORT) + SERVER_SCAN_PATH;
    if (!http.begin(url)) {
        return false;
    }
    http.setTimeout(HTTP_SYNC_TIMEOUT_MS);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-Station-Id", STATION_ID);
    http.addHeader("Authorization", String("Bearer ") + SERVER_AUTH_TOKEN);

    const int statusCode = http.POST(jsonPayload);
    http.end();
    return statusCode >= 200 && statusCode < 300;
}

bool transmitScanPayload(const String& jsonPayload) {
    return sendScanOverHttp(jsonPayload);
}

void onWebSocketEvent(WStype_t type, uint8_t* payload, size_t length) {
    switch (type) {
        case WStype_DISCONNECTED:
            wsConnected = false;
            antiFlap.recordServerFailure();
            glcdDirty = true;
            break;

        case WStype_CONNECTED:
            wsConnected = true;
            antiFlap.recordServerSuccess();
            glcdDirty = true;
            break;

        case WStype_TEXT: {
            JsonDocument doc;
            if (deserializeJson(doc, payload, length) == DeserializationError::Ok) {
                const char* msg = doc["display_message"] | "";
                if (msg[0] != '\0') {
                    std::snprintf(statusBanner, sizeof(statusBanner), "%s", msg);
                    glcdDirty = true;
                }
            }
            antiFlap.recordServerSuccess();
            break;
        }

        default:
            break;
    }
}

void flushOfflineQueueIfReady(uint32_t nowMs) {
    if (offlineQueue.empty() || WiFi.status() != WL_CONNECTED) {
        return;
    }
    if (static_cast<uint32_t>(nowMs - lastFlushAttemptMs) < OFFLINE_FLUSH_INTERVAL_MS) {
        return;
    }
    lastFlushAttemptMs = nowMs;

    const std::size_t flushed = offlineQueue.flush(
        [](const TerminalLogic::QueuedScanRecord& rec) -> bool {
            const String payload = buildScanJsonPayload(
                rec.uid.data(),
                rec.epochSec,
                rec.rtcValid != 0,
                rec.uptimeMs,
                rec.seq,
                true);
            const bool ok = transmitScanPayload(payload);
            if (ok) {
                antiFlap.recordServerSuccess();
            } else {
                antiFlap.recordServerFailure();
            }
            return ok;
        },
        5U);

    if (flushed > 0) {
        saveQueueToNvs();
        std::snprintf(statusBanner, sizeof(statusBanner), "SYNCED Q:%u", static_cast<unsigned>(offlineQueue.size()));
        glcdDirty = true;
    }
}

// -----------------------------------------------------------------------------
// PN532 Initialization & Polling
// -----------------------------------------------------------------------------
void resetPn532Hardware() {
    pinMode(PIN_PN532_RST, OUTPUT);
    digitalWrite(PIN_PN532_RST, LOW);
    delay(15);
    digitalWrite(PIN_PN532_RST, HIGH);
    delay(50);
}

bool initPn532() {
    SPI.begin(PIN_PN532_SCK, PIN_PN532_MISO, PIN_PN532_MOSI, PIN_PN532_SS);
    resetPn532Hardware();
    nfc.begin();
    const uint32_t versionData = nfc.getFirmwareVersion();
    if (versionData == 0) {
        return false;
    }
    nfc.SAMConfig();
    return true;
}

void formatUidHex(const uint8_t* uidBytes, uint8_t uidLen, char* outBuf, size_t outSize) {
    size_t pos = 0;
    for (uint8_t i = 0; i < uidLen && (pos + 2) < outSize; ++i) {
        std::snprintf(outBuf + pos, outSize - pos, "%02X", uidBytes[i]);
        pos += 2;
    }
    if (pos < outSize) {
        outBuf[pos] = '\0';
    }
}

// -----------------------------------------------------------------------------
// ST7920 GLCD Rendering
// -----------------------------------------------------------------------------
void renderGlcd(uint32_t nowMs) {
    const RtcSnapshot rtcSnap = readRtcSnapshot();
    const bool wifiUp = (WiFi.status() == WL_CONNECTED);
    const char* linkText = !wifiUp ? "NO WIFI" : (antiFlap.isServerOffline() ? "OFFLINE" : (wsConnected ? "WS LIVE" : "HTTP OK"));

    u8g2.clearBuffer();

    // Header bar
    u8g2.setFont(u8g2_font_6x10_tf);
    u8g2.drawStr(0, 10, STATION_ID);

    char rightHdr[20]{};
    std::snprintf(rightHdr, sizeof(rightHdr), "%s Q:%u", linkText, static_cast<unsigned>(offlineQueue.size()));
    const int rightWidth = u8g2.getStrWidth(rightHdr);
    u8g2.drawStr(128 - rightWidth, 10, rightHdr);
    u8g2.drawHLine(0, 13, 128);

    // Center UID or Operational Prompt
    const char* activeUid = debouncer.activeDisplayUid(nowMs);
    if (!debouncer.isBootStabilized(nowMs)) {
        u8g2.setFont(u8g2_font_6x12_tf);
        u8g2.drawStr(10, 34, "BOOT STABILIZING...");
    } else if (activeUid[0] != '\0') {
        u8g2.setFont(u8g2_font_5x8_tf);
        u8g2.drawStr(0, 25, "LAST TAG UID:");
        u8g2.setFont(u8g2_font_7x14B_tf);
        u8g2.drawStr(0, 41, activeUid);
    } else {
        u8g2.setFont(u8g2_font_6x12_tf);
        u8g2.drawStr(14, 36, "READY - SCAN TAG");
    }

    // Status banner + RTC footer
    u8g2.drawHLine(0, 47, 128);
    u8g2.setFont(u8g2_font_5x8_tf);
    u8g2.drawStr(0, 55, pn532Ready ? statusBanner : "ERR: PN532 MISSING");

    char footerBuf[24]{};
    if (rtcSnap.valid) {
        // Compact YYYY-MM-DD HH:MM:SS
        std::snprintf(footerBuf, sizeof(footerBuf), "%.10s %.8s", rtcSnap.iso, rtcSnap.iso + 11);
    } else {
        std::snprintf(footerBuf, sizeof(footerBuf), "RTC INVALID (<2024)");
    }
    u8g2.drawStr(0, 63, footerBuf);

    u8g2.sendBuffer();
    lastGlcdRenderMs = nowMs;
    glcdDirty = false;
}

} // namespace

void setup() {
    Serial.begin(115200);

    pinMode(PIN_WDT_HEARTBEAT, OUTPUT);
    digitalWrite(PIN_WDT_HEARTBEAT, LOW);

    pinMode(PIN_BUZZER, OUTPUT);
    digitalWrite(PIN_BUZZER, LOW);

    const uint32_t bootMs = millis();
    wdtKeeper.begin(bootMs);
    debouncer.begin(bootMs);

    // Display initialization first for immediate operator visibility
    u8g2.begin();
    renderGlcd(bootMs);

    // I2C DS3231 RTC initialization
    Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
    rtcPresent = rtc.begin();
    if (rtcPresent && rtc.lostPower()) {
        // Do not fabricate an epoch; leave RTC invalid until NTP/host sync sets >= 2024
        Serial.println("[RTC] DS3231 lost power; awaiting valid time sync (>= 2024)");
    }

    // Restore persisted offline scan backlog from NVS
    loadQueueFromNvs();

    // PN532 RFID Reader initialization
    pn532Ready = initPn532();
    if (!pn532Ready) {
        std::snprintf(statusBanner, sizeof(statusBanner), "PN532 INIT FAILED");
        Serial.println("[PN532] Reader not detected on VSPI");
    } else {
        std::snprintf(statusBanner, sizeof(statusBanner), "PN532 READY");
    }

    // Wi-Fi STA + WebSocket initialization (non-blocking)
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

    webSocket.begin(SERVER_HOST, SERVER_WS_PORT, SERVER_WS_PATH);
    webSocket.onEvent(onWebSocketEvent);
    webSocket.setReconnectInterval(5000);
    webSocket.enableHeartbeat(15000, 3000, 2);

    glcdDirty = true;
}

void loop() {
    const uint32_t now = millis();
    const bool wifiConnected = (WiFi.status() == WL_CONNECTED);

    // Maintain Wi-Fi reconnection without blocking
    if (!wifiConnected && static_cast<uint32_t>(now - lastWifiReconnectMs) >= 10000UL) {
        lastWifiReconnectMs = now;
        WiFi.reconnect();
    }

    if (wifiConnected) {
        webSocket.loop();
    } else {
        wsConnected = false;
    }

    // Poll PN532 ISO14443A with bounded 40ms timeout
    if (pn532Ready) {
        uint8_t uidRaw[7]{};
        uint8_t uidLen = 0;
        if (nfc.readPassiveTargetID(PN532_MIFARE_ISO14443A, uidRaw, &uidLen, 40)) {
            char uidStr[TerminalLogic::MAX_UID_BUFFER_LEN]{};
            formatUidHex(uidRaw, uidLen, uidStr, sizeof(uidStr));

            const auto decision = debouncer.evaluateAndAccept(uidStr, now);
            if (decision.accepted) {
                const RtcSnapshot rtcSnap = readRtcSnapshot();
                const uint32_t seq = liveSeqCounter++;
                const String payload = buildScanJsonPayload(
                    uidStr,
                    rtcSnap.epochSec,
                    rtcSnap.valid,
                    now,
                    seq,
                    false);

                if (transmitScanPayload(payload)) {
                    antiFlap.recordServerSuccess();
                    std::snprintf(statusBanner, sizeof(statusBanner), "SCAN SENT #%lu", static_cast<unsigned long>(seq));
                    triggerShortBeep(1, 80, 0, now);
                } else {
                    antiFlap.recordServerFailure();
                    offlineQueue.enqueue(uidStr, rtcSnap.epochSec, now, rtcSnap.valid);
                    saveQueueToNvs();
                    std::snprintf(
                        statusBanner,
                        sizeof(statusBanner),
                        "QUEUED Q:%u",
                        static_cast<unsigned>(offlineQueue.size()));
                    triggerShortBeep(2, 60, 60, now);
                }
                glcdDirty = true;
            }
        }
    }

    // Flush offline scan backlog FIFO on reconnect
    flushOfflineQueueIfReady(now);

    // Clear last scanned UID from GLCD after 60s expiration
    if (debouncer.tickDisplayExpiration(now)) {
        glcdDirty = true;
    }

    // Update buzzer: Wi-Fi lost alarm (10s delay, 600/30/600/120s) overrides short beeps
    const bool wifiAlarmOn = antiFlap.wifiLostAlarm(wifiConnected, now);
    const bool shortBeepOn = tickShortBeep(now);
    digitalWrite(PIN_BUZZER, (wifiAlarmOn || shortBeepOn) ? HIGH : LOW);

    // Refresh ST7920 GLCD on dirty state or every 500ms for clock tick
    if (glcdDirty || static_cast<uint32_t>(now - lastGlcdRenderMs) >= 500UL) {
        renderGlcd(now);
    }

    // Feed and tick external 555 hardware watchdog (2000ms cadence, 10ms pulse)
    wdtKeeper.feedLoop(now);
    digitalWrite(PIN_WDT_HEARTBEAT, wdtKeeper.tick(now) ? HIGH : LOW);
}
