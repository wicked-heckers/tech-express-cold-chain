"""FastAPI production backend, 4-stage pipeline orchestrator, and WebSocket broadcaster."""

from __future__ import annotations

import asyncio
import hashlib
import json
import secrets
import time
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal

import httpx
import math
from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select, text

from aci_margin import MondrianACI
from api_frontend import router as frontend_api_router
from api_v1 import router as v1_router, seed_v1_demo_shipments, v1_simulator_loop
from batch_scanner import scanner_router
from config import get_settings
from database import (
    acquire_batch_lock,
    alerts_log,
    create_dedup_alert,
    get_active_alerts,
    get_batch_manifest,
    get_batch_status,
    get_batch_telemetry_rows,
    get_last_telemetry_point,
    get_latest_qp_signoff,
    get_predecessor_telemetry_point,
    get_session,
    get_telemetry_by_idempotency_key,
    init_db,
    insert_telemetry_record,
    query_gdp_rescue_nodes,
    record_qp_signoff,
    register_batch_manifest,
    reset_batch_data,
    resolve_alert,
    telemetry_logs,
    upsert_batch_status,
    verify_hash_chain,
)
from ml_residual import FrozenResidualPredictor
from physics_rta import estimate_vehicle_moving, haversine_km, run_stage1_physics
from redis_store import RedisStore, WS_CHANNEL
from rule_engine import (
    build_multilingual_alert,
    compute_time_weighted_mkt,
    compute_usp_mkt,
    evaluate_batch_state,
    get_molecule_profile,
)
import weather_service

BASE_DIR = Path(__file__).resolve().parent
WEATHER_CACHE_PATH = BASE_DIR / "data" / "nh16_weather_cache.json"
UI_HTML_PATH = BASE_DIR / "static" / "index.html"
VALID_PACKAGING_TIERS = {"EPS_GEL", "VIP_PCM", "ACTIVE_REEFER"}

# Runtime singletons
ml_predictor = FrozenResidualPredictor()
aci_engine = MondrianACI()
redis_store = RedisStore()
demo_ambient_override_c: float | None = None
replay_mode_override: bool | None = None
bench_demo_mode: bool = False


def get_replay_mode() -> bool:
    """Resolve active REPLAY_MODE (runtime toggle or config setting)."""
    return get_settings().replay_mode if replay_mode_override is None else replay_mode_override


def set_replay_mode(enabled: bool | None) -> bool:
    """Set or reset runtime REPLAY_MODE override."""
    global replay_mode_override
    replay_mode_override = enabled
    return get_replay_mode()


class ConnectionManager:
    """Manages active WebSocket dashboard subscribers."""

    def __init__(self) -> None:
        self.active_connections: list[WebSocket] = []

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket) -> None:
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def broadcast_local(self, message: dict[str, Any]) -> None:
        conns = list(self.active_connections)
        if not conns:
            return
        results = await asyncio.gather(
            *(asyncio.wait_for(c.send_json(message), timeout=2.0) for c in conns),
            return_exceptions=True,
        )
        for conn, res in zip(conns, results):
            if isinstance(res, Exception):
                self.disconnect(conn)


ws_manager = ConnectionManager()


async def _redis_ws_listener() -> None:
    """Background task forwarding Redis Pub/Sub events to local WebSocket clients with auto-reconnect."""
    while True:
        pubsub = None
        client = None
        try:
            client = await redis_store.get_async_client()
            if not client:
                await asyncio.sleep(3.0)
                continue
            pubsub = client.pubsub()
            await pubsub.subscribe(WS_CHANNEL)
            async for msg in pubsub.listen():
                if msg.get("type") == "message":
                    payload = json.loads(msg["data"])
                    await ws_manager.broadcast_local(payload)
        except asyncio.CancelledError:
            raise
        except Exception:
            redis_store._async_client = None
            await asyncio.sleep(2.0)
        finally:
            if pubsub is not None:
                try:
                    await pubsub.close()
                except Exception:
                    pass


_main_loop: asyncio.AbstractEventLoop | None = None


async def _publish_ws(message: dict[str, Any]) -> None:
    """Publish via Redis Pub/Sub when available, otherwise broadcast locally."""
    published = await redis_store.publish_ws_event(message)
    if not published:
        await ws_manager.broadcast_local(message)


def publish_ws_sync(message: dict[str, Any]) -> None:
    """Best-effort bridge allowing sync /api/* handlers to fan out WS events."""
    if _main_loop is not None and _main_loop.is_running():
        asyncio.run_coroutine_threadsafe(_publish_ws(message), _main_loop)


_UNSAFE_DEFAULT_KEYS = {"", "tx-bph-02-dev-key", "tx-bph-02-qa-dev-key", "change-me-in-production"}


def validate_production_config(cfg: Any) -> None:
    """Fail closed at startup if ENV=production uses default secrets or wildcard CORS."""
    if cfg.env.lower() != "production":
        return
    if cfg.device_api_key.strip() in _UNSAFE_DEFAULT_KEYS:
        raise RuntimeError("Unsafe DEVICE_API_KEY in ENV=production; set a strong secret.")
    if cfg.qa_api_key.strip() in _UNSAFE_DEFAULT_KEYS:
        raise RuntimeError("Unsafe QA_API_KEY in ENV=production; set a strong secret.")
    origins = [o.strip() for o in cfg.cors_allow_origins.split(",") if o.strip()]
    if not origins or "*" in origins:
        raise RuntimeError("Unsafe CORS_ALLOW_ORIGINS='*' in ENV=production; specify explicit origins.")
    if cfg.allow_demo_endpoints:
        raise RuntimeError("ALLOW_DEMO_ENDPOINTS=true is forbidden in ENV=production; set ALLOW_DEMO_ENDPOINTS=false.")


