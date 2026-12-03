# Changes to Be Made in `hardarduino/esp1probe`

Target file: `hardarduino/esp1probe` (Node 1: `TX-BPH-02-CARGO` ESP32 firmware)

---

## 1. Fix BLE MTU Truncation (Critical)
- **Current issue:** Default BLE ATT MTU is 23 bytes (20-byte payload limit), while Node 1's JSON payload (`{"seq":1,"air":4.25,"core":3.8,"ldr":0,"lite":0}`) is ~48 bytes. `pTelemetryChar->notify()` can truncate the JSON string.
- **Change:** Add `BLEDevice::setMTU(128);` in `setup()` after `BLEDevice::init("TX-BPH-02-CARGO");` (and ensure Node 2 BLE client requests MTU >= 128).

## 2. Remove Silent Probe-Failure Masking (Lines 98–108)
- **Current issue:**
  - If `count < 2` (`!twoProbesFound`), `t1 = t0` silently clones the single probe into both `air` and `core`.
  - Lines 105–108 copy the surviving probe's temperature into the failed probe when one disconnects (`< -55.0f`):
    ```cpp
    if (airTempC < -55.0f && coreTempC > -55.0f) airTempC = coreTempC;
    if (coreTempC < -55.0f && airTempC > -55.0f) coreTempC = airTempC;
    ```
  - This hides `SENSOR_FAULT` (`<= -50.0°C`) from `rule_engine.py` and hides `air` vs `core` deltas from the Physics ODE and `PROBE_GAMING` classifier.
- **Change:**
  - Remove lines 105–108.
  - If `count < 2`, log an error and send `-127.0f` for the missing probe instead of cloning `t0`.
  - Guard against `isnan(airTempC)` / `isnan(coreTempC)` by replacing `NaN` with `-127.0f` before `ArduinoJson` serialization so `null` is never emitted.

## 3. Filter DS18B20 `85.0°C` Power-On Reset Glitch
- **Current issue:** A `DS18B20` returns `85.0°C` if read before its first temperature conversion finishes.
- **Change:** If `t0 == 85.0f` or `t1 == 85.0f`, re-request conversion once (or skip that sample on startup) so a power-on glitch does not trigger a false thermal excursion or TOR deduction.

## 4. Debounce `HW-072` LDR Input (Lines 111–112)
- **Current issue:** `digitalRead(LDR_PIN)` takes a single instantaneous read every 2 seconds, which can glitch on electrical noise.
- **Change:** Take a 3-sample majority vote (e.g., 3 reads spaced `5 ms` apart) for `ldrRaw` to prevent false `LIGHT_TAMPER` / `TAMPER_OR_REED_BYPASS` alerts.

## 5. Align 2-Second Cadence with Backend
- **Note:** `SAMPLE_INTERVAL_MS = 2000` (`2s` cadence) is good and matches the spec. Pair this with lowering the backend's `0.05 min` (`3s`) `dt_min` floor in `tx-bph-02-backend/main.py` and `rule_engine.py` to `1/60 min` (`1s`) so TOR deductions match the actual `2s` cadence.
