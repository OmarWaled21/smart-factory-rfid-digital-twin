/**
 * @file TerminalLogic.h
 * @brief Pure C++17 domain logic for the ESP32 RFID Production Terminal.
 *
 * Hardware-independent and zero-heap-allocation module designed for deterministic
 * unit testing on host (MSVC / GCC via Unity) and deployment on ESP32 (Arduino/FreeRTOS).
 *
 * Components:
 *  - ScanDebouncer: Boot stabilization, inter-scan cooldown, same-UID hold, and 60s display expiry.
 *  - AntiFlappingMonitor: 3-failure server offline threshold and non-blocking Wi-Fi lost alarm FSM.
 *  - OfflineScanQueue: Fixed-layout NVS-friendly ring buffer with FIFO flush on reconnect.
 *  - WatchdogKeeper: External 555 timer 2000ms/10ms heartbeat keeper with 5000ms stale detection.
 */

#ifndef SMART_FACTORY_RFID_TERMINAL_LOGIC_H
#define SMART_FACTORY_RFID_TERMINAL_LOGIC_H

#include <array>
#include <cstddef>
#include <cstdint>
#include <cstring>

namespace TerminalLogic {

inline constexpr std::size_t MAX_UID_BUFFER_LEN = 24;

namespace detail {

inline char toUpperAscii(char ch) noexcept {
    if (ch >= 'a' && ch <= 'z') {
        return static_cast<char>(ch - ('a' - 'A'));
    }
    return ch;
}

inline bool copyUidNormalized(const char* src, std::array<char, MAX_UID_BUFFER_LEN>& dst) noexcept {
    dst.fill('\0');
    if (src == nullptr || src[0] == '\0') {
        return false;
    }
    std::size_t i = 0;
    while (src[i] != '\0' && i < (MAX_UID_BUFFER_LEN - 1)) {
        dst[i] = toUpperAscii(src[i]);
        ++i;
    }
    dst[i] = '\0';
    return i > 0;
}

inline bool equalsNormalized(const char* raw, const std::array<char, MAX_UID_BUFFER_LEN>& norm) noexcept {
    if (raw == nullptr) {
        return false;
    }
    std::size_t i = 0;
    while (raw[i] != '\0' && i < (MAX_UID_BUFFER_LEN - 1)) {
        if (toUpperAscii(raw[i]) != norm[i]) {
            return false;
        }
        ++i;
    }
    return raw[i] == '\0' && norm[i] == '\0';
}

} // namespace detail

// -----------------------------------------------------------------------------
// RTC Validity Guard (DS3231)
// -----------------------------------------------------------------------------
inline bool isRtcYearValid(uint16_t year, uint16_t minValidYear = 2024) noexcept {
    return year >= minValidYear && year <= 2099;
}

// -----------------------------------------------------------------------------
// 1. ScanDebouncer
// -----------------------------------------------------------------------------
enum class ScanRejectReason : uint8_t {
    ACCEPTED = 0,
    EMPTY_UID,
    BOOT_STABILIZING,
    INTER_SCAN_COOLDOWN,
    SAME_UID_HOLD
};

struct ScanDecision {
    bool accepted;
    ScanRejectReason reason;
};

struct ScanDebouncerConfig {
    uint32_t bootStabilizationMs = 3500UL;
    uint32_t interScanCooldownMs = 800UL;
    uint32_t sameUidHoldMs       = 3000UL;
    uint32_t displayUidExpiryMs  = 60000UL;
};

class ScanDebouncer {
public:
    explicit ScanDebouncer(const ScanDebouncerConfig& cfg = ScanDebouncerConfig{},
                           uint32_t bootTimeMs = 0) noexcept
        : cfg_(cfg), bootTimeMs_(bootTimeMs) {
        lastAcceptedUid_.fill('\0');
    }

    void begin(uint32_t bootTimeMs) noexcept {
        bootTimeMs_ = bootTimeMs;
        hasAcceptedScan_ = false;
        hasDisplayUid_ = false;
        lastAcceptedMs_ = 0;
        lastDisplayMs_ = 0;
        lastAcceptedUid_.fill('\0');
    }

    bool isBootStabilized(uint32_t nowMs) const noexcept {
        return static_cast<uint32_t>(nowMs - bootTimeMs_) >= cfg_.bootStabilizationMs;
    }

