#include <unity.h>

#include <cstring>
#include <string>
#include <vector>

#include "TerminalLogic.h"

using namespace TerminalLogic;

void setUp() {}
void tearDown() {}

// -----------------------------------------------------------------------------
// 1. Boot Stabilization Window (3500ms)
// -----------------------------------------------------------------------------
void test_boot_stabilization_window() {
    ScanDebouncer debouncer;
    debouncer.begin(100);

    TEST_ASSERT_FALSE(debouncer.isBootStabilized(100));
    TEST_ASSERT_FALSE(debouncer.isBootStabilized(3599));

    auto d0 = debouncer.evaluateAndAccept("04A1B2C3", 100);
    TEST_ASSERT_FALSE(d0.accepted);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(ScanRejectReason::BOOT_STABILIZING),
                            static_cast<uint8_t>(d0.reason));

    auto d1 = debouncer.evaluateAndAccept("04A1B2C3", 3599);
    TEST_ASSERT_FALSE(d1.accepted);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(ScanRejectReason::BOOT_STABILIZING),
                            static_cast<uint8_t>(d1.reason));

    TEST_ASSERT_TRUE(debouncer.isBootStabilized(3600));
    auto d2 = debouncer.evaluateAndAccept("04A1B2C3", 3600);
    TEST_ASSERT_TRUE(d2.accepted);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(ScanRejectReason::ACCEPTED),
                            static_cast<uint8_t>(d2.reason));
}

// -----------------------------------------------------------------------------
// 2. Inter-Scan Cooldown (800ms) & Same-UID Hold Suppression (3000ms)
// -----------------------------------------------------------------------------
void test_inter_scan_cooldown_and_same_uid_hold() {
    ScanDebouncer debouncer;
    debouncer.begin(0);

    // Reject empty / null UIDs
    TEST_ASSERT_FALSE(debouncer.evaluateAndAccept(nullptr, 4000).accepted);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(ScanRejectReason::EMPTY_UID),
                            static_cast<uint8_t>(debouncer.evaluateAndAccept("", 4000).reason));

    // Accept initial scan (lowercase normalized to uppercase)
    auto d1 = debouncer.evaluateAndAccept("04a1b2c3", 4000);
    TEST_ASSERT_TRUE(d1.accepted);
    TEST_ASSERT_EQUAL_STRING("04A1B2C3", debouncer.activeDisplayUid(4000));

    // Distinct UID within 800ms cooldown -> rejected
    auto d2 = debouncer.evaluateAndAccept("DEADBEEF", 4400);
    TEST_ASSERT_FALSE(d2.accepted);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(ScanRejectReason::INTER_SCAN_COOLDOWN),
                            static_cast<uint8_t>(d2.reason));

    auto d3 = debouncer.evaluateAndAccept("DEADBEEF", 4799);
    TEST_ASSERT_FALSE(d3.accepted);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(ScanRejectReason::INTER_SCAN_COOLDOWN),
                            static_cast<uint8_t>(d3.reason));

    // Same UID within 800ms -> rejected by inter-scan cooldown
    auto d4 = debouncer.evaluateAndAccept("04A1B2C3", 4799);
    TEST_ASSERT_FALSE(d4.accepted);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(ScanRejectReason::INTER_SCAN_COOLDOWN),
                            static_cast<uint8_t>(d4.reason));

    // Same UID after 800ms but < 3000ms -> rejected by same-UID hold suppression
    auto d5 = debouncer.evaluateAndAccept("04A1B2C3", 4800);
    TEST_ASSERT_FALSE(d5.accepted);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(ScanRejectReason::SAME_UID_HOLD),
                            static_cast<uint8_t>(d5.reason));

    auto d6 = debouncer.evaluateAndAccept("04a1b2c3", 6999);
    TEST_ASSERT_FALSE(d6.accepted);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(ScanRejectReason::SAME_UID_HOLD),
                            static_cast<uint8_t>(d6.reason));

    // Same UID at exactly 3000ms -> accepted
    auto d7 = debouncer.evaluateAndAccept("04A1B2C3", 7000);
    TEST_ASSERT_TRUE(d7.accepted);

    // Distinct UID after 800ms cooldown -> accepted
    auto d8 = debouncer.evaluateAndAccept("CAFEBABE", 7800);
    TEST_ASSERT_TRUE(d8.accepted);
    TEST_ASSERT_EQUAL_STRING("CAFEBABE", debouncer.activeDisplayUid(7800));
}

