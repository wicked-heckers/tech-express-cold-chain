"""SQLAlchemy 2.0 database layer (PostgreSQL primary + SQLite test fallback) with SHA-256 ALCOA+ chaining."""

from __future__ import annotations

import hashlib
import json
import os
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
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
    inspect,
    select,
    text,
    update,
)
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session, sessionmaker

from config import get_settings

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
    Column("latest_packet_timestamp", String(64), nullable=True),
    Column("updated_at", String(64), nullable=False),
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
    Column("origin", String(64), nullable=False, default="Kolkata"),
    Column("destination", String(64), nullable=False, default="Cuttack"),
    Column("created_at", String(64), nullable=False),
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
        if "latest_packet_timestamp" not in cols:
            with engine.begin() as conn:
                conn.execute(text("ALTER TABLE batch_status ADD COLUMN latest_packet_timestamp VARCHAR(64)"))


def init_db(db_url: str | None = None) -> None:
    """Create all ALCOA+ tables if they do not exist (with dev SQLite fallback if Postgres is offline)."""
    url = db_url or get_database_url()
    try:
        engine = get_engine(url)
        metadata.create_all(engine)
        _ensure_migrations(engine)
    except Exception:
        if get_settings().env.lower() == "production" or url.startswith("sqlite"):
            raise
        fallback_url = f"sqlite:///{(os.path.dirname(__file__) + '/coldchain.db').replace(chr(92), '/')}"
        os.environ["DATABASE_URL"] = fallback_url
        engine = get_engine(fallback_url)
        metadata.create_all(engine)
        _ensure_migrations(engine)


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
        "latest_packet_timestamp": status_data.get("latest_packet_timestamp"),
        "updated_at": updated_at,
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
            "latest_packet_timestamp": stmt.excluded.latest_packet_timestamp,
            "updated_at": stmt.excluded.updated_at,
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
) -> dict[str, Any]:
    """Register or update a pre-dispatch batch manifest."""
    created_at = datetime.now(timezone.utc).isoformat()
    payload = {
        "batch_id": batch_id,
        "drug_name": drug_name,
        "packaging_tier": packaging_tier,
        "origin": origin,
        "destination": destination,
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
            "origin": stmt.excluded.origin,
            "destination": stmt.excluded.destination,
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


def reset_batch_data(session: Session, batch_id: str) -> None:
    """Clear telemetry, status, and alerts for a batch (dev/demo only)."""
    session.execute(delete(telemetry_logs).where(telemetry_logs.c.batch_id == batch_id))
    session.execute(delete(batch_status).where(batch_status.c.batch_id == batch_id))
    session.execute(delete(alerts_log).where(alerts_log.c.batch_id == batch_id))
    session.execute(delete(qp_signoffs).where(qp_signoffs.c.batch_id == batch_id))
    session.execute(delete(batches_manifest).where(batches_manifest.c.batch_id == batch_id))