    ScanDecision evaluateAndAccept(const char* uid, uint32_t nowMs) noexcept {
        if (uid == nullptr || uid[0] == '\0') {
            return {false, ScanRejectReason::EMPTY_UID};
        }

        if (!isBootStabilized(nowMs)) {
            return {false, ScanRejectReason::BOOT_STABILIZING};
        }

        if (hasAcceptedScan_) {
            const uint32_t sinceLastMs = static_cast<uint32_t>(nowMs - lastAcceptedMs_);
            if (sinceLastMs < cfg_.interScanCooldownMs) {
                return {false, ScanRejectReason::INTER_SCAN_COOLDOWN};
            }
            if (detail::equalsNormalized(uid, lastAcceptedUid_) && sinceLastMs < cfg_.sameUidHoldMs) {
                return {false, ScanRejectReason::SAME_UID_HOLD};
            }
        }

        if (!detail::copyUidNormalized(uid, lastAcceptedUid_)) {
            return {false, ScanRejectReason::EMPTY_UID};
        }
        hasAcceptedScan_ = true;
        hasDisplayUid_ = true;
        lastAcceptedMs_ = nowMs;
        lastDisplayMs_ = nowMs;

        return {true, ScanRejectReason::ACCEPTED};
    }

    bool isDisplayUidActive(uint32_t nowMs) const noexcept {
        if (!hasDisplayUid_) {
            return false;
        }
        return static_cast<uint32_t>(nowMs - lastDisplayMs_) < cfg_.displayUidExpiryMs;
    }

    /**
     * @brief Updates display expiration state and returns true once on expiry transition.
     */
    bool tickDisplayExpiration(uint32_t nowMs) noexcept {
        if (hasDisplayUid_ && !isDisplayUidActive(nowMs)) {
            hasDisplayUid_ = false;
            return true;
        }
        return false;
    }

    const char* activeDisplayUid(uint32_t nowMs) const noexcept {
        if (!isDisplayUidActive(nowMs)) {
            return "";
        }
        return lastAcceptedUid_.data();
    }

    void clearDisplayUid() noexcept {
        hasDisplayUid_ = false;
    }

    const ScanDebouncerConfig& config() const noexcept { return cfg_; }

private:
    ScanDebouncerConfig cfg_;
    uint32_t bootTimeMs_ = 0;
    uint32_t lastAcceptedMs_ = 0;
    uint32_t lastDisplayMs_ = 0;
    bool hasAcceptedScan_ = false;
    bool hasDisplayUid_ = false;
    std::array<char, MAX_UID_BUFFER_LEN> lastAcceptedUid_{};
};

// -----------------------------------------------------------------------------
// 2. AntiFlappingMonitor
// -----------------------------------------------------------------------------
enum class AlarmPhase : uint8_t {
    IDLE = 0,
    WAIT_DISCONNECT_DELAY,
    PULSE_1_ON,
    PULSE_GAP_OFF,
    PULSE_2_ON,
    REST_SILENT
};

struct AntiFlappingConfig {
    uint8_t  failureThreshold     = 3;
    uint32_t wifiLostAlarmDelayMs = 10000UL;
    uint32_t pulse1OnMs           = 600UL;
    uint32_t pulseGapMs           = 30UL;
    uint32_t pulse2OnMs           = 600UL;
    uint32_t restMs               = 120000UL;
};

class AntiFlappingMonitor {
public:
    explicit AntiFlappingMonitor(const AntiFlappingConfig& cfg = AntiFlappingConfig{}) noexcept
        : cfg_(cfg) {}

    void recordServerSuccess() noexcept {
        consecutiveFailures_ = 0;
        serverOffline_ = false;
    }

    void recordServerFailure() noexcept {
        if (consecutiveFailures_ < 255) {
            ++consecutiveFailures_;
        }
        if (consecutiveFailures_ >= cfg_.failureThreshold) {
            serverOffline_ = true;
        }
    }

    bool isServerOffline() const noexcept { return serverOffline_; }
    bool isServerOnline() const noexcept { return !serverOffline_; }
    uint8_t consecutiveFailures() const noexcept { return consecutiveFailures_; }