// -----------------------------------------------------------------------------
// 3. Display UID Expiration (60s)
// -----------------------------------------------------------------------------
void test_display_uid_expiration_60s() {
    ScanDebouncer debouncer;
    debouncer.begin(0);

    TEST_ASSERT_FALSE(debouncer.isDisplayUidActive(5000));
    TEST_ASSERT_EQUAL_STRING("", debouncer.activeDisplayUid(5000));

    TEST_ASSERT_TRUE(debouncer.evaluateAndAccept("11223344", 5000).accepted);
    TEST_ASSERT_TRUE(debouncer.isDisplayUidActive(5000));
    TEST_ASSERT_TRUE(debouncer.isDisplayUidActive(64999));
    TEST_ASSERT_EQUAL_STRING("11223344", debouncer.activeDisplayUid(64999));
    TEST_ASSERT_FALSE(debouncer.tickDisplayExpiration(64999));

    // At 5000 + 60000 = 65000ms, display UID expires
    TEST_ASSERT_FALSE(debouncer.isDisplayUidActive(65000));
    TEST_ASSERT_EQUAL_STRING("", debouncer.activeDisplayUid(65000));
    TEST_ASSERT_TRUE(debouncer.tickDisplayExpiration(65000));
    // Transition fires once
    TEST_ASSERT_FALSE(debouncer.tickDisplayExpiration(65001));
}

// -----------------------------------------------------------------------------
// 4. Anti-Flapping 3-Failure Server Offline Threshold
// -----------------------------------------------------------------------------
void test_anti_flapping_three_failure_threshold() {
    AntiFlappingMonitor monitor;

    TEST_ASSERT_FALSE(monitor.isServerOffline());
    TEST_ASSERT_TRUE(monitor.isServerOnline());
    TEST_ASSERT_EQUAL_UINT8(0, monitor.consecutiveFailures());

    monitor.recordServerFailure();
    TEST_ASSERT_EQUAL_UINT8(1, monitor.consecutiveFailures());
    TEST_ASSERT_FALSE(monitor.isServerOffline());

    monitor.recordServerFailure();
    TEST_ASSERT_EQUAL_UINT8(2, monitor.consecutiveFailures());
    TEST_ASSERT_FALSE(monitor.isServerOffline());

    // Success resets consecutive failure counter before reaching threshold
    monitor.recordServerSuccess();
    TEST_ASSERT_EQUAL_UINT8(0, monitor.consecutiveFailures());
    TEST_ASSERT_FALSE(monitor.isServerOffline());

    monitor.recordServerFailure();
    monitor.recordServerFailure();
    TEST_ASSERT_FALSE(monitor.isServerOffline());

    // 3rd consecutive failure latches server offline
    monitor.recordServerFailure();
    TEST_ASSERT_EQUAL_UINT8(3, monitor.consecutiveFailures());
    TEST_ASSERT_TRUE(monitor.isServerOffline());
    TEST_ASSERT_FALSE(monitor.isServerOnline());

    // Recovery on success
    monitor.recordServerSuccess();
    TEST_ASSERT_EQUAL_UINT8(0, monitor.consecutiveFailures());
    TEST_ASSERT_FALSE(monitor.isServerOffline());
}

