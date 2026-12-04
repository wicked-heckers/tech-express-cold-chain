#!/usr/bin/env python3
"""
Standalone 1-minute edge hardware telemetry simulator for TX-BPH-02.

Simulates an ESP32 + glycol-buffered payload core probe, evaporator air probe,
rear door probe, compressor CT clamp, door reed switch, 6-axis IMU, GPS, and
4G/2G/IN865-LoRa/Flash-Backfill link, feeding 1-minute packets into
POST /api/v1/telemetry/ingest (and optional MQTT).

Works on host Python 3.9+ using stdlib (urllib) with zero external dependencies,
or with httpx/aiomqtt when available.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
import json
import math
import time
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

SPEED_DELAY_SECONDS: dict[str, float] = {
    "1x": 60.0,
    "10x": 6.0,
    "60x": 1.0,
    "instant": 0.05,
}

CORRIDOR_WAYPOINTS = [
    (22.5448, 88.3665),  # Kolkata Park Circus
    (22.2500, 87.8500),  # Kharagpur NH-16
    (21.4942, 86.9336),  # Balasore
    (20.8500, 86.3400),  # Bhadrak
    (20.5140, 85.9180),  # Cuttack Manguli
]


def _http_json(url: str, method: str = "GET", payload: dict[str, Any] | None = None) -> dict[str, Any]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    req = Request(url, data=data, headers=headers, method=method)
    with urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode("utf-8"))


def ensure_shipment_exists(
    base_url: str,
    shipment_id: str,
    drug_id: str,
    lot_number: str | None = None,
) -> None:
    """Create the target shipment via /api/v1/shipments if it does not yet exist."""
    try:
        _http_json(f"{base_url.rstrip('/')}/api/v1/shipments/{shipment_id}/dashboard")
        return
    except HTTPError as exc:
        if exc.code != 404:
            raise
    payload = {
        "shipment_id": shipment_id,
        "lot_number": lot_number or f"LOT-{shipment_id}",
        "drug_id": drug_id,
        "origin_hub": "Kolkata CFA",
        "destination_hub": "Cuttack AHPGIC",
        "corridor_id": "NH-16",
        "packaging_tier": "VIP_PCM",
    }
    _http_json(f"{base_url.rstrip('/')}/api/v1/shipments", method="POST", payload=payload)
    print(f"[SIM] Created shipment {shipment_id} ({drug_id})")


def build_packet_for_tick(
    shipment_id: str,
    device_id: str,
    tick_idx: int,
    total_ticks: int,
    scenario: str,
    ts_utc: datetime,
) -> dict[str, Any]:
    """Generate a single realistic 1-minute hardware telemetry JSON payload."""
    progress = min(1.0, tick_idx / max(1, total_ticks - 1))
    wp_idx = min(len(CORRIDOR_WAYPOINTS) - 2, int(progress * (len(CORRIDOR_WAYPOINTS) - 1)))
    local_t = (progress * (len(CORRIDOR_WAYPOINTS) - 1)) - wp_idx
    lat0, lon0 = CORRIDOR_WAYPOINTS[wp_idx]
    lat1, lon1 = CORRIDOR_WAYPOINTS[wp_idx + 1]
    lat = round(lat0 + (lat1 - lat0) * local_t, 5)
    lon = round(lon0 + (lon1 - lon0) * local_t, 5)

    # Nominal baseline
    core_c = 4.6 + 0.15 * math.sin(tick_idx / 3.0)
    air_c = core_c - 0.6
    rear_c = core_c + 0.4
    ambient_c = 41.5 + 2.0 * math.sin(tick_idx / 5.0)
    ct_amps = 10.8
    door_open = False
    light_lux = 0.0
    peak_shock_g = 0.7
    rms_g = 0.22
    tilt_deg = 2.4
    speed_kmh = 46.0
    link_type = "LTE_CAT1"
    is_backfilled = False
    event_ts = ts_utc

    scen = scenario.lower()
    tor_step = tick_idx
    kill_step = tick_idx
    if scen == "all_scenarios":
        if 3 <= tick_idx <= 6:
            scen = "benign_door_open"
        elif 8 <= tick_idx <= 12:
            scen = "tor_burn"
            tor_step = tick_idx - 8
        elif 14 <= tick_idx <= 16:
            scen = "road_bump"
        elif 18 <= tick_idx <= 21:
            scen = "compressor_kill"
            kill_step = tick_idx - 18
        elif 23 <= tick_idx <= 25:
            scen = "freeze_trap"
        elif tick_idx == 27:
            scen = "flash_backfill"

    if scen == "benign_door_open":
        door_open = True
        light_lux = 360.0
        air_c = 15.2
        rear_c = 17.8
        core_c = 5.4
        speed_kmh = 0.0
    elif scen == "tor_burn":
        core_c = min(22.0, 11.8 + tor_step * 0.75)
        air_c = core_c + 2.2
        rear_c = core_c + 2.8
        link_type = "GSM_2G"
    elif scen == "compressor_kill":
        ct_amps = 0.0
        core_c = min(14.5, 6.4 + kill_step * 0.75)
        air_c = core_c + 3.4
        rear_c = core_c + 2.9
    elif scen == "freeze_trap":
        core_c = -2.5
        air_c = -4.2
        rear_c = -1.7
    elif scen == "road_bump":
        peak_shock_g = 6.2
        rms_g = 1.85
        tilt_deg = 48.0
        link_type = "LORA_IN865_RELAY"
    elif scen == "flash_backfill":
        is_backfilled = True
        link_type = "FLASH_BACKFILL"
        event_ts = ts_utc - timedelta(minutes=18, seconds=30)
        core_c = 10.2
        air_c = 12.1
        rear_c = 11.6

    return {
        "shipment_id": shipment_id,
        "device_id": device_id,
        "event_ts_utc": event_ts.isoformat(),
        "source_mode": "SIMULATOR",
        "is_backfilled": is_backfilled,
        "gps": {"lat": lat, "lon": lon, "speed_kmh": speed_kmh},
        "temps": {
            "evap_air_c": round(air_c, 2),
            "glycol_core_c": round(core_c, 2),
            "rear_door_c": round(rear_c, 2),
            "ambient_c": round(ambient_c, 2),
        },
        "electrical": {
            "ct_amps": ct_amps,
            "door_open": door_open,
            "light_lux": light_lux,
        },
        "imu": {
            "peak_shock_g": peak_shock_g,
            "vibration_rms_g": rms_g,
            "max_tilt_deg": tilt_deg,
        },
        "comms": {
            "link_type": link_type,
            "rssi_dbm": -78 if link_type == "LTE_CAT1" else -96,
            "flash_queue_depth": 4 if is_backfilled else 0,
        },
    }


def run_simulation(
    base_url: str,
    shipment_id: str,
    drug_id: str,
    scenario: str,
    speed: str,
    ticks: int,
    device_id: str = "GW-OD-402",
) -> list[dict[str, Any]]:
    """Stream `ticks` simulated 1-minute hardware packets into /api/v1/telemetry/ingest."""
    ensure_shipment_exists(base_url, shipment_id, drug_id)
    delay = SPEED_DELAY_SECONDS.get(speed, 1.0)
    ingest_url = f"{base_url.rstrip('/')}/api/v1/telemetry/ingest"

    now_utc = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    # In accelerated playback (10x/60x/instant), step forward up to now_utc so future clock-skew isn't tripped
    start_ts = now_utc if speed == "1x" else (now_utc - timedelta(minutes=ticks))
    results: list[dict[str, Any]] = []

    print(
        f"[SIM] Streaming {ticks} 1-minute ticks to {ingest_url} "
        f"(shipment={shipment_id}, scenario={scenario}, speed={speed})"
    )
    for idx in range(ticks):
        tick_ts = start_ts + timedelta(minutes=idx)
        pkt = build_packet_for_tick(
            shipment_id=shipment_id,
            device_id=device_id,
            tick_idx=idx,
            total_ticks=ticks,
            scenario=scenario,
            ts_utc=tick_ts,
        )
        try:
            resp = _http_json(ingest_url, method="POST", payload=pkt)
            results.append(resp)
            dup_note = " [DUP]" if resp.get("duplicate_ignored") else ""
            print(
                f"  tick {idx + 1:02d}/{ticks:02d} | {pkt['event_ts_utc'][11:19]}Z | "
                f"core={pkt['temps']['glycol_core_c']:+5.2f}C | "
                f"anomaly={resp.get('anomaly_type')}{dup_note} | "
                f"verdict={resp.get('usability_verdict')} | "
                f"TOR_left={resp.get('pct_remaining')}%"
            )
        except (HTTPError, URLError) as exc:
            print(f"  tick {idx + 1:02d}/{ticks:02d} | ERROR: {exc}")
        if idx < ticks - 1 and delay > 0:
            time.sleep(delay)

    return results


def main() -> None:
    parser = argparse.ArgumentParser(description="TX-BPH-02 1-Minute Hardware Telemetry Simulation Feeder")
    parser.add_argument("--base-url", default="http://localhost:8080", help="Backend API base URL")
    parser.add_argument("--shipment-id", default="SHIP-SIM-LIVE-01", help="Target shipment ID")
    parser.add_argument(
        "--drug",
        default="adalimumab",
        choices=[
            "trastuzumab",
            "adalimumab",
            "insulin_glargine",
            "bevacizumab",
            "rituximab",
            "pegfilgrastim",
        ],
        help="Biologic drug ID from drugs_catalog",
    )
    parser.add_argument(
        "--scenario",
        default="all_scenarios",
        choices=[
            "nominal",
            "tor_burn",
            "freeze_trap",
            "compressor_kill",
            "benign_door_open",
            "road_bump",
            "flash_backfill",
            "all_scenarios",
        ],
        help="Telemetry anomaly scenario to simulate",
    )
    parser.add_argument(
        "--speed",
        default="60x",
        choices=["1x", "10x", "60x", "instant"],
        help="Playback cadence (1x=60s, 10x=6s, 60x=1s, instant=0.05s)",
    )
    parser.add_argument("--ticks", type=int, default=30, help="Number of 1-minute packets to emit")
    parser.add_argument("--device-id", default="GW-OD-402", help="Edge gateway device ID")
    args = parser.parse_args()

    run_simulation(
        base_url=args.base_url,
        shipment_id=args.shipment_id,
        drug_id=args.drug,
        scenario=args.scenario,
        speed=args.speed,
        ticks=args.ticks,
        device_id=args.device_id,
    )


if __name__ == "__main__":
    main()