    /**
     * @brief Non-blocking Wi-Fi disconnect alarm state machine.
     *
     * After 10s continuous disconnect, emits:
     *   600ms ON -> 30ms OFF -> 600ms ON -> 120s silent rest (repeating).
     *
     * @return true when the buzzer output should be driven HIGH/ON.
     */
    bool wifiLostAlarm(bool wifiConnected, uint32_t nowMs) noexcept {
        if (wifiConnected) {
            alarmPhase_ = AlarmPhase::IDLE;
            disconnectStartMs_ = 0;
            phaseStartMs_ = 0;
            buzzerActive_ = false;
            return false;
        }

        switch (alarmPhase_) {
            case AlarmPhase::IDLE:
                alarmPhase_ = AlarmPhase::WAIT_DISCONNECT_DELAY;
                disconnectStartMs_ = nowMs;
                phaseStartMs_ = nowMs;
                buzzerActive_ = false;
                break;

            case AlarmPhase::WAIT_DISCONNECT_DELAY:
                if (static_cast<uint32_t>(nowMs - disconnectStartMs_) >= cfg_.wifiLostAlarmDelayMs) {
                    alarmPhase_ = AlarmPhase::PULSE_1_ON;
                    phaseStartMs_ = nowMs;
                    buzzerActive_ = true;
                } else {
                    buzzerActive_ = false;
                }
                break;

            case AlarmPhase::PULSE_1_ON:
                if (static_cast<uint32_t>(nowMs - phaseStartMs_) >= cfg_.pulse1OnMs) {
                    alarmPhase_ = AlarmPhase::PULSE_GAP_OFF;
                    phaseStartMs_ = nowMs;
                    buzzerActive_ = false;
                } else {
                    buzzerActive_ = true;
                }
                break;

            case AlarmPhase::PULSE_GAP_OFF:
                if (static_cast<uint32_t>(nowMs - phaseStartMs_) >= cfg_.pulseGapMs) {
                    alarmPhase_ = AlarmPhase::PULSE_2_ON;
                    phaseStartMs_ = nowMs;
                    buzzerActive_ = true;
                } else {
                    buzzerActive_ = false;
                }
                break;

            case AlarmPhase::PULSE_2_ON:
                if (static_cast<uint32_t>(nowMs - phaseStartMs_) >= cfg_.pulse2OnMs) {
                    alarmPhase_ = AlarmPhase::REST_SILENT;
                    phaseStartMs_ = nowMs;
                    buzzerActive_ = false;
                } else {
                    buzzerActive_ = true;
                }
                break;

            case AlarmPhase::REST_SILENT:
                if (static_cast<uint32_t>(nowMs - phaseStartMs_) >= cfg_.restMs) {
                    alarmPhase_ = AlarmPhase::PULSE_1_ON;
                    phaseStartMs_ = nowMs;
                    buzzerActive_ = true;
                } else {
                    buzzerActive_ = false;
                }
                break;
        }

        return buzzerActive_;
    }

    AlarmPhase alarmPhase() const noexcept { return alarmPhase_; }
    bool isBuzzerActive() const noexcept { return buzzerActive_; }
    const AntiFlappingConfig& config() const noexcept { return cfg_; }

private:
    AntiFlappingConfig cfg_;
    uint8_t consecutiveFailures_ = 0;
    bool serverOffline_ = false;

    AlarmPhase alarmPhase_ = AlarmPhase::IDLE;
    uint32_t disconnectStartMs_ = 0;
    uint32_t phaseStartMs_ = 0;
    bool buzzerActive_ = false;
};

// -----------------------------------------------------------------------------
// 3. OfflineScanQueue (NVS-Friendly POD Ring Buffer)
// -----------------------------------------------------------------------------
struct QueuedScanRecord {
    std::array<char, MAX_UID_BUFFER_LEN> uid{};
    uint32_t epochSec = 0;
    uint32_t uptimeMs = 0;
    uint32_t seq      = 0;
    uint8_t  rtcValid = 0;
};

template <std::size_t Capacity = 64>
class OfflineScanQueue {
    static_assert(Capacity > 0, "OfflineScanQueue capacity must be > 0");

public:
    static constexpr uint32_t STORAGE_MAGIC = 0x52464944UL; // "RFID"

    struct StorageBlock {
        uint32_t magic = STORAGE_MAGIC;
        uint16_t head = 0;
        uint16_t tail = 0;
        uint16_t count = 0;
        uint32_t overflowCount = 0;
        uint32_t nextSeq = 1;
        std::array<QueuedScanRecord, Capacity> buffer{};
    };

    OfflineScanQueue() noexcept {
        clear();
    }

    void clear() noexcept {
        state_.magic = STORAGE_MAGIC;
        state_.head = 0;
        state_.tail = 0;
        state_.count = 0;
        state_.overflowCount = 0;
        state_.nextSeq = 1;
        for (auto& rec : state_.buffer) {
            rec = QueuedScanRecord{};
        }
    }

    bool enqueue(const char* uid, uint32_t epochSec, uint32_t uptimeMs, bool rtcValid) noexcept {
        QueuedScanRecord rec{};
        if (!detail::copyUidNormalized(uid, rec.uid)) {
            return false;
        }
        rec.epochSec = epochSec;
        rec.uptimeMs = uptimeMs;
        rec.seq = state_.nextSeq++;
        rec.rtcValid = rtcValid ? 1U : 0U;

        if (state_.count == Capacity) {
            // Ring wrap-around: drop oldest entry so newest production scan is never lost.
            state_.head = static_cast<uint16_t>((state_.head + 1U) % Capacity);
            ++state_.overflowCount;
        } else {
            ++state_.count;
        }

        state_.buffer[state_.tail] = rec;
        state_.tail = static_cast<uint16_t>((state_.tail + 1U) % Capacity);
        return true;
    }

    bool peek(QueuedScanRecord& out) const noexcept {
        if (state_.count == 0) {
            return false;
        }
        out = state_.buffer[state_.head];
        return true;
    }