// -----------------------------------------------------------------------------
// 5. Wi-Fi Lost Alarm Cadence (10s delay -> 600ms ON / 30ms OFF / 600ms ON / 120s rest)
// -----------------------------------------------------------------------------
void test_wifi_lost_alarm_10s_delay_and_cadence() {
    AntiFlappingMonitor monitor;

    TEST_ASSERT_FALSE(monitor.wifiLostAlarm(true, 0));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AlarmPhase::IDLE),
                            static_cast<uint8_t>(monitor.alarmPhase()));

    // Disconnect at t = 1000ms
    TEST_ASSERT_FALSE(monitor.wifiLostAlarm(false, 1000));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AlarmPhase::WAIT_DISCONNECT_DELAY),
                            static_cast<uint8_t>(monitor.alarmPhase()));

    // Still silent at t = 10999ms (9999ms disconnected)
    TEST_ASSERT_FALSE(monitor.wifiLostAlarm(false, 10999));

    // At t = 11000ms (10000ms disconnected) -> PULSE_1_ON (600ms)
    TEST_ASSERT_TRUE(monitor.wifiLostAlarm(false, 11000));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AlarmPhase::PULSE_1_ON),
                            static_cast<uint8_t>(monitor.alarmPhase()));
    TEST_ASSERT_TRUE(monitor.wifiLostAlarm(false, 11599));

    // At t = 11600ms -> PULSE_GAP_OFF (30ms)
    TEST_ASSERT_FALSE(monitor.wifiLostAlarm(false, 11600));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AlarmPhase::PULSE_GAP_OFF),
                            static_cast<uint8_t>(monitor.alarmPhase()));
    TEST_ASSERT_FALSE(monitor.wifiLostAlarm(false, 11629));

    // At t = 11630ms -> PULSE_2_ON (600ms)
    TEST_ASSERT_TRUE(monitor.wifiLostAlarm(false, 11630));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AlarmPhase::PULSE_2_ON),
                            static_cast<uint8_t>(monitor.alarmPhase()));
    TEST_ASSERT_TRUE(monitor.wifiLostAlarm(false, 12229));

    // At t = 12230ms -> REST_SILENT (120000ms)
    TEST_ASSERT_FALSE(monitor.wifiLostAlarm(false, 12230));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AlarmPhase::REST_SILENT),
                            static_cast<uint8_t>(monitor.alarmPhase()));
    TEST_ASSERT_FALSE(monitor.wifiLostAlarm(false, 132229));

    // At t = 132230ms (120s rest elapsed) -> repeats PULSE_1_ON
    TEST_ASSERT_TRUE(monitor.wifiLostAlarm(false, 132230));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AlarmPhase::PULSE_1_ON),
                            static_cast<uint8_t>(monitor.alarmPhase()));

    // Wi-Fi reconnect resets alarm immediately
    TEST_ASSERT_FALSE(monitor.wifiLostAlarm(true, 132300));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(AlarmPhase::IDLE),
                            static_cast<uint8_t>(monitor.alarmPhase()));

    // Subsequent disconnect waits full 10s again
    TEST_ASSERT_FALSE(monitor.wifiLostAlarm(false, 140000));
    TEST_ASSERT_FALSE(monitor.wifiLostAlarm(false, 149999));
    TEST_ASSERT_TRUE(monitor.wifiLostAlarm(false, 150000));
}

