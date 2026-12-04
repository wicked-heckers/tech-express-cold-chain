"""SQLAlchemy 2.0 database layer (PostgreSQL primary + SQLite test fallback) with SHA-256 ALCOA+ chaining."""

from __future__ import annotations

import hashlib
import json
import os
import threading
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Iterator

from sqlalchemy import (
    Boolean,
    Column,
    Engine,
    Float,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    Text,
    create_engine,
    delete,
    event,
    func,
    inspect,
    select,
    text,
    update,
)
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session, sessionmaker

from config import get_settings
from physics_rta import haversine_km

GENESIS_HASH = "0" * 64

metadata = MetaData()

telemetry_logs = Table(
    "telemetry_logs",
    metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("batch_id", String(64), nullable=False),
    Column("timestamp", String(64), nullable=False),
    Column("air_temp", Float, nullable=False),
    Column("core_temp", Float, nullable=False),
    Column("fan_amps", Float, nullable=False),
    Column("door_open", Integer, nullable=False),
    Column("light_exposed", Integer, nullable=False),
    Column("lat", Float, nullable=False),
    Column("lon", Float, nullable=False),
    Column("is_offline_sync", Boolean, nullable=False, default=False),
    Column("regime_class", String(32), nullable=False),
    Column("prev_hash", String(64), nullable=False),
    Column("record_hash", String(64), nullable=False),
    Column("idempotency_key", String(128), nullable=True, unique=True),
    Column("device_ts_raw", String(64), nullable=True),
    Column("clock_skew_flag", Boolean, nullable=False, default=False),
    Column("rear_temp", Float, nullable=True),
    Column("shock_g", Float, nullable=False, default=0.0),
    Column("light_lux", Float, nullable=False, default=0.0),
    Column("is_valid_reading", Boolean, nullable=False, default=True),
    Column("source_mode", String(32), nullable=False, default="HTTP_LIVE"),
    Column("delta_core_1m", Float, nullable=False, default=0.0),
    Column("delta_air_1m", Float, nullable=False, default=0.0),
    Column("rolling_slope_5m", Float, nullable=False, default=0.0),
    Column("z_score_15m", Float, nullable=False, default=0.0),
    Column("air_core_spread_c", Float, nullable=False, default=0.0),
    Column("anomaly_type", String(48), nullable=False, default="NONE"),
    Column("tor_minutes_deducted", Float, nullable=False, default=0.0),
    Column("vibration_rms_g", Float, nullable=False, default=0.2),
    Column("max_tilt_deg", Float, nullable=False, default=0.0),
    Column("speed_kmh", Float, nullable=False, default=42.0),
    Column("ambient_c", Float, nullable=False, default=32.0),
    Column("comm_link", String(32), nullable=False, default="4G"),
)
Index("idx_telemetry_batch_ts", telemetry_logs.c.batch_id, telemetry_logs.c.timestamp, telemetry_logs.c.id)

batch_status = Table(
    "batch_status",
    metadata,
    Column("batch_id", String(64), primary_key=True),
    Column("drug_name", String(64), nullable=False),
    Column("packaging_tier", String(32), nullable=False),
    Column("tor_remaining_min", Float, nullable=False),
    Column("rta_hours_mean", Float, nullable=False),
    Column("rta_hours_low", Float, nullable=False),
    Column("rolling_mkt_c", Float, nullable=False),
    Column("status", String(32), nullable=False),
    Column("release_lane", String(32), nullable=False),
    Column("lsfo_priority", String(32), nullable=False),
    Column("active_scenario", String(32), nullable=False, default="reset"),
    Column("max_gap_minutes", Float, nullable=False, default=0.0),
    Column("latest_packet_timestamp", String(64), nullable=True),
    Column("updated_at", String(64), nullable=False),
    Column("tor_budget_minutes", Float, nullable=False, default=0.0),
    Column("tor_consumed_minutes", Float, nullable=False, default=0.0),
    Column("tor_clock_started_utc", String(64), nullable=True),
    Column("projected_expiry_utc", String(64), nullable=True),
    Column("freeze_locked", Boolean, nullable=False, default=False),
    Column("ceiling_breached", Boolean, nullable=False, default=False),
    Column("agitation_locked", Boolean, nullable=False, default=False),
    Column("tamper_flag_count", Integer, nullable=False, default=0),
    Column("usability_verdict", String(48), nullable=False, default="OPTIMAL_COLD_CHAIN"),
)

alerts_log = Table(
    "alerts_log",
    metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("batch_id", String(64), nullable=False),
    Column("alert_type", String(48), nullable=False),
    Column("dedup_key", String(128), nullable=False),
    Column("is_active", Integer, nullable=False, default=1),
    Column("message_en", Text, nullable=False),
    Column("message_od", Text, nullable=False),
    Column("message_hi", Text, nullable=False),
    Column("message_bn", Text, nullable=False, default=""),
    Column("shap_reason", Text, nullable=False),
    Column("created_at", String(64), nullable=False),
)
Index("idx_alerts_dedup_active", alerts_log.c.dedup_key, alerts_log.c.is_active)

qp_signoffs = Table(
    "qp_signoffs",
    metadata,
    Column("id", Integer, primary_key=True, autoincrement=True),
    Column("batch_id", String(64), nullable=False),
    Column("qp_name", String(128), nullable=False),
    Column("qp_license_id", String(64), nullable=False),
    Column("decision", String(32), nullable=False),
    Column("notes", Text, nullable=False, default=""),
    Column("dossier_sha256", String(64), nullable=False),
    Column("signed_at", String(64), nullable=False),
)

batches_manifest = Table(
    "batches_manifest",
    metadata,
    Column("batch_id", String(64), primary_key=True),
    Column("drug_name", String(64), nullable=False),
    Column("packaging_tier", String(32), nullable=False),
    Column("corridor_id", String(32), nullable=False, default="NH-16"),
    Column("origin", String(64), nullable=False, default="Kolkata"),
    Column("destination", String(64), nullable=False, default="Cuttack"),
    Column("sensor_id", String(64), nullable=False, default="SENS-CORE-01"),
    Column("frontend_tier", String(48), nullable=True),
    Column("lot_number", String(64), nullable=True),
    Column("carton_qr_code", String(128), nullable=True),
    Column("formulation_brand", String(128), nullable=True),
    Column("created_at", String(64), nullable=False),
)
Index("idx_manifest_lot_number", batches_manifest.c.lot_number)

drugs_catalog = Table(
    "drugs_catalog",
    metadata,
    Column("drug_id", String(64), primary_key=True),
    Column("display_name", String(128), nullable=False),
    Column("brand_ref", String(128), nullable=False),
    Column("nominal_min_c", Float, nullable=False, default=2.0),
    Column("nominal_max_c", Float, nullable=False, default=8.0),
    Column("hard_freeze_lockout_c", Float, nullable=False, default=0.0),
    Column("tor_policy", String(48), nullable=False),
    Column("tor_max_c", Float, nullable=False),
    Column("ceiling_lockout_c", Float, nullable=False),
    Column("tor_budget_minutes", Float, nullable=False, default=0.0),
    Column("allow_re_refrigeration", Boolean, nullable=False, default=True),
    Column("requires_formulation_check", Boolean, nullable=False, default=False),
    Column("shake_sensitive", Boolean, nullable=False, default=True),
    Column("light_sensitive", Boolean, nullable=False, default=True),
    Column("agitation_shock_limit_g", Float, nullable=False, default=4.0),
    Column("agitation_rms_limit_g", Float, nullable=False, default=1.2),
    Column("max_tilt_deg", Float, nullable=False, default=45.0),
    Column("max_lux", Float, nullable=False, default=500.0),
    Column("label_reference_note", Text, nullable=False, default=""),
    Column("is_custom_formulation", Boolean, nullable=False, default=False),
)