def _build_cors_options(raw_origins: str) -> dict[str, Any]:
    """Build CORS options without pairing wildcard origins with allow_credentials=True."""
    origins = [o.strip() for o in raw_origins.split(",") if o.strip()] or ["*"]
    is_wildcard = "*" in origins
    return {
        "allow_origins": origins,
        "allow_credentials": not is_wildcard,
        "allow_methods": ["GET", "POST", "OPTIONS"],
        "allow_headers": ["Content-Type", "X-Device-Key", "X-QA-Key"],
        "expose_headers": ["X-Audit-SHA256", "Content-Disposition"],
    }


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Initialize DB, verify frozen ML SHA-256, and start Redis WS, Dead-Reckoning & MQTT loops."""
    from mqtt_worker import mqtt_listener_loop
    from watchdog import watchdog_loop

    global _main_loop
    _main_loop = asyncio.get_running_loop()
    validate_production_config(get_settings())
    init_db()
    seed_v1_demo_shipments()
    ml_predictor.load_and_verify()
    redis_store.connect_sync()
    redis_store.load_aci_state(aci_engine)
    tasks = [
        asyncio.create_task(_redis_ws_listener()),
        asyncio.create_task(watchdog_loop(interval_sec=60.0, silence_threshold_min=15.0)),
        asyncio.create_task(mqtt_listener_loop()),
        asyncio.create_task(v1_simulator_loop()),
    ]
    try:
        yield
    finally:
        for task in tasks:
            task.cancel()
        for task in tasks:
            try:
                await task
            except asyncio.CancelledError:
                pass


settings = get_settings()
app = FastAPI(
    title="TX-BPH-02 Cold-Chain Production Backend",
    version="2.0.0",
    description="4-Stage Grey-Box Physics, Frozen ML, Mondrian ACI, PostgreSQL/Redis & ALCOA+ GxP",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    **_build_cors_options(settings.cors_allow_origins),
)


def _sanitize_validation_obj(obj: Any) -> Any:
    if isinstance(obj, float) and not math.isfinite(obj):
        return str(obj)
    if isinstance(obj, dict):
        return {k: _sanitize_validation_obj(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_sanitize_validation_obj(v) for v in obj]
    return obj


@app.exception_handler(RequestValidationError)
async def _safe_validation_exception_handler(
    _request: Request, exc: RequestValidationError
) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content={"detail": jsonable_encoder(_sanitize_validation_obj(exc.errors()))},
    )


def _keys_match(provided: str | None, expected: str) -> bool:
    """Constant-time comparison for API keys."""
    return bool(provided) and bool(expected) and secrets.compare_digest(provided, expected)


def verify_device_key(x_device_key: str | None = Header(default=None)) -> None:
    """Enforce X-Device-Key on telemetry ingestion in production."""
    cur = get_settings()
    if cur.env.lower() == "production" and not _keys_match(x_device_key, cur.device_api_key):
        raise HTTPException(status_code=401, detail="Invalid or missing X-Device-Key.")


def verify_qa_key(x_qa_key: str | None = Header(default=None)) -> None:
    """Enforce X-QA-Key on QA dossier, manifest, and pre-dispatch endpoints in production."""
    cur = get_settings()
    if cur.env.lower() == "production" and not _keys_match(x_qa_key, cur.qa_api_key):
        raise HTTPException(status_code=401, detail="Invalid or missing X-QA-Key.")


app.include_router(frontend_api_router, dependencies=[Depends(verify_qa_key)])
app.include_router(v1_router)
app.include_router(scanner_router)


class TelemetryPacket(BaseModel):
    """Exact Edge-to-Backend JSON telemetry contract."""

    batch_id: str = Field(..., min_length=1, max_length=64, pattern=r"^[A-Za-z0-9._-]+$", examples=["KOL-CTC-001"])
    timestamp: str = Field(..., max_length=64, examples=["2026-04-22T14:30:05Z"])
    air_temp: float = Field(..., gt=-200.0, le=120.0, allow_inf_nan=False)
    core_temp: float = Field(..., gt=-200.0, le=120.0, allow_inf_nan=False)
    fan_amps: float = Field(..., ge=0.0, le=100.0, allow_inf_nan=False)
    door_open: int = Field(..., ge=0, le=1)
    light_exposed: int = Field(..., ge=0, le=1)
    lat: float = Field(..., ge=-90.0, le=90.0, allow_inf_nan=False)
    lon: float = Field(..., ge=-180.0, le=180.0, allow_inf_nan=False)
    is_offline_sync: bool = False
    drug_name: str = Field("Trastuzumab", max_length=64)
    packaging_tier: Literal["EPS_GEL", "VIP_PCM", "ACTIVE_REEFER"] = "ACTIVE_REEFER"
    ambient_temp_c: float | None = Field(default=None, gt=-80.0, le=80.0, allow_inf_nan=False)
    solar_w_m2: float | None = Field(default=None, ge=0.0, le=2000.0, allow_inf_nan=False)
    device_id: str = Field("EDGE-01", max_length=64)
    idempotency_key: str | None = Field(default=None, max_length=128)
    rear_temp: float | None = Field(default=None, gt=-200.0, le=120.0, allow_inf_nan=False)
    shock_g: float = Field(0.0, ge=0.0, le=50.0, allow_inf_nan=False)
    light_lux: float = Field(0.0, ge=0.0, le=200000.0, allow_inf_nan=False)
    source_mode: str = Field("HTTP_LIVE", max_length=32)

    @field_validator("drug_name")
    @classmethod
    def _validate_drug_name(cls, v: str) -> str:
        return get_molecule_profile(v).name

    @field_validator("timestamp")
    @classmethod
    def _validate_timestamp(cls, v: str) -> str:
        _parse_iso_ts(v)
        return v


class Node2TelemetryPacket(BaseModel):
    """Flexible Node 2 / ESP32 gateway telemetry payload normalized to TelemetryPacket."""

    batch_id: str = Field(..., min_length=1, max_length=64, pattern=r"^[A-Za-z0-9._-]+$")
    device_id: str = Field(default="TX-BPH-02-GATEWAY", max_length=64)
    seq: int | None = Field(default=None, ge=0)
    timestamp: str | None = Field(default=None, max_length=64)
    timestamp_ms: int | None = Field(default=None, ge=0)

    air_temp: float | None = Field(default=None, gt=-200.0, le=120.0, allow_inf_nan=False)
    air_temp_c: float | None = Field(default=None, gt=-200.0, le=120.0, allow_inf_nan=False)
    core_temp: float | None = Field(default=None, gt=-200.0, le=120.0, allow_inf_nan=False)
    core_temp_c: float | None = Field(default=None, gt=-200.0, le=120.0, allow_inf_nan=False)

    fan_amps: float | None = Field(default=None, ge=0.0, le=100.0, allow_inf_nan=False)
    compressor_current_a: float | None = Field(default=None, ge=0.0, le=100.0, allow_inf_nan=False)
    compressor_on: bool | None = None

    reed_closed: int | None = Field(default=None, ge=0, le=1)
    door_open: int | None = Field(default=None, ge=0, le=1)

    lite_open: int | None = Field(default=None, ge=0, le=1)
    lite: int | None = Field(default=None, ge=0, le=1)
    light_exposed: int | None = Field(default=None, ge=0, le=1)
    ldr_raw: int | None = Field(default=None, ge=0, le=1)

    lat: float = Field(default=20.4625, ge=-90.0, le=90.0, allow_inf_nan=False)
    lon: float = Field(default=85.8830, ge=-180.0, le=180.0, allow_inf_nan=False)

    is_offline_sync: bool | None = None
    offline_buffered: bool | None = None

    drug_name: str | None = Field(default=None, max_length=64)
    drug_type: str | None = Field(default=None, max_length=64)
    packaging_tier: Literal["EPS_GEL", "VIP_PCM", "ACTIVE_REEFER"] = "ACTIVE_REEFER"
    ambient_temp_c: float | None = Field(default=None, gt=-80.0, le=80.0, allow_inf_nan=False)
    solar_w_m2: float | None = Field(default=None, ge=0.0, le=2000.0, allow_inf_nan=False)
    idempotency_key: str | None = Field(default=None, max_length=128)
    source_mode: str = Field(default="HTTP_LIVE", max_length=32)


def _normalize_node2_packet(pkt: Node2TelemetryPacket) -> TelemetryPacket:
    """Convert Node 2 gateway payload fields into canonical TelemetryPacket."""
    air = pkt.air_temp if pkt.air_temp is not None else pkt.air_temp_c
    core = pkt.core_temp if pkt.core_temp is not None else pkt.core_temp_c
    if air is None or core is None:
        raise HTTPException(
            status_code=422,
            detail="Both air_temp (or air_temp_c) and core_temp (or core_temp_c) are required.",
        )

    if pkt.fan_amps is not None:
        fan = pkt.fan_amps
    elif pkt.compressor_current_a is not None:
        fan = pkt.compressor_current_a
    elif pkt.compressor_on is not None:
        fan = 0.30 if pkt.compressor_on else 0.0
    else:
        fan = 0.0

    if pkt.door_open is not None:
        door = pkt.door_open
    elif pkt.reed_closed is not None:
        door = 1 if pkt.reed_closed == 0 else 0
    else:
        door = 0

    if pkt.light_exposed is not None:
        light = pkt.light_exposed
    elif pkt.lite_open is not None:
        light = int(pkt.lite_open)
    elif pkt.lite is not None:
        light = int(pkt.lite)
    elif pkt.ldr_raw is not None:
        light = int(pkt.ldr_raw)
    else:
        light = 0

    if pkt.timestamp:
        ts_str = pkt.timestamp
    elif pkt.timestamp_ms is not None:
        ts_str = datetime.fromtimestamp(pkt.timestamp_ms / 1000.0, tz=timezone.utc).isoformat()
    else:
        ts_str = datetime.now(timezone.utc).isoformat()

    offline = (
        pkt.is_offline_sync
        if pkt.is_offline_sync is not None
        else (pkt.offline_buffered if pkt.offline_buffered is not None else False)
    )
    drug = pkt.drug_name or pkt.drug_type or "Trastuzumab"
    idem = pkt.idempotency_key or (f"{pkt.device_id}:{pkt.batch_id}:{pkt.seq}" if pkt.seq is not None else None)

    return TelemetryPacket(
        batch_id=pkt.batch_id,
        timestamp=ts_str,
        air_temp=air,
        core_temp=core,
        fan_amps=fan,
        door_open=door,
        light_exposed=light,
        lat=pkt.lat,
        lon=pkt.lon,
        is_offline_sync=offline,
        drug_name=drug,
        packaging_tier=pkt.packaging_tier,
        ambient_temp_c=pkt.ambient_temp_c,
        solar_w_m2=pkt.solar_w_m2,
        device_id=pkt.device_id,
        idempotency_key=idem,
        source_mode=pkt.source_mode,
    )


class QPSignoffRequest(BaseModel):
    """EU GMP Annex 16 Qualified Person electronic sign-off payload."""

    qp_name: str = Field(..., min_length=2, max_length=128)
    qp_license_id: str = Field(..., min_length=3, max_length=64)
    decision: str = Field(..., pattern="^(RELEASED|QUARANTINED|DESTROY)$")
    notes: str = Field(default="", max_length=2000)


class BatchManifestRequest(BaseModel):
    """Pre-dispatch shipment manifest registration."""

    batch_id: str = Field(..., min_length=2, max_length=64, pattern=r"^[A-Za-z0-9._-]+$")
    drug_name: str = Field("Trastuzumab", max_length=64)
    packaging_tier: Literal["EPS_GEL", "VIP_PCM", "ACTIVE_REEFER"] = "ACTIVE_REEFER"
    corridor_id: str = Field("NH-16", min_length=2, max_length=32)
    origin: str = Field("Kolkata", min_length=1, max_length=64)
    destination: str = Field("Cuttack", min_length=1, max_length=64)

    @field_validator("drug_name")
    @classmethod
    def _validate_drug_name(cls, v: str) -> str:
        return get_molecule_profile(v).name


def _parse_iso_ts(ts: str) -> datetime:
    cleaned = ts.replace("Z", "+00:00")
    dt = datetime.fromisoformat(cleaned)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _recompute_chronological_state(
    session: Any,
    batch_id: str,
    drug_name: str,
    packaging_tier: str,
    t_amb: float,
    solar: float,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Recompute batch_status and active alerts in chronological timestamp order."""
    rows = get_batch_telemetry_rows(session, batch_id)
    ordered = sorted(rows, key=lambda r: (_parse_iso_ts(str(r["timestamp"])), int(r["id"])))
    existing_bs = get_batch_status(session, batch_id) or {}
    max_gap_seen = float(existing_bs.get("max_gap_minutes", 0.0) or 0.0)
    existing_alerts = get_active_alerts(session, batch_id)
    comm_loss_alert = next((a for a in existing_alerts if a["alert_type"] == "COMM_LOSS"), None)

    # Mark existing active alerts resolved before replaying the canonical timeline
    for active in existing_alerts:
        resolve_alert(session, batch_id, active["alert_type"])

    cur_state: dict[str, Any] | None = (
        {"max_gap_minutes": max_gap_seen, "release_lane": existing_bs.get("release_lane", "ZERO_TOUCH"), "status": "SAFE", "tor_remaining_min": get_molecule_profile(drug_name).tor_budget_min}
        if existing_bs.get("release_lane") == "AUDIT_HOLD"
        else None
    )
    prev_row: dict[str, Any] | None = None
    prev_ts: datetime | None = None
    door_open_since_ts: datetime | None = None
    rolling_readings: list[tuple[float, float]] = []
    created_alerts: list[dict[str, Any]] = []

    for row in ordered:
        row_ts = _parse_iso_ts(str(row["timestamp"]))
        hour_of_day = float((row_ts + timedelta(hours=5, minutes=30)).hour)
        if prev_ts is not None:
            dt_hours = max(0.0, (row_ts - prev_ts).total_seconds() / 3600.0)
            step_dt_min = max(0.05, (row_ts - prev_ts).total_seconds() / 60.0)
            if step_dt_min > 15.0:
                max_gap_seen = max(max_gap_seen, round(step_dt_min, 2))
        else:
            dt_hours = 0.05 / 60.0
            step_dt_min = 0.05

        if int(row["door_open"]) == 1:
            if door_open_since_ts is None:
                door_open_since_ts = row_ts
            door_duration_min = max(0.0, (row_ts - door_open_since_ts).total_seconds() / 60.0)
        else:
            door_open_since_ts = None
            door_duration_min = 0.0

        non_thermal_excursion = (float(row.get("shock_g") or 0.0) > 3.5) or (
            float(row.get("light_lux") or 0.0) > 500.0 and int(row["door_open"]) == 0
        )

        vehicle_moving = estimate_vehicle_moving(
            prev_lat=float(prev_row["lat"]) if prev_row else None,
            prev_lon=float(prev_row["lon"]) if prev_row else None,
            lat=float(row["lat"]),
            lon=float(row["lon"]),
            dt_hours=dt_hours,
            default_moving=True,
        )
        ml_res = ml_predictor.predict(
            t_amb_c=t_amb,
            solar_w_m2=solar,
            hour_of_day=hour_of_day,
            lat=float(row["lat"]),
            lon=float(row["lon"]),
            fan_amps=float(row["fan_amps"]),
            door_open=int(row["door_open"]),
            packaging_tier=packaging_tier,
        )
        phys_res = run_stage1_physics(
            air_temp=float(row["air_temp"]),
            core_temp=float(row["core_temp"]),
            fan_amps=float(row["fan_amps"]),
            door_open=int(row["door_open"]),
            light_exposed=int(row["light_exposed"]),
            t_amb_c=t_amb,
            solar_w_m2=solar,
            packaging_tier=packaging_tier,
            delta_k_asset=ml_res.delta_k_asset,
            vehicle_moving=vehicle_moving,
            prev_air_temp=float(prev_row["air_temp"]) if prev_row else None,
            dt_hours=dt_hours,
            rear_temp=float(row["rear_temp"]) if row.get("rear_temp") is not None else None,
        )
        aci_res = aci_engine.update_and_bound(
            operating_mode=phys_res.operating_mode,
            rta_hours_mean=phys_res.rta_hours_mean,
            delta_t_delay_hours=ml_res.delta_t_delay_hours,
            t_amb_c=t_amb,
        )
        if row.get("is_valid_reading", True):
            rolling_readings.append((float(row["core_temp"]), step_dt_min))
            if len(rolling_readings) > 1440:
                rolling_readings.pop(0)
        rolling_mkt_c = compute_time_weighted_mkt(rolling_readings)

        cur_state, alerts_to_create, alerts_to_resolve = evaluate_batch_state(
            batch_id=batch_id,
            drug_name=drug_name,
            packaging_tier=packaging_tier,
            core_temp=float(row["core_temp"]),
            air_temp=float(row["air_temp"]),
            regime_class=phys_res.regime_class,
            rta_hours_mean=phys_res.rta_hours_mean,
            rta_hours_low=aci_res.rta_hours_low,
            rolling_mkt_c=rolling_mkt_c,
            prev_state=cur_state,
            dt_min=step_dt_min,
            lat=float(row["lat"]),
            lon=float(row["lon"]),
            shap_reason=ml_res.shap_reason,
            non_thermal_excursion=non_thermal_excursion,
            door_duration_min=door_duration_min,
            max_gap_minutes=max_gap_seen,
        )
        cur_state["latest_packet_timestamp"] = str(row["timestamp"])

        for alert_type in alerts_to_resolve:
            resolve_alert(session, batch_id, alert_type)
        for alert in alerts_to_create:
            inserted = create_dedup_alert(
                session=session,
                batch_id=batch_id,
                alert_type=alert["alert_type"],
                message_en=alert["message_en"],
                message_od=alert["message_od"],
                message_hi=alert["message_hi"],
                shap_reason=alert["shap_reason"],
                created_at=str(row["timestamp"]),
                message_bn=alert.get("message_bn", ""),
            )
            if inserted:
                created_alerts.append(inserted)

        prev_row = row
        prev_ts = row_ts

    assert cur_state is not None
    if comm_loss_alert is not None:
        if cur_state["status"] == "SAFE":
            cur_state["status"] = "WARNING"
        if cur_state["release_lane"] == "ZERO_TOUCH":
            cur_state["release_lane"] = "HUMAN_QA_HOLD"
        create_dedup_alert(
            session=session,
            batch_id=batch_id,
            alert_type="COMM_LOSS",
            message_en=comm_loss_alert["message_en"],
            message_od=comm_loss_alert["message_od"],
            message_hi=comm_loss_alert["message_hi"],
            shap_reason=comm_loss_alert["shap_reason"],
            created_at=comm_loss_alert.get("created_at"),
            message_bn=comm_loss_alert.get("message_bn", ""),
        )
    redis_store.save_aci_state(aci_engine)
    saved_status = upsert_batch_status(session, cur_state)
    return saved_status, created_alerts