// -----------------------------------------------------------------------------
// 6. Offline Ring Buffer FIFO & Partial Flush Recovery
// -----------------------------------------------------------------------------
void test_offline_ring_buffer_fifo_and_partial_flush() {
    OfflineScanQueue<8> queue;

    TEST_ASSERT_TRUE(queue.empty());
    TEST_ASSERT_FALSE(queue.enqueue("", 1710000000U, 4000U, true));

    TEST_ASSERT_TRUE(queue.enqueue("uid_01", 1710000001U, 4100U, true));
    TEST_ASSERT_TRUE(queue.enqueue("uid_02", 1710000002U, 4200U, true));
    TEST_ASSERT_TRUE(queue.enqueue("uid_03", 1710000003U, 4300U, false));
    TEST_ASSERT_EQUAL_UINT32(3U, static_cast<uint32_t>(queue.size()));

    // Simulate server failure on 2nd record: UID_01 flushed, UID_02 kept at head
    std::vector<std::string> sent;
    const std::size_t firstBatch = queue.flush([&](const QueuedScanRecord& rec) -> bool {
        if (std::strcmp(rec.uid.data(), "UID_02") == 0) {
            return false;
        }
        sent.emplace_back(rec.uid.data());
        return true;
    });

    TEST_ASSERT_EQUAL_UINT32(1U, static_cast<uint32_t>(firstBatch));
    TEST_ASSERT_EQUAL_UINT32(2U, static_cast<uint32_t>(queue.size()));

    QueuedScanRecord head{};
    TEST_ASSERT_TRUE(queue.peek(head));
    TEST_ASSERT_EQUAL_STRING("UID_02", head.uid.data());

    // Reconnect succeeds -> flushes remaining FIFO order
    const std::size_t secondBatch = queue.flush([&](const QueuedScanRecord& rec) -> bool {
        sent.emplace_back(rec.uid.data());
        return true;
    });

    TEST_ASSERT_EQUAL_UINT32(2U, static_cast<uint32_t>(secondBatch));
    TEST_ASSERT_TRUE(queue.empty());
    TEST_ASSERT_EQUAL_UINT32(3U, static_cast<uint32_t>(sent.size()));
    TEST_ASSERT_EQUAL_STRING("UID_01", sent[0].c_str());
    TEST_ASSERT_EQUAL_STRING("UID_02", sent[1].c_str());
    TEST_ASSERT_EQUAL_STRING("UID_03", sent[2].c_str());
}

// -----------------------------------------------------------------------------
// 7. Offline Ring Buffer Wrap-Around & NVS StorageBlock Round-Trip
// -----------------------------------------------------------------------------
void test_offline_ring_buffer_wrap_around_and_nvs_roundtrip() {
    OfflineScanQueue<4> queue;

    TEST_ASSERT_TRUE(queue.enqueue("TAG_A", 1710000010U, 1000U, true));
    TEST_ASSERT_TRUE(queue.enqueue("TAG_B", 1710000020U, 2000U, true));
    TEST_ASSERT_TRUE(queue.enqueue("TAG_C", 1710000030U, 3000U, true));
    TEST_ASSERT_TRUE(queue.enqueue("TAG_D", 1710000040U, 4000U, true));
    TEST_ASSERT_TRUE(queue.full());
    TEST_ASSERT_EQUAL_UINT32(0U, queue.overflowCount());

    // Overwrite oldest two entries (TAG_A, TAG_B)
    TEST_ASSERT_TRUE(queue.enqueue("TAG_E", 1710000050U, 5000U, true));
    TEST_ASSERT_TRUE(queue.enqueue("TAG_F", 1710000060U, 6000U, true));
    TEST_ASSERT_EQUAL_UINT32(4U, static_cast<uint32_t>(queue.size()));
    TEST_ASSERT_EQUAL_UINT32(2U, queue.overflowCount());

    // Export and import into fresh instance (NVS blob round-trip)
    const auto snapshot = queue.exportState();

    auto corrupted = snapshot;
    corrupted.magic = 0xDEADBEEFUL;
    OfflineScanQueue<4> restored;
    TEST_ASSERT_FALSE(restored.importState(corrupted));
    TEST_ASSERT_TRUE(restored.importState(snapshot));

    std::vector<std::string> flushedUids;
    const std::size_t flushed = restored.flush([&](const QueuedScanRecord& rec) -> bool {
        flushedUids.emplace_back(rec.uid.data());
        return true;
    });

    TEST_ASSERT_EQUAL_UINT32(4U, static_cast<uint32_t>(flushed));
    TEST_ASSERT_TRUE(restored.empty());
    TEST_ASSERT_EQUAL_STRING("TAG_C", flushedUids[0].c_str());
    TEST_ASSERT_EQUAL_STRING("TAG_D", flushedUids[1].c_str());
    TEST_ASSERT_EQUAL_STRING("TAG_E", flushedUids[2].c_str());
    TEST_ASSERT_EQUAL_STRING("TAG_F", flushedUids[3].c_str());
}