excursion_segments = Table(
    "excursion_segments",
    metadata,
    Column("segment_id", Integer, primary_key=True, autoincrement=True),
    Column("batch_id", String(64), nullable=False),
    Column("segment_type", String(48), nullable=False),
    Column("severity", String(24), nullable=False),
    Column("start_ts_utc", String(64), nullable=False),
    Column("end_ts_utc", String(64), nullable=False),
    Column("duration_minutes", Float, nullable=False, default=1.0),
    Column("start_temp_c", Float, nullable=False),
    Column("peak_temp_c", Float, nullable=False),
    Column("min_temp_c", Float, nullable=False),
    Column("max_rate_c_per_min", Float, nullable=False, default=0.0),
    Column("peak_shock_g", Float, nullable=False, default=0.0),
    Column("tor_minutes_deducted", Float, nullable=False, default=0.0),
    Column("summary_reason", Text, nullable=False, default=""),
    Column("chart_color_hex", String(16), nullable=False, default="#D97706"),
    Column("is_active", Boolean, nullable=False, default=True),
)
Index("idx_segments_batch_start", excursion_segments.c.batch_id, excursion_segments.c.start_ts_utc)

cold_rooms_directory = Table(
    "cold_rooms_directory",
    metadata,
    Column("node_id", String(64), primary_key=True),
    Column("name", String(128), nullable=False),
    Column("district", String(64), nullable=False),
    Column("state", String(64), nullable=False),
    Column("corridor_id", String(32), nullable=False),
    Column("lat", Float, nullable=False),
    Column("lon", Float, nullable=False),
    Column("facility_type", String(48), nullable=False),
    Column("is_gdp_licensed", Boolean, nullable=False, default=False),
    Column("compliance_status", String(32), nullable=False, default="ACTIVE"),
    Column("backup_dg_hours", Integer, nullable=False, default=0),
    Column("available_pcm_bricks", Integer, nullable=False, default=0),
    Column("hospital_target", String(128), nullable=False, default=""),
)

sensors_registry = Table(
    "sensors_registry",
    metadata,
    Column("sensor_id", String(64), primary_key=True),
    Column("probe_role", String(32), nullable=False),
    Column("battery_chemistry", String(32), nullable=False),
    Column("nabl_cert_number", String(64), nullable=False),
    Column("nabl_expiry_utc", String(64), nullable=False),
    Column("accuracy_c", Float, nullable=False, default=0.5),
)

_engine_cache: dict[str, Engine] = {}
_sessionmaker_cache: dict[str, sessionmaker] = {}
_sqlite_batch_locks: dict[str, threading.RLock] = {}
_sqlite_locks_guard = threading.Lock()


def _get_sqlite_lock(lock_key: str) -> threading.RLock:
    with _sqlite_locks_guard:
        if lock_key not in _sqlite_batch_locks:
            _sqlite_batch_locks[lock_key] = threading.RLock()
        return _sqlite_batch_locks[lock_key]


def get_database_url() -> str:
    """Resolve DATABASE_URL from environment or settings."""
    if os.environ.get("DATABASE_URL"):
        return os.environ["DATABASE_URL"]
    if os.environ.get("COLDCHAIN_DB_PATH"):
        return f"sqlite:///{os.environ['COLDCHAIN_DB_PATH']}"
    return get_settings().database_url


def get_engine(db_url: str | None = None) -> Engine:
    """Return cached SQLAlchemy Engine for the active database URL."""
    url = db_url or get_database_url()
    if url not in _engine_cache:
        is_sqlite = url.startswith("sqlite")
        connect_args = {"check_same_thread": False, "timeout": 30.0} if is_sqlite else {}
        engine = create_engine(
            url,
            connect_args=connect_args,
            pool_pre_ping=True,
            future=True,
        )
        if is_sqlite:
            @event.listens_for(engine, "connect")
            def _set_sqlite_pragma(dbapi_conn, _conn_record):
                cursor = dbapi_conn.cursor()
                cursor.execute("PRAGMA journal_mode=WAL;")
                cursor.execute("PRAGMA busy_timeout=30000;")
                cursor.execute("PRAGMA foreign_keys=ON;")
                cursor.close()
        _engine_cache[url] = engine
    return _engine_cache[url]


@contextmanager
def get_session(db_url: str | None = None) -> Iterator[Session]:
    """Yield a transactional SQLAlchemy Session."""
    url = db_url or get_database_url()
    engine = get_engine(url)
    if url not in _sessionmaker_cache:
        _sessionmaker_cache[url] = sessionmaker(bind=engine, expire_on_commit=False, future=True)
    session = _sessionmaker_cache[url]()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        for lock in reversed(session.info.pop("_batch_locks", [])):
            lock.release()
        session.close()


def acquire_batch_lock(session: Session, batch_id: str) -> None:
    """Serialize per-batch reads and writes on both PostgreSQL and SQLite."""
    dialect = session.bind.dialect.name if session.bind else "sqlite"
    if dialect == "postgresql":
        lock_key = int(hashlib.sha256(batch_id.encode("utf-8")).hexdigest()[:15], 16)
        session.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": lock_key})
        return

    held_keys: set[str] = session.info.setdefault("_batch_lock_keys", set())
    db_key = f"{session.bind.url if session.bind else 'sqlite'}:{batch_id}"
    if db_key in held_keys:
        return
    lock = _get_sqlite_lock(db_key)
    lock.acquire()
    held_keys.add(db_key)
    session.info.setdefault("_batch_locks", []).append(lock)
    if not session.in_transaction():
        session.connection().exec_driver_sql("BEGIN IMMEDIATE")