def _is_filtered_hardware_glitch(
    packet: TelemetryPacket,
    last_pt: dict[str, Any] | None,
    dt_min: float,
) -> bool:
    """Detect DS18B20 85.0C power-on reset spikes or severe positive over-range glitches."""
    if packet.core_temp > 110.0 or packet.air_temp > 110.0:
        return True
    if dt_min <= 10.0 and last_pt is not None:
        core_spike = packet.core_temp == 85.0 and abs(packet.core_temp - float(last_pt["core_temp"])) > 25.0
        air_spike = packet.air_temp == 85.0 and abs(packet.air_temp - float(last_pt["air_temp"])) > 25.0
        if core_spike or air_spike:
            return True
    return False


def _process_packet_sync(
    packet: TelemetryPacket,
    dt_min: float | None = None,
) -> dict[str, Any]:
    """Execute the 4-stage pipeline synchronously for a single telemetry packet."""
    t_start = time.perf_counter()

    raw_ts_dt = _parse_iso_ts(packet.timestamp)
    now_utc = datetime.now(timezone.utc)
    clock_skew_flag = (
        raw_ts_dt < datetime(2020, 1, 1, tzinfo=timezone.utc)
        or raw_ts_dt > now_utc + timedelta(minutes=2)
    )
    ts_dt = now_utc if clock_skew_flag else raw_ts_dt
    effective_ts_str = now_utc.isoformat() if clock_skew_flag else packet.timestamp
    idem_key = (
        packet.idempotency_key
        or (
            f"{packet.batch_id}:{packet.device_id}:skew:{uuid.uuid4().hex[:8]}"
            if clock_skew_flag
            else f"{packet.batch_id}:{packet.device_id}:{packet.timestamp}"
        )
    )

    hour_of_day = float((ts_dt + timedelta(hours=5, minutes=30)).hour)
    shared_override = redis_store.get_demo_ambient_override()
    effective_override = shared_override if shared_override is not None else demo_ambient_override_c
    if packet.ambient_temp_c is not None and packet.solar_w_m2 is not None:
        t_amb = packet.ambient_temp_c
        solar = packet.solar_w_m2
    elif effective_override is not None:
        t_amb = packet.ambient_temp_c if packet.ambient_temp_c is not None else effective_override
        solar = packet.solar_w_m2 if packet.solar_w_m2 is not None else (750.0 if 8 <= hour_of_day <= 17 else 0.0)
    else:
        w_data, _w_src = weather_service.get_weather_sync(
            packet.lat,
            packet.lon,
            redis_store=redis_store,
            replay_mode=get_replay_mode(),
        )
        live_amb, live_solar = weather_service.extract_current_conditions(w_data, hour_of_day)
        t_amb = packet.ambient_temp_c if packet.ambient_temp_c is not None else live_amb
        solar = packet.solar_w_m2 if packet.solar_w_m2 is not None else live_solar
    redis_store.load_aci_state(aci_engine)

    with get_session() as session:
        acquire_batch_lock(session, packet.batch_id)
        prev_state = get_batch_status(session, packet.batch_id)
        manifest = get_batch_manifest(session, packet.batch_id) if prev_state is None else None
        last_pt = get_last_telemetry_point(session, packet.batch_id)
        existing_row = get_telemetry_by_idempotency_key(session, idem_key)
        if existing_row is not None:
            active_alerts = get_active_alerts(session, packet.batch_id)
            return {
                "duplicate_ignored": True,
                "latency_ms": round((time.perf_counter() - t_start) * 1000.0, 2),
                "batch_status": prev_state,
                "latest_telemetry": existing_row,
                "active_alerts": active_alerts,
                "new_alerts": [],
                "pipeline_metrics": {},
            }

        drug_name = (
            prev_state["drug_name"]
            if prev_state
            else (manifest["drug_name"] if manifest else packet.drug_name)
        )
        packaging_tier = (
            prev_state["packaging_tier"]
            if prev_state
            else (manifest["packaging_tier"] if manifest else packet.packaging_tier)
        )

        latest_ts_str = (
            prev_state.get("latest_packet_timestamp")
            if prev_state and prev_state.get("latest_packet_timestamp")
            else (str(last_pt["timestamp"]) if last_pt and last_pt.get("timestamp") else None)
        )
        latest_dt = _parse_iso_ts(latest_ts_str) if latest_ts_str else None
        if not clock_skew_flag and latest_dt is not None and not packet.is_offline_sync:
            if ts_dt < latest_dt - timedelta(days=365):
                clock_skew_flag = True
                ts_dt = now_utc
                effective_ts_str = now_utc.isoformat()

        is_out_of_order = latest_dt is not None and ts_dt < latest_dt

        ref_pt = (
            get_predecessor_telemetry_point(session, packet.batch_id, effective_ts_str)
            if is_out_of_order
            else last_pt
        )
        prev_lat = float(ref_pt["lat"]) if ref_pt else None
        prev_lon = float(ref_pt["lon"]) if ref_pt else None
        effective_dt_min = dt_min if dt_min is not None else 0.05
        dt_hours = effective_dt_min / 60.0
        elapsed_gap_min = 0.0
        if is_out_of_order and ref_pt is not None:
            ref_dt = _parse_iso_ts(str(ref_pt["timestamp"]))
            dt_hours = max(0.0, (ts_dt - ref_dt).total_seconds() / 3600.0)
        elif not is_out_of_order and latest_dt is not None:
            elapsed_gap_min = max(0.0, (ts_dt - latest_dt).total_seconds() / 60.0)
            elapsed_min = max(0.05, elapsed_gap_min)
            if dt_min is None:
                effective_dt_min = elapsed_min
            dt_hours = max(0.0, (ts_dt - latest_dt).total_seconds() / 3600.0)

        row_payload = packet.model_dump()
        row_payload["timestamp"] = effective_ts_str
        row_payload["device_ts_raw"] = packet.timestamp
        row_payload["clock_skew_flag"] = clock_skew_flag
        row_payload["idempotency_key"] = idem_key

        if _is_filtered_hardware_glitch(packet, last_pt, effective_dt_min):
            row_payload["is_valid_reading"] = False
            stored_row = insert_telemetry_record(
                session, row_payload, regime_class="SENSOR_FAULT_FILTERED"
            )
            profile = get_molecule_profile(drug_name)
            if prev_state is None:
                saved_status = upsert_batch_status(
                    session,
                    {
                        "batch_id": packet.batch_id,
                        "drug_name": profile.name,
                        "packaging_tier": packaging_tier,
                        "tor_remaining_min": profile.tor_budget_min,
                        "rta_hours_mean": 24.0,
                        "rta_hours_low": 18.0,
                        "rolling_mkt_c": 5.0,
                        "status": "WARNING",
                        "release_lane": "HUMAN_QA_HOLD",
                        "lsfo_priority": "HIGH_TURNOVER_URBAN",
                        "latest_packet_timestamp": effective_ts_str,
                    },
                )
            else:
                saved_status = dict(prev_state)
                saved_status["latest_packet_timestamp"] = effective_ts_str
                saved_status = upsert_batch_status(session, saved_status)

            alert = build_multilingual_alert(
                "SENSOR_FAULT_FILTERED",
                packet.batch_id,
                profile.name,
                packet.core_temp,
                packet.air_temp,
                float(saved_status["tor_remaining_min"]),
                float(saved_status["rta_hours_low"]),
                packet.lat,
                packet.lon,
                f"filtered_hardware_glitch core={packet.core_temp:.1f}C",
            )
            inserted = create_dedup_alert(
                session=session,
                batch_id=packet.batch_id,
                alert_type=alert["alert_type"],
                message_en=alert["message_en"],
                message_od=alert["message_od"],
                message_hi=alert["message_hi"],
                shap_reason=alert["shap_reason"],
                created_at=effective_ts_str,
            )
            active_alerts = get_active_alerts(session, packet.batch_id)
            return {
                "duplicate_ignored": False,
                "latency_ms": round((time.perf_counter() - t_start) * 1000.0, 2),
                "batch_status": saved_status,
                "latest_telemetry": stored_row,
                "active_alerts": active_alerts,
                "new_alerts": [inserted] if inserted else [],
                "pipeline_metrics": {
                    "t_sol_air_c": 0.0,
                    "operating_mode": packaging_tier,
                    "rta_counterfactual_hours": 0.0,
                    "physics_residual_c_hr": 0.0,
                    "filtered_glitch": True,
                },
            }

        row_payload["is_valid_reading"] = not (packet.core_temp <= -50.0 or packet.air_temp <= -50.0)

        vehicle_moving = estimate_vehicle_moving(
            prev_lat=prev_lat,
            prev_lon=prev_lon,
            lat=packet.lat,
            lon=packet.lon,
            dt_hours=dt_hours,
            default_moving=True,
        )
        if bench_demo_mode and not vehicle_moving:
            vehicle_moving = True

        # Stage 2: Frozen LightGBM residual predictor
        ml_res = ml_predictor.predict(
            t_amb_c=t_amb,
            solar_w_m2=solar,
            hour_of_day=hour_of_day,
            lat=packet.lat,
            lon=packet.lon,
            fan_amps=packet.fan_amps,
            door_open=packet.door_open,
            packaging_tier=packaging_tier,
        )

        # Stage 1: Grey-Box Physics & 6-Regime Tamper Classifier
        phys_res = run_stage1_physics(
            air_temp=packet.air_temp,
            core_temp=packet.core_temp,
            fan_amps=packet.fan_amps,
            door_open=packet.door_open,
            light_exposed=packet.light_exposed,
            t_amb_c=t_amb,
            solar_w_m2=solar,
            packaging_tier=packaging_tier,
            delta_k_asset=ml_res.delta_k_asset,
            vehicle_moving=vehicle_moving,
            rear_temp=packet.rear_temp,
            prev_air_temp=float(ref_pt["air_temp"]) if ref_pt else None,
            dt_hours=dt_hours,
        )

        door_duration_min = (
            redis_store.record_fault_window(packet.batch_id, "door_open", effective_ts_str)
            if packet.door_open == 1
            else (redis_store.clear_fault_window(packet.batch_id, "door_open") or 0.0)
        )
        non_thermal_excursion = (packet.shock_g > 3.5) or (
            packet.light_lux > 500.0 and packet.door_open == 0
        )

        # Stage 3: Mondrian Adaptive Conformal Inference (ACI)
        aci_res = aci_engine.update_and_bound(
            operating_mode=phys_res.operating_mode,
            rta_hours_mean=phys_res.rta_hours_mean,
            delta_t_delay_hours=ml_res.delta_t_delay_hours,
            t_amb_c=t_amb,
        )
        redis_store.save_aci_state(aci_engine)

        # Append chained ALCOA+ telemetry record
        stored_row = insert_telemetry_record(
            session,
            row_payload,
            regime_class=phys_res.regime_class,
        )

        if is_out_of_order:
            saved_status, created_alerts = _recompute_chronological_state(
                session=session,
                batch_id=packet.batch_id,
                drug_name=drug_name,
                packaging_tier=packaging_tier,
                t_amb=t_amb,
                solar=solar,
            )
        else:
            # Compute time-weighted rolling USP <1079.2> MKT over up to 1440 valid readings
            temp_rows = session.execute(
                select(telemetry_logs.c.core_temp, telemetry_logs.c.timestamp)
                .where(
                    telemetry_logs.c.batch_id == packet.batch_id,
                    telemetry_logs.c.is_valid_reading.is_(True),
                )
                .order_by(telemetry_logs.c.id.desc())
                .limit(1440)
            ).all()
            ordered_pts = sorted(temp_rows, key=lambda r: _parse_iso_ts(str(r[1])))
            weighted_readings: list[tuple[float, float]] = []
            prev_mkt_ts: datetime | None = None
            for core_val, ts_val in ordered_pts:
                cur_mkt_ts = _parse_iso_ts(str(ts_val))
                wt = max(0.05, (cur_mkt_ts - prev_mkt_ts).total_seconds() / 60.0) if prev_mkt_ts else 0.05
                weighted_readings.append((float(core_val), wt))
                prev_mkt_ts = cur_mkt_ts
            rolling_mkt_c = compute_time_weighted_mkt(weighted_readings)

            # Stage 4: Molecule TOR state machine, MKT trap, LSFO & multilingual alerts
            new_status, alerts_to_create, alerts_to_resolve = evaluate_batch_state(
                batch_id=packet.batch_id,
                drug_name=drug_name,
                packaging_tier=packaging_tier,
                core_temp=packet.core_temp,
                air_temp=packet.air_temp,
                regime_class=phys_res.regime_class,
                rta_hours_mean=phys_res.rta_hours_mean,
                rta_hours_low=aci_res.rta_hours_low,
                rolling_mkt_c=rolling_mkt_c,
                prev_state=prev_state,
                dt_min=effective_dt_min,
                lat=packet.lat,
                lon=packet.lon,
                shap_reason=ml_res.shap_reason,
                non_thermal_excursion=non_thermal_excursion,
                door_duration_min=door_duration_min,
                max_gap_minutes=elapsed_gap_min if elapsed_gap_min > 15.0 else None,
            )
            new_status["latest_packet_timestamp"] = effective_ts_str
            saved_status = upsert_batch_status(session, new_status)

            for alert_type in alerts_to_resolve:
                resolve_alert(session, packet.batch_id, alert_type)

            created_alerts = []
            for alert in alerts_to_create:
                inserted = create_dedup_alert(
                    session=session,
                    batch_id=packet.batch_id,
                    alert_type=alert["alert_type"],
                    message_en=alert["message_en"],
                    message_od=alert["message_od"],
                    message_hi=alert["message_hi"],
                    shap_reason=alert["shap_reason"],
                    created_at=effective_ts_str,
                    message_bn=alert.get("message_bn", ""),
                )
                if inserted:
                    created_alerts.append(inserted)

        active_alerts = get_active_alerts(session, packet.batch_id)

    latency_ms = round((time.perf_counter() - t_start) * 1000.0, 2)
    return {
        "duplicate_ignored": False,
        "latency_ms": latency_ms,
        "batch_status": saved_status,
        "latest_telemetry": stored_row,
        "active_alerts": active_alerts,
        "new_alerts": created_alerts,
        "pipeline_metrics": {
            "t_sol_air_c": phys_res.t_sol_air_c,
            "operating_mode": phys_res.operating_mode,
            "rta_counterfactual_hours": phys_res.rta_counterfactual_hours,
            "physics_residual_c_hr": phys_res.physics_residual_c_hr,
            "vehicle_moving": vehicle_moving,
            "delta_t_delay_hours": ml_res.delta_t_delay_hours,
            "delta_k_asset": ml_res.delta_k_asset,
            "aci_alpha_t": aci_res.alpha_t,
            "aci_margin_hours": aci_res.quantile_margin_hours,
            "shap_reason": ml_res.shap_reason,
            "rta_minutes": phys_res.rta_minutes,
            "urgency_level": phys_res.urgency_level,
            "projected_trajectory": list(phys_res.projected_trajectory),
        },
    }