    bool pop(QueuedScanRecord& out) noexcept {
        if (state_.count == 0) {
            return false;
        }
        out = state_.buffer[state_.head];
        state_.buffer[state_.head] = QueuedScanRecord{};
        state_.head = static_cast<uint16_t>((state_.head + 1U) % Capacity);
        --state_.count;
        return true;
    }

    /**
     * @brief Flushes queued records in strict FIFO order.
     *
     * Stops immediately if sendFn(rec) returns false so failed records remain at
     * the head of the queue for subsequent retry.
     */
    template <typename SenderFn>
    std::size_t flush(SenderFn&& sendFn, std::size_t maxBatch = Capacity) {
        std::size_t flushed = 0;
        QueuedScanRecord rec{};
        while (flushed < maxBatch && peek(rec)) {
            if (!sendFn(rec)) {
                break;
            }
            pop(rec);
            ++flushed;
        }
        return flushed;
    }

    bool empty() const noexcept { return state_.count == 0; }
    bool full() const noexcept { return state_.count == Capacity; }
    std::size_t size() const noexcept { return state_.count; }
    constexpr std::size_t capacity() const noexcept { return Capacity; }
    uint32_t overflowCount() const noexcept { return state_.overflowCount; }

    const StorageBlock& exportState() const noexcept { return state_; }

    bool importState(const StorageBlock& block) noexcept {
        if (block.magic != STORAGE_MAGIC ||
            block.head >= Capacity ||
            block.tail >= Capacity ||
            block.count > Capacity) {
            return false;
        }
        const std::size_t expectedTail = (static_cast<std::size_t>(block.head) + block.count) % Capacity;
        if (expectedTail != block.tail) {
            return false;
        }

        state_ = block;
        for (auto& rec : state_.buffer) {
            rec.uid[MAX_UID_BUFFER_LEN - 1] = '\0';
        }
        return true;
    }

private:
    StorageBlock state_{};
};

// -----------------------------------------------------------------------------
// 4. WatchdogKeeper (External 555 Hardware Watchdog)
// -----------------------------------------------------------------------------
struct WatchdogConfig {
    uint32_t cadenceMs      = 2000UL;
    uint32_t pulseWidthMs   = 10UL;
    uint32_t staleTimeoutMs = 5000UL;
};

class WatchdogKeeper {
public:
    explicit WatchdogKeeper(const WatchdogConfig& cfg = WatchdogConfig{},
                            uint32_t initMs = 0) noexcept
        : cfg_(cfg), lastPulseStartMs_(initMs), lastFeedMs_(initMs) {}

    void begin(uint32_t nowMs) noexcept {
        lastPulseStartMs_ = nowMs;
        lastFeedMs_ = nowMs;
        pulseActive_ = false;
        pulseCount_ = 0;
    }

    void feedLoop(uint32_t nowMs) noexcept {
        lastFeedMs_ = nowMs;
    }

    bool isStale(uint32_t nowMs) const noexcept {
        return static_cast<uint32_t>(nowMs - lastFeedMs_) >= cfg_.staleTimeoutMs;
    }

    /**
     * @brief Advances heartbeat pulse state machine.
     *
     * Emits a 10ms HIGH pulse every 2000ms while loop feed is healthy.
     * If feedLoop() has not been called for >= 5000ms, suppresses output so the
     * external 555 timer hardware-resets the MCU.
     *
     * @return true when GPIO heartbeat pin should be HIGH.
     */
    bool tick(uint32_t nowMs) noexcept {
        if (isStale(nowMs)) {
            pulseActive_ = false;
            return false;
        }

        if (pulseActive_) {
            if (static_cast<uint32_t>(nowMs - lastPulseStartMs_) >= cfg_.pulseWidthMs) {
                pulseActive_ = false;
            }
        } else {
            if (static_cast<uint32_t>(nowMs - lastPulseStartMs_) >= cfg_.cadenceMs) {
                pulseActive_ = true;
                lastPulseStartMs_ = nowMs;
                ++pulseCount_;
            }
        }

        return pulseActive_;
    }

    bool isPulseHigh() const noexcept { return pulseActive_; }
    uint32_t pulseCount() const noexcept { return pulseCount_; }
    uint32_t lastPulseStartMs() const noexcept { return lastPulseStartMs_; }
    uint32_t lastFeedMs() const noexcept { return lastFeedMs_; }
    const WatchdogConfig& config() const noexcept { return cfg_; }

private:
    WatchdogConfig cfg_;
    uint32_t lastPulseStartMs_ = 0;
    uint32_t lastFeedMs_ = 0;
    uint32_t pulseCount_ = 0;
    bool pulseActive_ = false;
};

} // namespace TerminalLogic

#endif // SMART_FACTORY_RFID_TERMINAL_LOGIC_H