def _ensure_migrations(engine: Engine) -> None:
    """Apply additive schema migrations for existing DB volumes."""
    inspector = inspect(engine)
    if inspector.has_table("batch_status"):
        cols = {c["name"] for c in inspector.get_columns("batch_status")}
        with engine.begin() as conn:
            if "latest_packet_timestamp" not in cols:
                conn.execute(text("ALTER TABLE batch_status ADD COLUMN latest_packet_timestamp VARCHAR(64)"))
            if "max_gap_minutes" not in cols:
                conn.execute(text("ALTER TABLE batch_status ADD COLUMN max_gap_minutes FLOAT NOT NULL DEFAULT 0.0"))
            if "active_scenario" not in cols:
                conn.execute(text("ALTER TABLE batch_status ADD COLUMN active_scenario VARCHAR(32) NOT NULL DEFAULT 'reset'"))
            bs_additions = {
                "tor_budget_minutes": "FLOAT NOT NULL DEFAULT 0.0",
                "tor_consumed_minutes": "FLOAT NOT NULL DEFAULT 0.0",
                "tor_clock_started_utc": "VARCHAR(64)",
                "projected_expiry_utc": "VARCHAR(64)",
                "freeze_locked": "BOOLEAN NOT NULL DEFAULT FALSE",
                "ceiling_breached": "BOOLEAN NOT NULL DEFAULT FALSE",
                "agitation_locked": "BOOLEAN NOT NULL DEFAULT FALSE",
                "tamper_flag_count": "INTEGER NOT NULL DEFAULT 0",
                "usability_verdict": "VARCHAR(48) NOT NULL DEFAULT 'OPTIMAL_COLD_CHAIN'",
            }
            for col_name, col_def in bs_additions.items():
                if col_name not in cols:
                    conn.execute(text(f"ALTER TABLE batch_status ADD COLUMN {col_name} {col_def}"))

    if inspector.has_table("batches_manifest"):
        m_cols = {c["name"] for c in inspector.get_columns("batches_manifest")}
        with engine.begin() as conn:
            if "corridor_id" not in m_cols:
                conn.execute(text("ALTER TABLE batches_manifest ADD COLUMN corridor_id VARCHAR(32) NOT NULL DEFAULT 'NH-16'"))
            if "sensor_id" not in m_cols:
                conn.execute(text("ALTER TABLE batches_manifest ADD COLUMN sensor_id VARCHAR(64) NOT NULL DEFAULT 'SENS-CORE-01'"))
            if "frontend_tier" not in m_cols:
                conn.execute(text("ALTER TABLE batches_manifest ADD COLUMN frontend_tier VARCHAR(48)"))
            if "lot_number" not in m_cols:
                conn.execute(text("ALTER TABLE batches_manifest ADD COLUMN lot_number VARCHAR(64)"))
            if "carton_qr_code" not in m_cols:
                conn.execute(text("ALTER TABLE batches_manifest ADD COLUMN carton_qr_code VARCHAR(128)"))
            if "formulation_brand" not in m_cols:
                conn.execute(text("ALTER TABLE batches_manifest ADD COLUMN formulation_brand VARCHAR(128)"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS idx_manifest_lot_number ON batches_manifest(lot_number)"))

    if inspector.has_table("alerts_log"):
        a_cols = {c["name"] for c in inspector.get_columns("alerts_log")}
        if "message_bn" not in a_cols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE alerts_log ADD COLUMN message_bn TEXT NOT NULL DEFAULT ''"))

    if inspector.has_table("telemetry_logs"):
        t_cols = {c["name"] for c in inspector.get_columns("telemetry_logs")}
        additions = {
            "idempotency_key": "VARCHAR(128)",
            "device_ts_raw": "VARCHAR(64)",
            "clock_skew_flag": "BOOLEAN NOT NULL DEFAULT FALSE",
            "rear_temp": "FLOAT",
            "shock_g": "FLOAT NOT NULL DEFAULT 0.0",
            "light_lux": "FLOAT NOT NULL DEFAULT 0.0",
            "is_valid_reading": "BOOLEAN NOT NULL DEFAULT TRUE",
            "source_mode": "VARCHAR(32) NOT NULL DEFAULT 'HTTP_LIVE'",
            "delta_core_1m": "FLOAT NOT NULL DEFAULT 0.0",
            "delta_air_1m": "FLOAT NOT NULL DEFAULT 0.0",
            "rolling_slope_5m": "FLOAT NOT NULL DEFAULT 0.0",
            "z_score_15m": "FLOAT NOT NULL DEFAULT 0.0",
            "air_core_spread_c": "FLOAT NOT NULL DEFAULT 0.0",
            "anomaly_type": "VARCHAR(48) NOT NULL DEFAULT 'NONE'",
            "tor_minutes_deducted": "FLOAT NOT NULL DEFAULT 0.0",
            "vibration_rms_g": "FLOAT NOT NULL DEFAULT 0.2",
            "max_tilt_deg": "FLOAT NOT NULL DEFAULT 0.0",
            "speed_kmh": "FLOAT NOT NULL DEFAULT 42.0",
            "ambient_c": "FLOAT NOT NULL DEFAULT 32.0",
            "comm_link": "VARCHAR(32) NOT NULL DEFAULT '4G'",
        }
        with engine.begin() as conn:
            for col_name, col_def in additions.items():
                if col_name not in t_cols:
                    conn.execute(text(f"ALTER TABLE telemetry_logs ADD COLUMN {col_name} {col_def}"))
            conn.execute(
                text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS idx_telemetry_idempotency_key "
                    "ON telemetry_logs(idempotency_key)"
                )
            )


def install_immutability_trigger(engine: Engine) -> None:
    """Install database-level append-only triggers blocking UPDATE/DELETE on telemetry_logs."""
    dialect = engine.dialect.name
    with engine.begin() as conn:
        if dialect == "postgresql":
            conn.execute(
                text(
                    """
                    CREATE OR REPLACE FUNCTION block_telemetry_mutation() RETURNS trigger AS $$
                    BEGIN
                        RAISE EXCEPTION 'ALCOA+ VIOLATION: telemetry_logs is append-only (UPDATE/DELETE forbidden)';
                    END;
                    $$ LANGUAGE plpgsql;
                    """
                )
            )
            conn.execute(
                text(
                    """
                    DO $$
                    BEGIN
                        IF NOT EXISTS (
                            SELECT 1 FROM pg_trigger WHERE tgname = 'trg_telemetry_immutable'
                        ) THEN
                            CREATE TRIGGER trg_telemetry_immutable
                            BEFORE UPDATE OR DELETE ON telemetry_logs
                            FOR EACH ROW EXECUTE FUNCTION block_telemetry_mutation();
                        END IF;
                    END $$;
                    """
                )
            )
        else:
            conn.execute(
                text(
                    """
                    CREATE TRIGGER IF NOT EXISTS trg_telemetry_immutable_update
                    BEFORE UPDATE ON telemetry_logs
                    BEGIN
                        SELECT RAISE(ABORT, 'ALCOA+ VIOLATION: telemetry_logs is append-only');
                    END;
                    """
                )
            )
            conn.execute(
                text(
                    """
                    CREATE TRIGGER IF NOT EXISTS trg_telemetry_immutable_delete
                    BEFORE DELETE ON telemetry_logs
                    BEGIN
                        SELECT RAISE(ABORT, 'ALCOA+ VIOLATION: telemetry_logs is append-only');
                    END;
                    """
                )
            )


def seed_sensors_registry(engine: Engine) -> None:
    """Idempotently seed NABL-calibrated LiSOCl2 / LiFePO4 Eastern India telemetry probes."""
    default_sensors = [
        ("SENS-GW-NH16-01", "CAB_GATEWAY", "LiFePO4", "NABL-TC-6601-KOL", "2027-06-30T23:59:59+00:00", 0.3),
        ("SENS-CORE-01", "GLYCOL_CORE", "LiSOCl2", "NABL-TC-6602-KOL", "2027-06-30T23:59:59+00:00", 0.25),
        ("SENS-AIR-01", "EVAP_AIR", "LiSOCl2", "NABL-TC-6603-KOL", "2027-06-30T23:59:59+00:00", 0.35),
        ("SENS-REAR-01", "REAR_DOOR", "LiSOCl2", "NABL-TC-6604-KOL", "2027-06-30T23:59:59+00:00", 0.35),
        ("SENS-CT-01", "CT_CLAMP", "LiFePO4", "NABL-CT-1020-KOL", "2027-06-30T23:59:59+00:00", 0.5),
        ("SENS-EXPIRED-01", "GLYCOL_CORE", "LiSOCl2", "NABL-EXP-2024-01", "2025-01-01T00:00:00+00:00", 0.3),
    ]
    insert_fn = pg_insert if engine.dialect.name == "postgresql" else sqlite_insert
    with engine.begin() as conn:
        for sid, role, chem, cert, exp, acc in default_sensors:
            stmt = insert_fn(sensors_registry).values(
                sensor_id=sid,
                probe_role=role,
                battery_chemistry=chem,
                nabl_cert_number=cert,
                nabl_expiry_utc=exp,
                accuracy_c=acc,
            )
            stmt = stmt.on_conflict_do_nothing(index_elements=["sensor_id"])
            conn.execute(stmt)


def list_sensors_nabl(session: Session) -> list[dict[str, Any]]:
    """List all registered IoT probes with real-time NABL validity (>= 48h headroom & <= 0.5C)."""
    rows = session.execute(select(sensors_registry).order_by(sensors_registry.c.sensor_id)).mappings().all()
    cutoff = datetime.now(timezone.utc) + timedelta(hours=48)
    items: list[dict[str, Any]] = []
    for r in rows:
        exp_raw = str(r["nabl_expiry_utc"])
        exp_dt = datetime.fromisoformat(exp_raw.replace("Z", "+00:00"))
        if exp_dt.tzinfo is None:
            exp_dt = exp_dt.replace(tzinfo=timezone.utc)
        valid = exp_dt > cutoff and float(r["accuracy_c"]) <= 0.5
        items.append(
            {
                "sensorId": r["sensor_id"],
                "probeRole": r["probe_role"],
                "batteryChemistry": r["battery_chemistry"],
                "nablCertNumber": r["nabl_cert_number"],
                "nablExpiryUtc": exp_raw,
                "nablExpiry": exp_raw[:10],
                "accuracyC": float(r["accuracy_c"]),
                "nablValid": valid,
            }
        )
    return items


def get_sensor_nabl(session: Session, sensor_id: str | None) -> dict[str, Any] | None:
    """Fetch a single sensor probe's NABL metadata by ID."""
    if not sensor_id:
        return None
    for s in list_sensors_nabl(session):
        if s["sensorId"] == sensor_id:
            return s
    return None


def validate_sensors_nabl(session: Session, sensor_ids: list[str]) -> list[str]:
    """Enforce NABL cryptographic expiry (> now + 48h) and accuracy <= 0.5C."""
    errors: list[str] = []
    cutoff = datetime.now(timezone.utc) + timedelta(hours=48)
    for sid in sensor_ids:
        row = session.execute(
            select(sensors_registry).where(sensors_registry.c.sensor_id == sid)
        ).mappings().first()
        if not row:
            errors.append(f"Sensor '{sid}' not registered in NABL sensors_registry.")
            continue
        exp_dt = datetime.fromisoformat(str(row["nabl_expiry_utc"]).replace("Z", "+00:00"))
        if exp_dt.tzinfo is None:
            exp_dt = exp_dt.replace(tzinfo=timezone.utc)
        if exp_dt <= cutoff:
            errors.append(
                f"Sensor '{sid}' NABL cert {row['nabl_cert_number']} expired or expires within 48h."
            )
        if float(row["accuracy_c"]) > 0.5:
            errors.append(f"Sensor '{sid}' accuracy {row['accuracy_c']}C exceeds WHO ±0.5C limit.")
    return errors


def seed_cold_rooms_directory(engine: Engine) -> None:
    """Idempotently seed GDP-licensed hubs and blacklisted agri potato stores across Eastern India."""
    rows = [
        # Licensed GDP Pharma CFAs & Tertiary Oncology Pharmacies
        ("GDP-KOL-01", "Kolkata Park Circus GDP CFA", "Kolkata", "West Bengal", "NH-16", 22.5448, 88.3665, "GDP_CFA_HUB", True, "ACTIVE", 48, 80, "Tata Medical Center Kolkata"),
        ("GDP-KOL-02", "Tata Medical Center Oncology Pharmacy", "New Town", "West Bengal", "NH-16", 22.5754, 88.4798, "TERTIARY_HOSPITAL_PHARMACY", True, "ACTIVE", 72, 60, "Tata Medical Center Kolkata"),
        ("GDP-BLS-01", "Balasore GDP Cold Hub", "Balasore", "Odisha", "NH-16", 21.4942, 86.9336, "GDP_CFA_HUB", True, "ACTIVE", 36, 40, "AHPGIC Cuttack"),
        ("GDP-CTC-01", "Cuttack Manguli GDP Pharma CFA Hub", "Cuttack", "Odisha", "NH-16", 20.5140, 85.9180, "GDP_CFA_HUB", True, "ACTIVE", 48, 90, "AHPGIC Cuttack"),
        ("GDP-BBS-01", "Bhubaneswar Mancheswar GDP Biologics Depot", "Khordha", "Odisha", "NH-16", 20.2961, 85.8545, "GDP_CFA_HUB", True, "ACTIVE", 48, 70, "AIIMS Bhubaneswar"),
        ("GDP-DHN-01", "Dhanbad Saraidhela GDP Pharma Depot", "Dhanbad", "Jharkhand", "NH-19", 23.8124, 86.4472, "GDP_CFA_HUB", True, "ACTIVE", 36, 45, "AIIMS Patna"),
        ("GDP-PAT-01", "Patna Kankarbagh GDP Pharma CFA", "Patna", "Bihar", "NH-19", 25.5941, 85.1376, "GDP_CFA_HUB", True, "ACTIVE", 48, 75, "AIIMS Patna"),
        ("GDP-RNC-01", "Ranchi Namkum GDP Biologics Hub", "Ranchi", "Jharkhand", "NH-19", 23.3441, 85.3696, "GDP_CFA_HUB", True, "ACTIVE", 36, 40, "RIMS Ranchi"),
        ("GDP-SLG-01", "Siliguri Sevoke Road GDP CFA", "Darjeeling", "West Bengal", "NH-12-27", 26.7271, 88.4312, "GDP_CFA_HUB", True, "ACTIVE", 48, 55, "North Bengal Medical College"),
        ("GDP-GHY-01", "Guwahati Ulubari GDP Pharma Depot", "Kamrup", "Assam", "NH-12-27", 26.1731, 91.7510, "GDP_CFA_HUB", True, "ACTIVE", 48, 65, "GMCH Guwahati"),
        # Blacklisted non-GDP agricultural / potato cold storages (MUST NEVER enter rescue plans)
        ("AGRI-HGL-01", "Hooghly Arambagh Potato Cold Store", "Hooghly", "West Bengal", "NH-16", 22.8800, 87.7830, "AGRI_POTATO_STORE", False, "BLACKLISTED", 4, 0, ""),
        ("AGRI-HGL-02", "Hooghly Tarakeswar Agro Storage", "Hooghly", "West Bengal", "NH-19", 22.8886, 88.0145, "AGRI_POTATO_STORE", False, "BLACKLISTED", 4, 0, ""),
        ("AGRI-BWN-01", "Burdwan Kalna Tuber Warehouse", "Purba Bardhaman", "West Bengal", "NH-19", 23.2200, 88.3700, "AGRI_POTATO_STORE", False, "BLACKLISTED", 6, 0, ""),
        ("AGRI-NLD-01", "Nalanda Biharsharif Agri Potato Store", "Nalanda", "Bihar", "NH-19", 25.1982, 85.5239, "AGRI_POTATO_STORE", False, "BLACKLISTED", 2, 0, ""),
        ("AGRI-BLS-01", "Balasore Remuna Potato Godown", "Balasore", "Odisha", "NH-16", 21.5250, 86.8800, "AGRI_POTATO_STORE", False, "BLACKLISTED", 2, 0, ""),
    ]
    insert_fn = pg_insert if engine.dialect.name == "postgresql" else sqlite_insert
    with engine.begin() as conn:
        for (nid, name, dist, st, cor, lat, lon, ftype, gdp, comp, dg, pcm, hosp) in rows:
            stmt = insert_fn(cold_rooms_directory).values(
                node_id=nid,
                name=name,
                district=dist,
                state=st,
                corridor_id=cor,
                lat=lat,
                lon=lon,
                facility_type=ftype,
                is_gdp_licensed=gdp,
                compliance_status=comp,
                backup_dg_hours=dg,
                available_pcm_bricks=pcm,
                hospital_target=hosp,
            )
            stmt = stmt.on_conflict_do_nothing(index_elements=["node_id"])
            conn.execute(stmt)


def query_gdp_rescue_nodes(
    session: Session,
    lat: float,
    lon: float,
    radius_km: float = 150.0,
    avg_speed_kmh: float = 40.0,
    batch_id: str | None = None,
) -> dict[str, Any]:
    """Query strictly GDP-licensed active transfer nodes, excluding all agri/potato cold stores."""
    all_nodes = session.execute(select(cold_rooms_directory)).mappings().all()
    verified: list[dict[str, Any]] = []
    excluded_agri = 0

    for row in all_nodes:
        straight_km = haversine_km(lat, lon, float(row["lat"]), float(row["lon"]))
        road_km = round(straight_km * 1.28, 2)  # Indian highway circuity factor
        if road_km > radius_km:
            continue
        if (
            row["facility_type"] == "AGRI_POTATO_STORE"
            or not bool(row["is_gdp_licensed"])
            or row["compliance_status"] != "ACTIVE"
        ):
            excluded_agri += 1
            continue
        verified.append(
            {
                "node_id": row["node_id"],
                "name": row["name"],
                "district": row["district"],
                "state": row["state"],
                "corridor_id": row["corridor_id"],
                "lat": float(row["lat"]),
                "lon": float(row["lon"]),
                "facility_type": row["facility_type"],
                "is_gdp_licensed": True,
                "compliance_status": row["compliance_status"],
                "backup_dg_hours": int(row["backup_dg_hours"]),
                "available_pcm_bricks": int(row["available_pcm_bricks"]),
                "hospital_target": row["hospital_target"],
                "road_distance_km": road_km,
                "eta_hours": round(road_km / max(10.0, avg_speed_kmh), 2),
            }
        )

    verified.sort(key=lambda x: x["eta_hours"])
    desert = len(verified) == 0
    result: dict[str, Any] = {
        "verified_gdp_nodes": verified,
        "excluded_agri_count": excluded_agri,
        "rural_rescue_desert": desert,
        "fallback_action": "QUARANTINE_ON_ARRIVAL_AND_INSURANCE_TRIGGER" if desert else "DIVERT_TO_GDP_HUB",
    }
    if desert:
        result["insurance_evidence"] = {
            "scheme": "IRDAI_SANDBOX_OR_GIFT_IFSC_PARAMETRIC",
            "trigger_type": "DUAL_TRIGGER_DELAY_PLUS_RESCUE_DESERT",
            "batch_id": batch_id or "UNASSIGNED",
            "coordinates": [round(lon, 4), round(lat, 4)],
            "radius_km": radius_km,
            "captured_at_utc": datetime.now(timezone.utc).isoformat(),
        }
    return result


def seed_drugs_catalog(engine: Engine) -> None:
    """Idempotently seed the 6 exact clinical biologic stability profiles from live data.md."""
    rows = [
        {
            "drug_id": "trastuzumab",
            "display_name": "Trastuzumab (Herceptin / Biosimilars)",
            "brand_ref": "Herceptin (default strict) / Trazimera (biosimilar)",
            "nominal_min_c": 2.0,
            "nominal_max_c": 8.0,
            "hard_freeze_lockout_c": 0.0,
            "tor_policy": "FORMULATION_DEPENDENT",
            "tor_max_c": 8.0,
            "ceiling_lockout_c": 8.0,
            "tor_budget_minutes": 0.0,
            "allow_re_refrigeration": False,
            "requires_formulation_check": True,
            "shake_sensitive": True,
            "light_sensitive": True,
            "agitation_shock_limit_g": 4.0,
            "agitation_rms_limit_g": 1.2,
            "max_tilt_deg": 45.0,
            "max_lux": 500.0,
            "label_reference_note": "Default strict 2–8°C fail-closed until specific manufacturer/biosimilar formulation is verified (e.g., Trazimera allows up to 30°C single period; Herceptin unopened requires manufacturer stability assessment).",
            "is_custom_formulation": False,
        },
        {
            "drug_id": "adalimumab",
            "display_name": "Adalimumab (Humira)",
            "brand_ref": "Humira / Biosimilars",
            "nominal_min_c": 2.0,
            "nominal_max_c": 8.0,
            "hard_freeze_lockout_c": 0.0,
            "tor_policy": "SINGLE_PERIOD_TOR",
            "tor_max_c": 25.0,
            "ceiling_lockout_c": 25.0,
            "tor_budget_minutes": 20160.0,
            "allow_re_refrigeration": False,
            "requires_formulation_check": False,
            "shake_sensitive": True,
            "light_sensitive": True,
            "agitation_shock_limit_g": 4.5,
            "agitation_rms_limit_g": 1.5,
            "max_tilt_deg": 45.0,
            "max_lux": 500.0,
            "label_reference_note": "Up to 25°C for 14 days (20,160 min) protected from light; single continuous period—cannot be reset by re-refrigeration.",
            "is_custom_formulation": False,
        },
        {
            "drug_id": "insulin_glargine",
            "display_name": "Insulin Glargine (Lantus)",
            "brand_ref": "Lantus",
            "nominal_min_c": 2.0,
            "nominal_max_c": 8.0,
            "hard_freeze_lockout_c": 0.0,
            "tor_policy": "CONDITIONAL_TOR",
            "tor_max_c": 30.0,
            "ceiling_lockout_c": 37.0,
            "tor_budget_minutes": 40320.0,
            "allow_re_refrigeration": True,
            "requires_formulation_check": False,
            "shake_sensitive": False,
            "light_sensitive": True,
            "agitation_shock_limit_g": 6.0,
            "agitation_rms_limit_g": 2.5,
            "max_tilt_deg": 60.0,
            "max_lux": 500.0,
            "label_reference_note": "Up to 30°C for 28 days (40,320 min) under specified unopened/in-use conditions; hard discard > 37.0°C or if frozen.",
            "is_custom_formulation": False,
        },
        {
            "drug_id": "bevacizumab",
            "display_name": "Bevacizumab (Avastin)",
            "brand_ref": "Avastin",
            "nominal_min_c": 2.0,
            "nominal_max_c": 8.0,
            "hard_freeze_lockout_c": 0.0,
            "tor_policy": "STRICT_NO_RT_ASSUMPTION",
            "tor_max_c": 8.0,
            "ceiling_lockout_c": 8.0,
            "tor_budget_minutes": 0.0,
            "allow_re_refrigeration": False,
            "requires_formulation_check": False,
            "shake_sensitive": True,
            "light_sensitive": True,
            "agitation_shock_limit_g": 4.0,
            "agitation_rms_limit_g": 1.2,
            "max_tilt_deg": 45.0,
            "max_lux": 500.0,
            "label_reference_note": "Strict 2–8°C; do not assume RT allowance for unopened vials. Any >8.0°C core excursion triggers QUARANTINE_HOLD + manufacturer stability query.",
            "is_custom_formulation": False,
        },
        {
            "drug_id": "rituximab",
            "display_name": "Rituximab (Rituxan)",
            "brand_ref": "Rituxan / Biosimilars",
            "nominal_min_c": 2.0,
            "nominal_max_c": 8.0,
            "hard_freeze_lockout_c": 0.0,
            "tor_policy": "STRICT_2_TO_8_UNOPENED",
            "tor_max_c": 8.0,
            "ceiling_lockout_c": 8.0,
            "tor_budget_minutes": 0.0,
            "allow_re_refrigeration": False,
            "requires_formulation_check": False,
            "shake_sensitive": True,
            "light_sensitive": True,
            "agitation_shock_limit_g": 3.5,
            "agitation_rms_limit_g": 1.0,
            "max_tilt_deg": 45.0,
            "max_lux": 500.0,
            "label_reference_note": "Maintain 2–8°C for unopened vials; high agitation/particulate aggregation risk on shock >3.5G or RMS >1.0G.",
            "is_custom_formulation": False,
        },
        {
            "drug_id": "pegfilgrastim",
            "display_name": "Pegfilgrastim (Neulasta)",
            "brand_ref": "Neulasta",
            "nominal_min_c": 2.0,
            "nominal_max_c": 8.0,
            "hard_freeze_lockout_c": 0.0,
            "tor_policy": "CUMULATIVE_TOR",
            "tor_max_c": 25.0,
            "ceiling_lockout_c": 25.0,
            "tor_budget_minutes": 2880.0,
            "allow_re_refrigeration": True,
            "requires_formulation_check": False,
            "shake_sensitive": True,
            "light_sensitive": True,
            "agitation_shock_limit_g": 4.0,
            "agitation_rms_limit_g": 1.2,
            "max_tilt_deg": 45.0,
            "max_lux": 500.0,
            "label_reference_note": "Cumulative room-temp budget of 48 hours (2,880 min) at <= 25.0°C; discard if >48h at RT or >25°C. Do not shake.",
            "is_custom_formulation": False,
        },
    ]
    insert_fn = pg_insert if engine.dialect.name == "postgresql" else sqlite_insert
    with engine.begin() as conn:
        for row in rows:
            stmt = insert_fn(drugs_catalog).values(**row).on_conflict_do_nothing(index_elements=["drug_id"])
            conn.execute(stmt)


def list_drugs_catalog(session: Session) -> list[dict[str, Any]]:
    """Return all biologic profiles in drugs_catalog ordered deterministically."""
    rows = session.execute(select(drugs_catalog).order_by(drugs_catalog.c.drug_id.asc())).mappings().all()
    return [dict(r) for r in rows]


def get_drug_catalog_entry(session: Session, drug_id: str) -> dict[str, Any] | None:
    """Lookup a drug profile by normalized drug_id or display name substring."""
    cleaned = drug_id.strip().lower().replace(" ", "_")
    alias_map = {
        "trastuzumab": "trastuzumab",
        "herceptin": "trastuzumab",
        "adalimumab": "adalimumab",
        "humira": "adalimumab",
        "insulin_glargine": "insulin_glargine",
        "lantus": "insulin_glargine",
        "bevacizumab": "bevacizumab",
        "avastin": "bevacizumab",
        "rituximab": "rituximab",
        "rituxan": "rituximab",
        "pegfilgrastim": "pegfilgrastim",
        "neulasta": "pegfilgrastim",
    }
    target_id = alias_map.get(cleaned, cleaned)
    row = session.execute(
        select(drugs_catalog).where(drugs_catalog.c.drug_id == target_id)
    ).mappings().first()
    return dict(row) if row else None


def upsert_custom_formulation(session: Session, data: dict[str, Any]) -> dict[str, Any]:
    """Insert or update a manufacturer/biosimilar formulation profile in drugs_catalog."""
    dialect = session.bind.dialect.name if session.bind else "sqlite"
    insert_fn = pg_insert if dialect == "postgresql" else sqlite_insert
    payload = {
        "drug_id": str(data["drug_id"]).strip().lower().replace(" ", "_"),
        "display_name": str(data["display_name"]),
        "brand_ref": str(data["brand_ref"]),
        "nominal_min_c": float(data.get("nominal_min_c", 2.0)),
        "nominal_max_c": float(data.get("nominal_max_c", 8.0)),
        "hard_freeze_lockout_c": float(data.get("hard_freeze_lockout_c", 0.0)),
        "tor_policy": str(data.get("tor_policy", "CUMULATIVE_TOR")),
        "tor_max_c": float(data.get("tor_max_c", 25.0)),
        "ceiling_lockout_c": float(data.get("ceiling_lockout_c", data.get("tor_max_c", 25.0))),
        "tor_budget_minutes": float(data.get("tor_budget_minutes", 0.0)),
        "allow_re_refrigeration": bool(data.get("allow_re_refrigeration", False)),
        "requires_formulation_check": bool(data.get("requires_formulation_check", False)),
        "shake_sensitive": bool(data.get("shake_sensitive", True)),
        "light_sensitive": bool(data.get("light_sensitive", True)),
        "agitation_shock_limit_g": float(data.get("agitation_shock_limit_g", 4.0)),
        "agitation_rms_limit_g": float(data.get("agitation_rms_limit_g", 1.2)),
        "max_tilt_deg": float(data.get("max_tilt_deg", 45.0)),
        "max_lux": float(data.get("max_lux", 500.0)),
        "label_reference_note": str(data.get("label_reference_note", "")),
        "is_custom_formulation": True,
    }
    stmt = insert_fn(drugs_catalog).values(**payload).on_conflict_do_update(
        index_elements=["drug_id"],
        set_={k: v for k, v in payload.items() if k != "drug_id"},
    )
    session.execute(stmt)
    return payload


def replace_excursion_segments(
    session: Session, batch_id: str, segments: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Replace materialized excursion_segments for a batch cleanly."""
    session.execute(delete(excursion_segments).where(excursion_segments.c.batch_id == batch_id))
    saved: list[dict[str, Any]] = []
    for seg in segments:
        row_payload = {
            "batch_id": batch_id,
            "segment_type": str(seg["segment_type"]),
            "severity": str(seg["severity"]),
            "start_ts_utc": str(seg["start_ts_utc"]),
            "end_ts_utc": str(seg["end_ts_utc"]),
            "duration_minutes": round(float(seg["duration_minutes"]), 2),
            "start_temp_c": round(float(seg["start_temp_c"]), 3),
            "peak_temp_c": round(float(seg["peak_temp_c"]), 3),
            "min_temp_c": round(float(seg["min_temp_c"]), 3),
            "max_rate_c_per_min": round(float(seg.get("max_rate_c_per_min", 0.0)), 3),
            "peak_shock_g": round(float(seg.get("peak_shock_g", 0.0)), 2),
            "tor_minutes_deducted": round(float(seg.get("tor_minutes_deducted", 0.0)), 2),
            "summary_reason": str(seg.get("summary_reason", "")),
            "chart_color_hex": str(seg.get("chart_color_hex", "#D97706")),
            "is_active": bool(seg.get("is_active", False)),
        }
        res = session.execute(excursion_segments.insert().values(**row_payload))
        row_payload["segment_id"] = res.inserted_primary_key[0] if res.inserted_primary_key else None
        saved.append(row_payload)
    return saved


def get_excursion_segments(session: Session, batch_id: str) -> list[dict[str, Any]]:
    """Return ordered excursion_segments for a shipment/batch."""
    rows = session.execute(
        select(excursion_segments)
        .where(excursion_segments.c.batch_id == batch_id)
        .order_by(excursion_segments.c.start_ts_utc.asc(), excursion_segments.c.segment_id.asc())
    ).mappings().all()
    return [dict(r) for r in rows]


def _bootstrap_engine(engine: Engine) -> None:
    metadata.create_all(engine)
    _ensure_migrations(engine)
    seed_sensors_registry(engine)
    seed_cold_rooms_directory(engine)
    seed_drugs_catalog(engine)


def init_db(db_url: str | None = None) -> None:
    """Create all ALCOA+ tables if they do not exist (with dev SQLite fallback if Postgres is offline)."""
    url = db_url or get_database_url()
    try:
        engine = get_engine(url)
        _bootstrap_engine(engine)
        if engine.dialect.name == "postgresql" and get_settings().env.lower() == "production":
            install_immutability_trigger(engine)
    except Exception:
        if get_settings().env.lower() == "production" or url.startswith("sqlite"):
            raise
        fallback_url = f"sqlite:///{(os.path.dirname(__file__) + '/coldchain.db').replace(chr(92), '/')}"
        os.environ["DATABASE_URL"] = fallback_url
        _bootstrap_engine(get_engine(fallback_url))


def compute_record_hash(prev_hash: str, row_data: dict[str, Any]) -> str:
    """Compute deterministic SHA-256(prev_hash|canonical_json(row_data))."""
    canonical = json.dumps(
        {
            "batch_id": str(row_data["batch_id"]),
            "timestamp": str(row_data["timestamp"]),
            "air_temp": round(float(row_data["air_temp"]), 4),
            "core_temp": round(float(row_data["core_temp"]), 4),
            "fan_amps": round(float(row_data["fan_amps"]), 4),
            "door_open": int(row_data["door_open"]),
            "light_exposed": int(row_data["light_exposed"]),
            "lat": round(float(row_data["lat"]), 6),
            "lon": round(float(row_data["lon"]), 6),
            "is_offline_sync": int(bool(row_data["is_offline_sync"])),
            "regime_class": str(row_data["regime_class"]),
        },
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(f"{prev_hash}|{canonical}".encode("utf-8")).hexdigest()


def get_last_telemetry_point(session: Session, batch_id: str) -> dict[str, Any] | None:
    """Return the most recent telemetry row for a batch (for GPS speed & chaining)."""
    stmt = (
        select(telemetry_logs)
        .where(telemetry_logs.c.batch_id == batch_id)
        .order_by(telemetry_logs.c.id.desc())
        .limit(1)
    )
    row = session.execute(stmt).mappings().first()
    return dict(row) if row else None


def get_predecessor_telemetry_point(
    session: Session, batch_id: str, before_iso_ts: str
) -> dict[str, Any] | None:
    """Return latest chronological telemetry row at or before before_iso_ts."""
    rows = get_batch_telemetry_rows(session, batch_id)
    target_dt = datetime.fromisoformat(before_iso_ts.replace("Z", "+00:00"))
    if target_dt.tzinfo is None:
        target_dt = target_dt.replace(tzinfo=timezone.utc)
    best: tuple[datetime, dict[str, Any]] | None = None
    for r in rows:
        rdt = datetime.fromisoformat(str(r["timestamp"]).replace("Z", "+00:00"))
        if rdt.tzinfo is None:
            rdt = rdt.replace(tzinfo=timezone.utc)
        if rdt <= target_dt and (best is None or rdt > best[0]):
            best = (rdt, r)
    return best[1] if best else None


def get_telemetry_by_idempotency_key(session: Session, idempotency_key: str) -> dict[str, Any] | None:
    """Lookup an already-ingested telemetry record by its deterministic idempotency key."""
    row = session.execute(
        select(telemetry_logs)
        .where(telemetry_logs.c.idempotency_key == idempotency_key)
        .limit(1)
    ).mappings().first()
    return dict(row) if row else None


def get_batch_telemetry_rows(session: Session, batch_id: str) -> list[dict[str, Any]]:
    """Return all telemetry rows for a batch ordered by insertion id."""
    rows = session.execute(
        select(telemetry_logs)
        .where(telemetry_logs.c.batch_id == batch_id)
        .order_by(telemetry_logs.c.id.asc())
    ).mappings().all()
    return [dict(r) for r in rows]


def insert_telemetry_record(
    session: Session,
    packet: dict[str, Any],
    regime_class: str,
) -> dict[str, Any]:
    """
    Append a telemetry row chained with SHA-256 to the batch's previous record.
    Uses row-level locking on PostgreSQL (or immediate lock on SQLite) to prevent chain forks.
    """
    batch_id = str(packet["batch_id"])
    acquire_batch_lock(session, batch_id)
    dialect = session.bind.dialect.name if session.bind else "sqlite"

    if dialect == "postgresql":
        stmt = (
            select(telemetry_logs.c.record_hash)
            .where(telemetry_logs.c.batch_id == batch_id)
            .order_by(telemetry_logs.c.id.desc())
            .limit(1)
            .with_for_update()
        )
    else:
        stmt = (
            select(telemetry_logs.c.record_hash)
            .where(telemetry_logs.c.batch_id == batch_id)
            .order_by(telemetry_logs.c.id.desc())
            .limit(1)
        )

    prev_hash = session.execute(stmt).scalar_one_or_none() or GENESIS_HASH

    row_data = {
        "batch_id": batch_id,
        "timestamp": str(packet["timestamp"]),
        "air_temp": float(packet["air_temp"]),
        "core_temp": float(packet["core_temp"]),
        "fan_amps": float(packet["fan_amps"]),
        "door_open": int(packet["door_open"]),
        "light_exposed": int(packet["light_exposed"]),
        "lat": float(packet["lat"]),
        "lon": float(packet["lon"]),
        "is_offline_sync": bool(packet.get("is_offline_sync", False)),
        "regime_class": regime_class,
        "idempotency_key": packet.get("idempotency_key"),
        "device_ts_raw": str(packet.get("device_ts_raw") or packet["timestamp"]),
        "clock_skew_flag": bool(packet.get("clock_skew_flag", False)),
        "rear_temp": float(packet["rear_temp"]) if packet.get("rear_temp") is not None else None,
        "shock_g": float(packet.get("shock_g", 0.0)),
        "light_lux": float(packet.get("light_lux", 0.0)),
        "is_valid_reading": bool(packet.get("is_valid_reading", True)),
        "source_mode": str(packet.get("source_mode") or "HTTP_LIVE"),
        "delta_core_1m": round(float(packet.get("delta_core_1m", 0.0)), 3),
        "delta_air_1m": round(float(packet.get("delta_air_1m", 0.0)), 3),
        "rolling_slope_5m": round(float(packet.get("rolling_slope_5m", 0.0)), 3),
        "z_score_15m": round(float(packet.get("z_score_15m", 0.0)), 3),
        "air_core_spread_c": round(float(packet.get("air_core_spread_c", 0.0)), 3),
        "anomaly_type": str(packet.get("anomaly_type") or "NONE"),
        "tor_minutes_deducted": round(float(packet.get("tor_minutes_deducted", 0.0)), 3),
        "vibration_rms_g": round(float(packet.get("vibration_rms_g", 0.2)), 3),
        "max_tilt_deg": round(float(packet.get("max_tilt_deg", 0.0)), 2),
        "speed_kmh": round(float(packet.get("speed_kmh", 42.0)), 2),
        "ambient_c": round(float(packet.get("ambient_c", 32.0)), 2),
        "comm_link": str(packet.get("comm_link") or "4G"),
    }
    record_hash = compute_record_hash(prev_hash, row_data)

    result = session.execute(
        telemetry_logs.insert().values(
            **row_data,
            prev_hash=prev_hash,
            record_hash=record_hash,
        )
    )
    row_data["id"] = result.inserted_primary_key[0] if result.inserted_primary_key else None
    row_data["prev_hash"] = prev_hash
    row_data["record_hash"] = record_hash
    return row_data


def verify_hash_chain(session: Session, batch_id: str) -> dict[str, Any]:
    """Verify the unbroken SHA-256 ALCOA+ chain for a batch."""
    rows = session.execute(
        select(telemetry_logs)
        .where(telemetry_logs.c.batch_id == batch_id)
        .order_by(telemetry_logs.c.id.asc())
    ).mappings().all()

    expected_prev = GENESIS_HASH
    for idx, row in enumerate(rows):
        row_dict = dict(row)
        if row_dict["prev_hash"] != expected_prev:
            return {
                "valid": False,
                "total_records": len(rows),
                "verified_records": idx,
                "broken_at_id": row_dict["id"],
                "reason": "prev_hash linkage mismatch",
            }
        recomputed = compute_record_hash(expected_prev, row_dict)
        if row_dict["record_hash"] != recomputed:
            return {
                "valid": False,
                "total_records": len(rows),
                "verified_records": idx,
                "broken_at_id": row_dict["id"],
                "reason": "record_hash tampered or corrupted",
            }
        expected_prev = row_dict["record_hash"]

    return {
        "valid": True,
        "total_records": len(rows),
        "verified_records": len(rows),
        "broken_at_id": None,
        "head_hash": expected_prev,
    }


def get_batch_status(session: Session, batch_id: str) -> dict[str, Any] | None:
    """Fetch current batch_status row as dict, or None if not found."""
    row = session.execute(
        select(batch_status).where(batch_status.c.batch_id == batch_id)
    ).mappings().first()
    return dict(row) if row else None


def set_batch_scenario(session: Session, batch_id: str, scenario: str) -> None:
    """Persist the active stress-simulator scenario identifier on batch_status."""
    session.execute(
        update(batch_status)
        .where(batch_status.c.batch_id == batch_id)
        .values(active_scenario=scenario)
    )


def escalate_batch_to_qa(session: Session, batch_id: str) -> dict[str, Any] | None:
    """Escalate a shipment batch into EU Annex 16 MANDATORY_QUARANTINE_HOLD lane."""
    bs = get_batch_status(session, batch_id)
    if not bs:
        return None
    next_status = "WARNING" if bs["status"] == "SAFE" else bs["status"]
    next_lane = (
        "QUARANTINE_LOCKOUT"
        if bs["release_lane"] == "QUARANTINE_LOCKOUT"
        else "AUDIT_HOLD"
    )
    session.execute(
        update(batch_status)
        .where(batch_status.c.batch_id == batch_id)
        .values(
            status=next_status,
            release_lane=next_lane,
            updated_at=datetime.now(timezone.utc).isoformat(),
        )
    )
    return get_batch_status(session, batch_id)


def upsert_batch_status(session: Session, status_data: dict[str, Any]) -> dict[str, Any]:
    """Insert or update batch_status row portably on PostgreSQL and SQLite."""
    updated_at = status_data.get("updated_at") or datetime.now(timezone.utc).isoformat()
    payload = {
        "batch_id": status_data["batch_id"],
        "drug_name": status_data["drug_name"],
        "packaging_tier": status_data["packaging_tier"],
        "tor_remaining_min": round(float(status_data["tor_remaining_min"]), 2),
        "rta_hours_mean": round(float(status_data["rta_hours_mean"]), 2),
        "rta_hours_low": round(float(status_data["rta_hours_low"]), 2),
        "rolling_mkt_c": round(float(status_data["rolling_mkt_c"]), 2),
        "status": status_data["status"],
        "release_lane": status_data["release_lane"],
        "lsfo_priority": status_data["lsfo_priority"],
        "max_gap_minutes": round(float(status_data.get("max_gap_minutes", 0.0)), 2),
        "latest_packet_timestamp": status_data.get("latest_packet_timestamp"),
        "updated_at": updated_at,
        "tor_budget_minutes": round(float(status_data.get("tor_budget_minutes", 0.0)), 2),
        "tor_consumed_minutes": round(float(status_data.get("tor_consumed_minutes", 0.0)), 2),
        "tor_clock_started_utc": status_data.get("tor_clock_started_utc"),
        "projected_expiry_utc": status_data.get("projected_expiry_utc"),
        "freeze_locked": bool(status_data.get("freeze_locked", False)),
        "ceiling_breached": bool(status_data.get("ceiling_breached", False)),
        "agitation_locked": bool(status_data.get("agitation_locked", False)),
        "tamper_flag_count": int(status_data.get("tamper_flag_count", 0)),
        "usability_verdict": str(status_data.get("usability_verdict") or "OPTIMAL_COLD_CHAIN"),
    }
    dialect = session.bind.dialect.name if session.bind else "sqlite"
    insert_fn = pg_insert if dialect == "postgresql" else sqlite_insert
    stmt = insert_fn(batch_status).values(**payload)
    stmt = stmt.on_conflict_do_update(
        index_elements=["batch_id"],
        set_={
            "drug_name": stmt.excluded.drug_name,
            "packaging_tier": stmt.excluded.packaging_tier,
            "tor_remaining_min": stmt.excluded.tor_remaining_min,
            "rta_hours_mean": stmt.excluded.rta_hours_mean,
            "rta_hours_low": stmt.excluded.rta_hours_low,
            "rolling_mkt_c": stmt.excluded.rolling_mkt_c,
            "status": stmt.excluded.status,
            "release_lane": stmt.excluded.release_lane,
            "lsfo_priority": stmt.excluded.lsfo_priority,
            "max_gap_minutes": stmt.excluded.max_gap_minutes,
            "latest_packet_timestamp": stmt.excluded.latest_packet_timestamp,
            "updated_at": stmt.excluded.updated_at,
            "tor_budget_minutes": stmt.excluded.tor_budget_minutes,
            "tor_consumed_minutes": stmt.excluded.tor_consumed_minutes,
            "tor_clock_started_utc": stmt.excluded.tor_clock_started_utc,
            "projected_expiry_utc": stmt.excluded.projected_expiry_utc,
            "freeze_locked": stmt.excluded.freeze_locked,
            "ceiling_breached": stmt.excluded.ceiling_breached,
            "agitation_locked": stmt.excluded.agitation_locked,
            "tamper_flag_count": stmt.excluded.tamper_flag_count,
            "usability_verdict": stmt.excluded.usability_verdict,
        },
    )
    session.execute(stmt)
    return payload


def create_dedup_alert(
    session: Session,
    batch_id: str,
    alert_type: str,
    message_en: str,
    message_od: str,
    message_hi: str,
    shap_reason: str,
    created_at: str | None = None,
    message_bn: str = "",
) -> dict[str, Any] | None:
    """Insert an alert only if no active alert exists for (batch_id, alert_type)."""
    dedup_key = f"{batch_id}:{alert_type}"
    existing = session.execute(
        select(alerts_log.c.id)
        .where(alerts_log.c.dedup_key == dedup_key, alerts_log.c.is_active == 1)
        .limit(1)
    ).first()
    if existing:
        return None

    ts = created_at or datetime.now(timezone.utc).isoformat()
    res = session.execute(
        alerts_log.insert().values(
            batch_id=batch_id,
            alert_type=alert_type,
            dedup_key=dedup_key,
            is_active=1,
            message_en=message_en,
            message_od=message_od,
            message_hi=message_hi,
            message_bn=message_bn or message_en,
            shap_reason=shap_reason,
            created_at=ts,
        )
    )
    return {
        "id": res.inserted_primary_key[0] if res.inserted_primary_key else None,
        "batch_id": batch_id,
        "alert_type": alert_type,
        "dedup_key": dedup_key,
        "is_active": 1,
        "message_en": message_en,
        "message_od": message_od,
        "message_hi": message_hi,
        "message_bn": message_bn or message_en,
        "shap_reason": shap_reason,
        "created_at": ts,
    }


def resolve_alert(session: Session, batch_id: str, alert_type: str) -> None:
    """Mark an active alert as resolved when condition clears."""
    dedup_key = f"{batch_id}:{alert_type}"
    session.execute(
        update(alerts_log)
        .where(alerts_log.c.dedup_key == dedup_key, alerts_log.c.is_active == 1)
        .values(is_active=0)
    )


def get_active_alerts(session: Session, batch_id: str) -> list[dict[str, Any]]:
    """Return all currently active alerts for a batch."""
    rows = session.execute(
        select(alerts_log)
        .where(alerts_log.c.batch_id == batch_id, alerts_log.c.is_active == 1)
        .order_by(alerts_log.c.id.desc())
    ).mappings().all()
    return [dict(r) for r in rows]


def record_qp_signoff(
    session: Session,
    batch_id: str,
    qp_name: str,
    qp_license_id: str,
    decision: str,
    notes: str,
    dossier_sha256: str,
) -> dict[str, Any]:
    """Append an immutable EU Annex 16 QP electronic signature record."""
    signed_at = datetime.now(timezone.utc).isoformat()
    payload = {
        "batch_id": batch_id,
        "qp_name": qp_name,
        "qp_license_id": qp_license_id,
        "decision": decision,
        "notes": notes,
        "dossier_sha256": dossier_sha256,
        "signed_at": signed_at,
    }
    res = session.execute(qp_signoffs.insert().values(**payload))
    payload["id"] = res.inserted_primary_key[0] if res.inserted_primary_key else None
    return payload


def get_latest_qp_signoff(session: Session, batch_id: str) -> dict[str, Any] | None:
    """Return latest QP sign-off for a batch if signed."""
    row = session.execute(
        select(qp_signoffs)
        .where(qp_signoffs.c.batch_id == batch_id)
        .order_by(qp_signoffs.c.id.desc())
        .limit(1)
    ).mappings().first()
    return dict(row) if row else None


def register_batch_manifest(
    session: Session,
    batch_id: str,
    drug_name: str,
    packaging_tier: str,
    origin: str = "Kolkata",
    destination: str = "Cuttack",
    corridor_id: str = "NH-16",
    sensor_id: str = "SENS-CORE-01",
    frontend_tier: str | None = None,
    lot_number: str | None = None,
    carton_qr_code: str | None = None,
    formulation_brand: str | None = None,
) -> dict[str, Any]:
    """Register or update a pre-dispatch batch manifest."""
    created_at = datetime.now(timezone.utc).isoformat()
    payload = {
        "batch_id": batch_id,
        "drug_name": drug_name,
        "packaging_tier": packaging_tier,
        "corridor_id": corridor_id,
        "origin": origin,
        "destination": destination,
        "sensor_id": sensor_id,
        "frontend_tier": frontend_tier,
        "lot_number": lot_number or f"LOT-{batch_id}",
        "carton_qr_code": carton_qr_code or f"QR-{batch_id}",
        "formulation_brand": formulation_brand,
        "created_at": created_at,
    }
    dialect = session.bind.dialect.name if session.bind else "sqlite"
    insert_fn = pg_insert if dialect == "postgresql" else sqlite_insert
    stmt = insert_fn(batches_manifest).values(**payload)
    stmt = stmt.on_conflict_do_update(
        index_elements=["batch_id"],
        set_={
            "drug_name": stmt.excluded.drug_name,
            "packaging_tier": stmt.excluded.packaging_tier,
            "corridor_id": stmt.excluded.corridor_id,
            "origin": stmt.excluded.origin,
            "destination": stmt.excluded.destination,
            "sensor_id": stmt.excluded.sensor_id,
            "frontend_tier": stmt.excluded.frontend_tier,
            "lot_number": stmt.excluded.lot_number,
            "carton_qr_code": stmt.excluded.carton_qr_code,
            "formulation_brand": stmt.excluded.formulation_brand,
        },
    )
    session.execute(stmt)
    return payload


def get_batch_manifest(session: Session, batch_id: str) -> dict[str, Any] | None:
    """Fetch pre-registered batch manifest if present."""
    row = session.execute(
        select(batches_manifest).where(batches_manifest.c.batch_id == batch_id)
    ).mappings().first()
    return dict(row) if row else None


def find_manifests_by_lot_or_id(session: Session, query: str) -> list[dict[str, Any]]:
    """Lookup shipments matching either exact batch_id, lot_number, or carton_qr_code (case-insensitive)."""
    cleaned_upper = query.strip().upper()
    if not cleaned_upper:
        return []
    rows = session.execute(
        select(batches_manifest).where(
            (func.upper(batches_manifest.c.batch_id) == cleaned_upper)
            | (func.upper(batches_manifest.c.lot_number) == cleaned_upper)
            | (func.upper(batches_manifest.c.carton_qr_code) == cleaned_upper)
        )
    ).mappings().all()
    return [dict(r) for r in rows]


def reset_batch_data(session: Session, batch_id: str) -> None:
    """Clear telemetry, segments, status, and alerts for a batch (dev/demo only)."""
    session.execute(delete(telemetry_logs).where(telemetry_logs.c.batch_id == batch_id))
    session.execute(delete(excursion_segments).where(excursion_segments.c.batch_id == batch_id))
    session.execute(delete(batch_status).where(batch_status.c.batch_id == batch_id))
    session.execute(delete(alerts_log).where(alerts_log.c.batch_id == batch_id))
    session.execute(delete(qp_signoffs).where(qp_signoffs.c.batch_id == batch_id))
    session.execute(delete(batches_manifest).where(batches_manifest.c.batch_id == batch_id))