@app.get("/", response_class=HTMLResponse)
def serve_test_ui() -> HTMLResponse:
    """Serve the minimal interactive test UI."""
    if not UI_HTML_PATH.exists():
        return HTMLResponse("<h3>TX-BPH-02 Backend Running</h3><p>UI file not found.</p>")
    return HTMLResponse(UI_HTML_PATH.read_text(encoding="utf-8"))


@app.get("/config/public")
def get_public_config() -> dict[str, Any]:
    """Return non-secret frontend configuration (Mapbox public token & env)."""
    cur = get_settings()
    return {
        "env": cur.env,
        "allow_demo_endpoints": cur.allow_demo_endpoints,
        "mapbox_access_token": cur.mapbox_access_token,
    }


@app.get("/health")
def health_check() -> dict[str, Any]:
    """Health check probing DB, Redis, and frozen ML SHA-256 verification status."""
    cur = get_settings()
    db_ok = False
    try:
        with get_session() as session:
            session.execute(text("SELECT 1"))
            db_ok = True
    except Exception:
        db_ok = False
    redis_ok = redis_store.ping_sync()
    shared_override = redis_store.get_demo_ambient_override()
    return {
        "status": "ok" if db_ok else "degraded",
        "env": cur.env,
        "db_connected": db_ok,
        "redis_connected": redis_ok,
        "model_sha256": ml_predictor.sha256,
        "ml_residual_enabled": cur.ml_residual_enabled,
        "replay_mode": get_replay_mode(),
        "heatwave_override_c": shared_override if shared_override is not None else demo_ambient_override_c,
    }