// -----------------------------------------------------------------------------
// 8. WatchdogKeeper 2000ms/10ms Cadence & 5000ms Stale Detection
// -----------------------------------------------------------------------------
void test_watchdog_keeper_cadence_and_stale_detection() {
    WatchdogKeeper wdt;
    wdt.begin(0);

    wdt.feedLoop(1000);
    TEST_ASSERT_FALSE(wdt.tick(1999));
    TEST_ASSERT_EQUAL_UINT32(0U, wdt.pulseCount());

    // 2000ms cadence triggers 10ms pulse
    wdt.feedLoop(2000);
    TEST_ASSERT_TRUE(wdt.tick(2000));
    TEST_ASSERT_EQUAL_UINT32(1U, wdt.pulseCount());
    TEST_ASSERT_TRUE(wdt.tick(2009));
    TEST_ASSERT_FALSE(wdt.tick(2010));

    // Second pulse at 4000ms
    wdt.feedLoop(3500);
    TEST_ASSERT_TRUE(wdt.tick(4000));
    TEST_ASSERT_EQUAL_UINT32(2U, wdt.pulseCount());
    TEST_ASSERT_FALSE(wdt.tick(4010));

    // Simulate main loop hang after last feed at 3500ms -> stale at 8500ms (5000ms elapsed)
    TEST_ASSERT_FALSE(wdt.isStale(8499));
    TEST_ASSERT_TRUE(wdt.isStale(8500));
    TEST_ASSERT_FALSE(wdt.tick(8500));
    // Pulse count must not increment while stale (allows 555 hardware reset)
    TEST_ASSERT_EQUAL_UINT32(2U, wdt.pulseCount());
}

// -----------------------------------------------------------------------------
// 9. DS3231 RTC Year Guard & uint32_t Rollover Safety
// -----------------------------------------------------------------------------
void test_rtc_year_guard_and_timer_rollover() {
    TEST_ASSERT_FALSE(isRtcYearValid(2000));
    TEST_ASSERT_FALSE(isRtcYearValid(2023));
    TEST_ASSERT_TRUE(isRtcYearValid(2024));
    TEST_ASSERT_TRUE(isRtcYearValid(2026));
    TEST_ASSERT_FALSE(isRtcYearValid(2100));

    // Test uint32_t millis() wrap-around across 0xFFFFFFFF -> 0
    ScanDebouncer debouncer;
    const uint32_t nearMax = 0xFFFFFF00UL;
    debouncer.begin(nearMax);

    // 256 + 3244 = 3500ms -> wraps past 0 to 3244 - 1? Wait: 0xFFFFFFFF - 0xFFFFFF00 + 1 = 256ms.
    // Remaining to 3500ms = 3244ms -> nowMs = 3244.
    TEST_ASSERT_FALSE(debouncer.isBootStabilized(3243UL));
    TEST_ASSERT_TRUE(debouncer.isBootStabilized(3244UL));
    TEST_ASSERT_TRUE(debouncer.evaluateAndAccept("AA11BB22", 3244UL).accepted);
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_boot_stabilization_window);
    RUN_TEST(test_inter_scan_cooldown_and_same_uid_hold);
    RUN_TEST(test_display_uid_expiration_60s);
    RUN_TEST(test_anti_flapping_three_failure_threshold);
    RUN_TEST(test_wifi_lost_alarm_10s_delay_and_cadence);
    RUN_TEST(test_offline_ring_buffer_fifo_and_partial_flush);
    RUN_TEST(test_offline_ring_buffer_wrap_around_and_nvs_roundtrip);
    RUN_TEST(test_watchdog_keeper_cadence_and_stale_detection);
    RUN_TEST(test_rtc_year_guard_and_timer_rollover);
    return UNITY_END();
}