@app.post("/api/v1/system/replay-mode")
def toggle_replay_mode_v1(body: dict[str, Any] | None = None) -> dict[str, Any]:
    """Toggle offline REPLAY_MODE cleanly for zero-network resilience."""
    body = body or {}
    val = body.get("replayMode") if "replayMode" in body else body.get("replay_mode")
    enabled = set_replay_mode(bool(val) if val is not None else not get_replay_mode())
    return {"replay_mode": enabled, "ml_residual_enabled": get_settings().ml_residual_enabled}


@app.post("/batches", dependencies=[Depends(verify_qa_key)])
def register_batch(req: BatchManifestRequest) -> dict[str, Any]:
    """Pre-register a shipment's molecule and packaging tier before ESP32 telemetry arrives."""
    with get_session() as session:
        manifest = register_batch_manifest(
            session=session,
            batch_id=req.batch_id,
            drug_name=req.drug_name,
            packaging_tier=req.packaging_tier,
            origin=req.origin,
            destination=req.destination,
            corridor_id=req.corridor_id,
        )
    return {"status": "REGISTERED", "manifest": manifest}


@app.get("/rescue-nodes")
def list_rescue_nodes(
    lat: float = Query(20.4625, ge=-90.0, le=90.0),
    lon: float = Query(85.8830, ge=-180.0, le=180.0),
    radius_km: float = Query(150.0, gt=0.0, le=1500.0),
    batch_id: str | None = Query(None),
) -> dict[str, Any]:
    """Query strictly GDP-licensed active transfer nodes, excluding agricultural/potato stores."""
    with get_session() as session:
        if batch_id:
            pt = get_last_telemetry_point(session, batch_id)
            if pt and lat == 20.4625 and lon == 85.8830:
                lat = float(pt["lat"])
                lon = float(pt["lon"])
        return query_gdp_rescue_nodes(
            session=session,
            lat=lat,
            lon=lon,
            radius_km=radius_km,
            batch_id=batch_id,
        )


@app.post("/telemetry", dependencies=[Depends(verify_device_key)])
async def ingest_telemetry(
    packet: TelemetryPacket,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> dict[str, Any]:
    """Ingest a single 3-second ESP32 telemetry packet and broadcast over WebSocket."""
    if isinstance(idempotency_key, str) and idempotency_key and not packet.idempotency_key:
        packet = packet.model_copy(update={"idempotency_key": idempotency_key})
    result = await asyncio.to_thread(_process_packet_sync, packet, None)
    if not result.get("duplicate_ignored"):
        await _publish_ws(
            {
                "event": "telemetry_update",
                "batch_status": result["batch_status"],
                "latest_telemetry": result["latest_telemetry"],
                "active_alerts": result["active_alerts"],
            }
        )
    return result


def _attach_actuator_flags(result: dict[str, Any]) -> dict[str, Any]:
    """Attach Node 2 piezo buzzer and alert_level flags to telemetry responses."""
    batch = result.get("batch_status") or {}
    latest = result.get("latest_telemetry") or {}
    status = str(batch.get("status", "SAFE"))
    regime = str(latest.get("regime_class", "NOMINAL"))
    rta_min = float((result.get("pipeline_metrics") or {}).get("rta_minutes", 999.0))
    trigger_buzzer = (
        status == "QUARANTINED"
        or regime in {"COMPRESSOR_KILL", "LIGHT_TAMPER", "PROBE_GAMING", "MECHANICAL_COP_FAULT"}
        or rta_min < 30.0
    )
    return {
        **result,
        "trigger_buzzer": trigger_buzzer,
        "alert_level": status,
    }


@app.post("/api/telemetry", dependencies=[Depends(verify_device_key)])
async def ingest_telemetry_api(
    packet: Node2TelemetryPacket,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> dict[str, Any]:
    """Node 2 /api/telemetry alias normalizing reed_closed, lite_open, and seq fields."""
    canonical = _normalize_node2_packet(packet)
    result = await ingest_telemetry(canonical, idempotency_key=idempotency_key)
    return _attach_actuator_flags(result)


class Node1NestedPayload(BaseModel):
    """Nested BLE JSON payload forwarded from Node 1 (TX-BPH-02-CARGO)."""

    seq: int | None = Field(default=None, ge=0)
    air: float | None = Field(default=None, gt=-200.0, le=120.0, allow_inf_nan=False)
    core: float | None = Field(default=None, gt=-200.0, le=120.0, allow_inf_nan=False)
    ldr: int | None = Field(default=None, ge=0, le=1)
    lite: int | None = Field(default=None, ge=0, le=1)


class GatewayV1TelemetryPacket(BaseModel):
    """Exact nested JSON contract sent by espcodes/esp2 to POST /api/v1/telemetry."""

    gateway_id: str = Field(default="TX-BPH-02-GATEWAY", min_length=1, max_length=64)
    ble_connected: bool = True
    fan_current_a: float = Field(default=0.0, ge=0.0, le=100.0, allow_inf_nan=False)
    reed_closed: int = Field(default=1, ge=0, le=1)
    node1: Node1NestedPayload = Field(default_factory=Node1NestedPayload)
    batch_id: str = Field(default="KOL-CTC-001", min_length=1, max_length=64, pattern=r"^[A-Za-z0-9._-]+$")
    drug_name: str = Field(default="Trastuzumab", max_length=64)
    packaging_tier: Literal["EPS_GEL", "VIP_PCM", "ACTIVE_REEFER"] = "ACTIVE_REEFER"
    lat: float = Field(default=20.4625, ge=-90.0, le=90.0, allow_inf_nan=False)
    lon: float = Field(default=85.8830, ge=-180.0, le=180.0, allow_inf_nan=False)
    ambient_temp_c: float | None = Field(default=None, gt=-80.0, le=80.0, allow_inf_nan=False)


@app.post("/api/v1/telemetry", dependencies=[Depends(verify_device_key)])
async def ingest_gateway_v1_telemetry(
    packet: GatewayV1TelemetryPacket,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
) -> dict[str, Any]:
    """Ingest espcodes/esp2 nested JSON payload and forward into the 4-stage pipeline."""
    if packet.node1.air is None or packet.node1.core is None:
        return {
            "status": "WAITING_FOR_BLE_NODE1",
            "gateway_id": packet.gateway_id,
            "ble_connected": packet.ble_connected,
            "fan_current_a": packet.fan_current_a,
            "reed_closed": packet.reed_closed,
            "trigger_buzzer": packet.reed_closed == 0,
            "alert_level": "SAFE" if packet.reed_closed == 1 else "WARNING",
        }

    light_val = (
        int(packet.node1.lite)
        if packet.node1.lite is not None
        else (1 if packet.node1.ldr == 0 else 0)
    )
    door_val = 1 if packet.reed_closed == 0 else 0
    idem = idempotency_key or (
        f"{packet.gateway_id}:{packet.batch_id}:{packet.node1.seq}"
        if packet.node1.seq is not None and packet.node1.seq > 0
        else None
    )
    canonical = TelemetryPacket(
        batch_id=packet.batch_id,
        timestamp=datetime.now(timezone.utc).isoformat(),
        air_temp=packet.node1.air,
        core_temp=packet.node1.core,
        fan_amps=packet.fan_current_a,
        door_open=door_val,
        light_exposed=light_val,
        lat=packet.lat,
        lon=packet.lon,
        is_offline_sync=False,
        drug_name=packet.drug_name,
        packaging_tier=packet.packaging_tier,
        ambient_temp_c=packet.ambient_temp_c,
        device_id=packet.gateway_id,
        idempotency_key=idem,
        source_mode="ESP32_GATEWAY_V1",
    )
    result = await ingest_telemetry(canonical, idempotency_key=idem)
    return _attach_actuator_flags(result)


def _process_batch_sync(
    sorted_packets: list[TelemetryPacket],
) -> tuple[dict[str, Any], dict[str, Any], list[dict[str, Any]]]:
    last_result: dict[str, Any] | None = None
    batch_statuses: dict[str, Any] = {}
    updated_results: dict[str, dict[str, Any]] = {}
    for pkt in sorted_packets:
        last_result = _process_packet_sync(pkt, dt_min=None)
        batch_statuses[pkt.batch_id] = last_result["batch_status"]
        if not last_result.get("duplicate_ignored"):
            updated_results[pkt.batch_id] = last_result
    assert last_result is not None
    return last_result, batch_statuses, list(updated_results.values())


@app.post("/telemetry/batch", dependencies=[Depends(verify_device_key)])
async def ingest_telemetry_batch(packets: list[TelemetryPacket]) -> dict[str, Any]:
    """Replay LittleFS offline dead-zone queue chronologically per batch_id."""
    if not packets:
        raise HTTPException(status_code=400, detail="Batch packet list cannot be empty.")
    if len(packets) > 1000:
        raise HTTPException(status_code=413, detail="Batch size exceeds maximum 1000 packets.")

    sorted_packets = sorted(packets, key=lambda p: _parse_iso_ts(p.timestamp))
    last_result, batch_statuses, updated_events = await asyncio.to_thread(
        _process_batch_sync, sorted_packets
    )
    for ev in updated_events:
        await _publish_ws(
            {
                "event": "offline_batch_replay",
                "replayed_count": len(sorted_packets),
                "batch_status": ev["batch_status"],
                "latest_telemetry": ev["latest_telemetry"],
                "active_alerts": ev["active_alerts"],
            }
        )
    return {
        "replayed_count": len(sorted_packets),
        "batch_status": last_result["batch_status"],
        "batch_statuses": batch_statuses,
        "active_alerts": last_result["active_alerts"],
        "latest_telemetry": last_result["latest_telemetry"],
    }


@app.post("/api/telemetry/batch", dependencies=[Depends(verify_device_key)])
async def ingest_telemetry_batch_api(packets: list[Node2TelemetryPacket]) -> dict[str, Any]:
    """Node 2 /api/telemetry/batch alias normalizing LittleFS offline replay payloads."""
    canonical_packets = [_normalize_node2_packet(pkt) for pkt in packets]
    result = await ingest_telemetry_batch(canonical_packets)
    status = result["batch_status"]["status"]
    return {
        **result,
        "trigger_buzzer": status == "QUARANTINED",
        "alert_level": status,
    }


class DemoModeRequest(BaseModel):
    """Toggle stationary bench-demo mode."""

    bench_demo_mode: bool


@app.post("/api/demo/mode", dependencies=[Depends(verify_qa_key)])
def set_demo_mode(req: DemoModeRequest) -> dict[str, Any]:
    """Enable or disable stationary bench-demo transit override."""
    global bench_demo_mode
    cfg = get_settings()
    if not cfg.allow_demo_endpoints or cfg.env.lower() == "production":
        raise HTTPException(status_code=403, detail="Demo endpoints are disabled in production.")
    bench_demo_mode = req.bench_demo_mode
    return {"bench_demo_mode": bench_demo_mode}


async def _fetch_nh16_weather(lat: float = 20.4625, lon: float = 85.8830) -> tuple[dict[str, Any], str]:
    """Fetch live Open-Meteo hourly forecast using weather_service with 15-min cache & fallback."""
    return await weather_service.fetch_weather_async(
        lat=lat,
        lon=lon,
        redis_store=redis_store,
        async_client_cls=httpx.AsyncClient,
        use_cache=True,
        replay_mode=get_replay_mode(),
    )


async def _fetch_route_with_geometry(
    origin_lat: float = 22.5726,
    origin_lon: float = 88.3639,
    dest_lat: float = 20.4625,
    dest_lon: float = 85.8830,
) -> tuple[float, float, str, list[list[float]]]:
    """Fetch road transit hours, km, and GeoJSON polyline via OSRM -> Mapbox Directions -> fallback."""
    fallback_line = [[origin_lon, origin_lat], [dest_lon, dest_lat]]
    if get_replay_mode():
        road_km = round(haversine_km(origin_lat, origin_lon, dest_lat, dest_lon) * 1.28, 1)
        speed = 28.0 if dest_lat >= 25.0 else 42.0
        return round(max(1.5, road_km / speed), 2), road_km, "replay_corridor_baseline", fallback_line

    cur = get_settings()
    osrm_url = (
        f"{cur.osrm_base_url}/{origin_lon},{origin_lat};{dest_lon},{dest_lat}"
        "?overview=full&geometries=geojson"
    )
    if weather_service.circuit_breaker.allow_request("osrm", redis_store=redis_store):
        try:
            async with httpx.AsyncClient(timeout=cur.osrm_timeout_seconds) as client:
                resp = await client.get(osrm_url)
                resp.raise_for_status()
                data = resp.json()
                routes = data.get("routes") or []
                if routes:
                    weather_service.circuit_breaker.record_success("osrm", redis_store=redis_store)
                    dur_h = round(float(routes[0]["duration"]) / 3600.0, 2)
                    dist_km = round(float(routes[0]["distance"]) / 1000.0, 1)
                    coords = (routes[0].get("geometry") or {}).get("coordinates") or fallback_line
                    return dur_h, dist_km, "osrm_live", coords
                weather_service.circuit_breaker.record_failure("osrm", redis_store=redis_store)
        except Exception:
            weather_service.circuit_breaker.record_failure("osrm", redis_store=redis_store)

    if cur.mapbox_access_token:
        mb_url = (
            f"https://api.mapbox.com/directions/v5/mapbox/driving/"
            f"{origin_lon},{origin_lat};{dest_lon},{dest_lat}"
            f"?overview=full&geometries=geojson&access_token={cur.mapbox_access_token}"
        )
        try:
            async with httpx.AsyncClient(timeout=cur.osrm_timeout_seconds) as client:
                resp = await client.get(mb_url)
                resp.raise_for_status()
                data = resp.json()
                routes = data.get("routes") or []
                if routes:
                    dur_h = round(float(routes[0]["duration"]) / 3600.0, 2)
                    dist_km = round(float(routes[0]["distance"]) / 1000.0, 1)
                    coords = (routes[0].get("geometry") or {}).get("coordinates") or fallback_line
                    return dur_h, dist_km, "mapbox_directions_fallback", coords
        except Exception:
            pass

    if (
        abs(origin_lat - 22.5726) < 1e-4
        and abs(origin_lon - 88.3639) < 1e-4
        and abs(dest_lat - 20.4625) < 1e-4
        and abs(dest_lon - 85.8830) < 1e-4
    ):
        return 10.5, 440.0, "nh16_static_baseline", fallback_line

    road_km = round(haversine_km(origin_lat, origin_lon, dest_lat, dest_lon) * 1.25, 1)
    dur_h = round(max(0.5, road_km / 52.0), 2)
    return dur_h, road_km, "haversine_road_fallback", fallback_line


async def _fetch_route_eta(
    origin_lat: float = 22.5726,
    origin_lon: float = 88.3639,
    dest_lat: float = 20.4625,
    dest_lon: float = 85.8830,
) -> tuple[float, float, str]:
    """Fetch real road transit hours & km via OSRM -> Mapbox Directions -> circuity baseline fallback."""
    dur_h, dist_km, source, _ = await _fetch_route_with_geometry(origin_lat, origin_lon, dest_lat, dest_lon)
    return dur_h, dist_km, source


@app.get("/pre-dispatch", dependencies=[Depends(verify_qa_key)])
async def pre_dispatch_gate(
    corridor: str = Query("NH16", max_length=64),
    drug: str = Query("Trastuzumab", max_length=64),
    packaging: str = Query("EPS_GEL"),
    heatwave_demo: bool = Query(False),
    origin: str | None = Query(None, max_length=128),
    destination: str | None = Query(None, max_length=128),
    origin_lat: float = Query(22.5726, ge=-90.0, le=90.0),
    origin_lon: float = Query(88.3639, ge=-180.0, le=180.0),
    dest_lat: float = Query(20.4625, ge=-90.0, le=90.0),
    dest_lon: float = Query(85.8830, ge=-180.0, le=180.0),
) -> dict[str, Any]:
    """Pre-dispatch thermal, OSRM/Mapbox routing & conformal gating for any origin/destination."""
    if packaging not in VALID_PACKAGING_TIERS:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid packaging '{packaging}'. Must be one of {sorted(VALID_PACKAGING_TIERS)}.",
        )

    origin_label = origin or "Kolkata"
    dest_label = destination or "Cuttack"
    replay = get_replay_mode()
    if origin:
        try:
            origin_lat, origin_lon, origin_label = await weather_service.geocode_location_async(
                origin, async_client_cls=httpx.AsyncClient, replay_mode=replay
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    if destination:
        try:
            dest_lat, dest_lon, dest_label = await weather_service.geocode_location_async(
                destination, async_client_cls=httpx.AsyncClient, replay_mode=replay
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    (orig_weather, _), (weather_data, weather_source), (base_transit_h, distance_km, routing_source) = await asyncio.gather(
        _fetch_nh16_weather(origin_lat, origin_lon),
        _fetch_nh16_weather(dest_lat, dest_lon),
        _fetch_route_eta(origin_lat, origin_lon, dest_lat, dest_lon),
    )

    hourly = weather_data.get("hourly") or {}
    orig_hourly = orig_weather.get("hourly") or {}
    temps = [
        float(v)
        for v in ((hourly.get("temperature_2m") or [])[:24] + (orig_hourly.get("temperature_2m") or [])[:24])
        if v is not None
    ]
    solars = [
        float(v)
        for v in ((hourly.get("shortwave_radiation") or [])[:24] + (orig_hourly.get("shortwave_radiation") or [])[:24])
        if v is not None
    ]

    peak_amb_c = 46.0 if heatwave_demo else (max(temps) if temps else 42.0)
    peak_solar = max(solars) if solars else 900.0
    try:
        profile = get_molecule_profile(drug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    ml_res = ml_predictor.predict(
        t_amb_c=peak_amb_c,
        solar_w_m2=peak_solar,
        hour_of_day=13.0,
        lat=dest_lat,
        lon=dest_lon,
        fan_amps=1.15 if packaging == "ACTIVE_REEFER" else 0.0,
        door_open=0,
        packaging_tier=packaging,
    )
    phys_res = run_stage1_physics(
        air_temp=4.5,
        core_temp=4.2,
        fan_amps=1.15 if packaging == "ACTIVE_REEFER" else 0.0,
        door_open=0,
        light_exposed=0,
        t_amb_c=peak_amb_c,
        solar_w_m2=peak_solar,
        packaging_tier=packaging,
        delta_k_asset=ml_res.delta_k_asset,
    )

    redis_store.load_aci_state(aci_engine)
    aci_res = aci_engine.update_and_bound(
        operating_mode=phys_res.operating_mode,
        rta_hours_mean=phys_res.rta_hours_mean,
        delta_t_delay_hours=ml_res.delta_t_delay_hours,
        t_amb_c=peak_amb_c,
    )

    rtt_high_h = round(base_transit_h + ml_res.delta_t_delay_hours, 2)
    safety_required_h = round(rtt_high_h + 6.0, 2)
    dispatch_allowed = aci_res.rta_hours_low >= safety_required_h

    recommendation = (
        f"APPROVED: {packaging} meets NH-16 thermal margin "
        f"(RTA_low {aci_res.rta_hours_low:.1f}h >= RTT_high+6h {safety_required_h:.1f}h)."
    )
    recommended_packaging = packaging
    if not dispatch_allowed:
        if packaging == "EPS_GEL":
            recommended_packaging = "VIP_PCM"
            recommendation = (
                f"BLOCKED ({packaging}): RTA_low ({aci_res.rta_hours_low:.1f}h) < "
                f"RTT_high + 6h ({safety_required_h:.1f}h) at {peak_amb_c:.1f}C. "
                f"Upgrade to 60-hour VIP_PCM shipper or shift departure to overnight window (21:00-05:00 IST)."
            )
        else:
            recommended_packaging = "OVERNIGHT_ACTIVE_REEFER"
            recommendation = (
                f"BLOCKED ({packaging}): RTA_low ({aci_res.rta_hours_low:.1f}h) < "
                f"RTT_high + 6h ({safety_required_h:.1f}h) at {peak_amb_c:.1f}C. "
                f"Shift departure to overnight window (21:00-05:00 IST) or stage relay cooling at GDP hub."
            )

    return {
        "corridor": corridor,
        "origin": origin_label,
        "destination": dest_label,
        "origin_coords": [origin_lat, origin_lon],
        "dest_coords": [dest_lat, dest_lon],
        "drug": profile.name,
        "packaging_requested": packaging,
        "recommended_packaging": recommended_packaging,
        "heatwave_demo": heatwave_demo,
        "weather_source": weather_source,
        "routing_source": routing_source,
        "route_distance_km": distance_km,
        "base_transit_hours": base_transit_h,
        "peak_ambient_c": peak_amb_c,
        "peak_solar_w_m2": peak_solar,
        "t_sol_air_c": phys_res.t_sol_air_c,
        "rta_hours_mean": phys_res.rta_hours_mean,
        "rta_hours_low": aci_res.rta_hours_low,
        "rtt_high_hours": rtt_high_h,
        "safety_threshold_hours": safety_required_h,
        "dispatch_allowed": dispatch_allowed,
        "recommendation": recommendation,
        "aci_margin_hours": aci_res.quantile_margin_hours,
        "model_sha256": ml_res.model_sha256,
    }


@app.post("/demo/trigger/{scenario}")
async def trigger_demo_scenario(
    scenario: str,
    batch_id: str = Query("KOL-CTC-001", min_length=1, max_length=64, pattern=r"^[A-Za-z0-9._-]+$"),
    drug_name: str = Query("Trastuzumab"),
) -> dict[str, Any]:
    """One-click software stress controls (disabled when ALLOW_DEMO_ENDPOINTS=false)."""
    global demo_ambient_override_c

    cfg = get_settings()
    if not cfg.allow_demo_endpoints or cfg.env.lower() == "production":
        raise HTTPException(status_code=403, detail="Demo endpoints are disabled in production.")

    try:
        drug_name = get_molecule_profile(drug_name).name
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    now = datetime.now(timezone.utc)

    if scenario == "reset_batch":
        demo_ambient_override_c = None
        redis_store.set_demo_ambient_override(None)
        with get_session() as session:
            reset_batch_data(session, batch_id)
        await _publish_ws({"event": "batch_reset", "batch_id": batch_id})
        return {"scenario": scenario, "batch_id": batch_id, "status": "RESET_COMPLETE"}

    if scenario == "freeze_mkt_trap":
        packets: list[TelemetryPacket] = []
        for i in range(10):
            ts = (now + timedelta(seconds=i * 3)).isoformat()
            packets.append(
                TelemetryPacket(
                    batch_id=batch_id,
                    timestamp=ts,
                    air_temp=5.4,
                    core_temp=5.2,
                    fan_amps=1.15,
                    door_open=0,
                    light_exposed=0,
                    lat=20.4625,
                    lon=85.8830,
                    drug_name=drug_name,
                )
            )
        for i in range(10, 12):
            ts = (now + timedelta(seconds=i * 3)).isoformat()
            packets.append(
                TelemetryPacket(
                    batch_id=batch_id,
                    timestamp=ts,
                    air_temp=-3.1,
                    core_temp=-2.5,
                    fan_amps=1.25,
                    door_open=0,
                    light_exposed=0,
                    lat=20.4625,
                    lon=85.8830,
                    drug_name=drug_name,
                )
            )
        for i in range(12, 14):
            ts = (now + timedelta(seconds=i * 3)).isoformat()
            packets.append(
                TelemetryPacket(
                    batch_id=batch_id,
                    timestamp=ts,
                    air_temp=5.0,
                    core_temp=4.8,
                    fan_amps=1.15,
                    door_open=0,
                    light_exposed=0,
                    lat=20.4625,
                    lon=85.8830,
                    drug_name=drug_name,
                )
            )
        res = await ingest_telemetry_batch(packets)
        return {"scenario": scenario, **res}

    if scenario == "compressor_kill":
        pkt = TelemetryPacket(
            batch_id=batch_id,
            timestamp=now.isoformat(),
            air_temp=10.8,
            core_temp=6.2,
            fan_amps=0.0,
            door_open=0,
            light_exposed=0,
            lat=20.4625,
            lon=85.8830,
            drug_name=drug_name,
        )
        res = await ingest_telemetry(pkt)
        return {"scenario": scenario, **res}

    if scenario == "door_open_15m":
        pkt = TelemetryPacket(
            batch_id=batch_id,
            timestamp=now.isoformat(),
            air_temp=16.4,
            core_temp=5.1,
            fan_amps=1.1,
            door_open=1,
            light_exposed=1,
            lat=20.4625,
            lon=85.8830,
            drug_name=drug_name,
        )
        res = await ingest_telemetry(pkt)
        return {"scenario": scenario, **res}

    if scenario == "heatwave_46c":
        demo_ambient_override_c = 46.0
        redis_store.set_demo_ambient_override(46.0)
        pkt = TelemetryPacket(
            batch_id=batch_id,
            timestamp=now.isoformat(),
            air_temp=7.4,
            core_temp=6.6,
            fan_amps=1.18,
            door_open=0,
            light_exposed=0,
            lat=20.4625,
            lon=85.8830,
            drug_name=drug_name,
            ambient_temp_c=46.0,
            solar_w_m2=910.0,
        )
        res = await ingest_telemetry(pkt)
        return {"scenario": scenario, **res}

    raise HTTPException(
        status_code=404,
        detail=f"Unknown demo scenario '{scenario}'. Valid: freeze_mkt_trap, compressor_kill, door_open_15m, heatwave_46c, reset_batch",
    )


def _compute_dossier_payload_hash(dossier_data: dict[str, Any]) -> str:
    """Compute canonical SHA-256 over all clinical/ALCOA+/ML sections of an audit dossier."""
    canonical_payload = {
        "batch_summary": dossier_data["batch_summary"],
        "alcoa_hash_chain": dossier_data["alcoa_hash_chain"],
        "frozen_ml_integrity": dossier_data["frozen_ml_integrity"],
        "usp_mkt_vs_biological_rules": dossier_data["usp_mkt_vs_biological_rules"],
        "alerts_history": dossier_data["alerts_history"],
    }
    return hashlib.sha256(
        json.dumps(canonical_payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    ).hexdigest()


def _build_audit_dossier_with_session(session: Session, batch_id: str) -> dict[str, Any]:
    """Build ALCOA+ dossier dict within an active database session."""
    batch = get_batch_status(session, batch_id)
    if not batch:
        raise HTTPException(status_code=404, detail=f"Batch '{batch_id}' not found.")

    chain_check = verify_hash_chain(session, batch_id)
    rows = session.execute(
        select(
            telemetry_logs.c.core_temp,
            telemetry_logs.c.air_temp,
            telemetry_logs.c.regime_class,
            telemetry_logs.c.is_offline_sync,
            telemetry_logs.c.timestamp,
        )
        .where(telemetry_logs.c.batch_id == batch_id)
        .order_by(telemetry_logs.c.id.asc())
    ).mappings().all()

    alerts = session.execute(
        select(
            alerts_log.c.alert_type,
            alerts_log.c.is_active,
            alerts_log.c.message_en,
            alerts_log.c.shap_reason,
            alerts_log.c.created_at,
        )
        .where(alerts_log.c.batch_id == batch_id)
        .order_by(alerts_log.c.id.desc())
    ).mappings().all()

    latest_signoff = get_latest_qp_signoff(session, batch_id)

    core_temps = [float(r["core_temp"]) for r in rows]
    min_core = min(core_temps) if core_temps else None
    max_core = max(core_temps) if core_temps else None
    offline_count = sum(1 for r in rows if r["is_offline_sync"])
    mkt_c = float(batch["rolling_mkt_c"])
    mkt_trap_detected = (min_core is not None and min_core < 0.0 and 2.0 <= mkt_c <= 8.0)

    core_data = {
        "batch_summary": batch,
        "alcoa_hash_chain": chain_check,
        "frozen_ml_integrity": {
            "artifact": "models/residual_lgbm_v1.joblib",
            "sha256": ml_predictor.sha256,
            "online_weight_updates": False,
        },
        "usp_mkt_vs_biological_rules": {
            "rolling_mkt_c": mkt_c,
            "mkt_appears_green_2_to_8c": 2.0 <= mkt_c <= 8.0,
            "min_core_temp_c": min_core,
            "max_core_temp_c": max_core,
            "mkt_trap_detected": mkt_trap_detected,
            "offline_synced_packets": offline_count,
        },
        "alerts_history": [dict(a) for a in alerts],
    }
    current_dossier_hash = _compute_dossier_payload_hash(core_data)

    signoff_block = (
        {
            "recommended_disposition": batch["release_lane"],
            "lsfo_routing": batch["lsfo_priority"],
            "requires_human_qp_signature": batch["release_lane"] != "ZERO_TOUCH",
            "qp_name": latest_signoff["qp_name"],
            "qp_license_id": latest_signoff["qp_license_id"],
            "decision": latest_signoff["decision"],
            "dossier_sha256": latest_signoff["dossier_sha256"],
            "current_dossier_sha256": current_dossier_hash,
            "signature_valid_for_current_state": (
                latest_signoff["dossier_sha256"] == current_dossier_hash
            ),
            "signed_at": latest_signoff["signed_at"],
        }
        if latest_signoff
        else {
            "recommended_disposition": batch["release_lane"],
            "lsfo_routing": batch["lsfo_priority"],
            "requires_human_qp_signature": batch["release_lane"] != "ZERO_TOUCH",
            "qp_name": None,
            "qp_license_id": None,
            "decision": "PENDING_QP_REVIEW" if batch["release_lane"] != "ZERO_TOUCH" else "AUTO_ELIGIBLE",
            "current_dossier_sha256": current_dossier_hash,
            "signature_valid_for_current_state": False,
            "signed_at": None,
        }
    )

    return {
        "dossier_version": "ALCOA+-2.0",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "regulatory_framework": [
            "CDSCO Revised Schedule M",
            "CDSCO Draft GSDP",
            "USP <1079.2> Mean Kinetic Temperature",
            "EU GMP Draft Annex 22 (Static Frozen AI)",
            "EU GMP Annex 16 (QP Certification)",
        ],
        **core_data,
        "qa_qp_signoff_block": signoff_block,
    }


def _build_audit_dossier(batch_id: str, session: Session | None = None) -> dict[str, Any]:
    """Build ALCOA+ dossier dict from PostgreSQL/SQLite."""
    if session is not None:
        return _build_audit_dossier_with_session(session, batch_id)
    with get_session() as s:
        return _build_audit_dossier_with_session(s, batch_id)


@app.get("/audit-dossier/{batch_id}", dependencies=[Depends(verify_qa_key)])
def export_audit_dossier(batch_id: str) -> dict[str, Any]:
    """Export ALCOA+-compliant QA release/quarantine dossier."""
    return _build_audit_dossier(batch_id)


@app.get("/audit-dossier/{batch_id}/pdf", dependencies=[Depends(verify_qa_key)])
def export_audit_dossier_pdf(batch_id: str) -> Any:
    """Stream ALCOA+ ReportLab vector PDF audit dossier with X-Audit-SHA256 header."""
    from api_frontend import download_qa_pdf_api

    return download_qa_pdf_api(batch_id)


@app.post("/audit-dossier/{batch_id}/sign", dependencies=[Depends(verify_qa_key)])
def sign_audit_dossier(batch_id: str, req: QPSignoffRequest) -> dict[str, Any]:
    """Record an immutable EU GMP Annex 16 QP electronic signature."""
    with get_session() as session:
        acquire_batch_lock(session, batch_id)
        dossier = _build_audit_dossier(batch_id, session=session)
        if req.decision == "RELEASED":
            if dossier["batch_summary"]["release_lane"] == "QUARANTINE_LOCKOUT":
                raise HTTPException(
                    status_code=409,
                    detail="Cannot certify RELEASED on a batch locked on QUARANTINE_LOCKOUT.",
                )
            if not dossier["alcoa_hash_chain"]["valid"]:
                raise HTTPException(
                    status_code=409,
                    detail="Cannot certify RELEASED when ALCOA+ SHA-256 chain integrity is broken.",
                )
        dossier_hash = _compute_dossier_payload_hash(dossier)
        signoff = record_qp_signoff(
            session=session,
            batch_id=batch_id,
            qp_name=req.qp_name,
            qp_license_id=req.qp_license_id,
            decision=req.decision,
            notes=req.notes,
            dossier_sha256=dossier_hash,
        )
    return {"status": "SIGNED", "signoff": signoff}


@app.websocket("/ws/live")
async def websocket_live(websocket: WebSocket) -> None:
    """Push real-time batch_status, telemetry, and multilingual alerts to UI."""
    cur = get_settings()
    if cur.env.lower() == "production":
        token = websocket.headers.get("x-qa-key") or websocket.query_params.get("token")
        if not _keys_match(token, cur.qa_api_key):
            await websocket.close(code=1008)
            return
    await ws_manager.connect(websocket)
    try:
        while True:
            _ = await websocket.receive_text()
    except (WebSocketDisconnect, Exception):
        pass
    finally:
        ws_manager.disconnect(websocket)
