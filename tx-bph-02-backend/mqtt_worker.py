"""Optional MQTT QoS 1 edge ingestion worker bridging Mosquitto topics to _process_packet_sync."""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any

from config import get_settings

logger = logging.getLogger("txbph02.mqtt")


def _extract_batch_from_topic(topic: str) -> str | None:
    parts = [p for p in topic.strip("/").split("/") if p]
    # Expected format: txbph02/v1/{batch_id}/telemetry
    if len(parts) >= 4 and parts[0] == "txbph02" and parts[1] == "v1":
        return parts[2]
    return None


def handle_mqtt_message(topic: str, payload_bytes: bytes) -> dict[str, Any]:
    """Parse an edge MQTT telemetry payload and process via the canonical ingestion pipeline."""
    from main import TelemetryPacket, _process_packet_sync, publish_ws_sync

    data = json.loads(payload_bytes.decode("utf-8"))
    topic_batch = _extract_batch_from_topic(topic)
    if topic_batch and not data.get("batch_id"):
        data["batch_id"] = topic_batch
    data.setdefault("source_mode", "MQTT_LIVE")
    packet = TelemetryPacket(**data)
    res = _process_packet_sync(packet, dt_min=None)
    if not res.get("duplicate_ignored"):
        publish_ws_sync(
            {
                "event": "telemetry_update",
                "batch_status": res["batch_status"],
                "latest_telemetry": res["latest_telemetry"],
                "active_alerts": res["active_alerts"],
            }
        )
    return res


async def mqtt_listener_loop() -> None:
    """Connect to Mosquitto when MQTT_ENABLED=true; fail gracefully if broker is absent."""
    cur = get_settings()
    if not cur.mqtt_enabled:
        return
    try:
        import aiomqtt  # type: ignore[import-not-found]
    except ImportError as exc:
        logger.warning("MQTT_ENABLED=true but aiomqtt is unavailable: %s", exc)
        return

    while True:
        try:
            async with aiomqtt.Client(cur.mqtt_broker_host, port=cur.mqtt_broker_port) as client:
                await client.subscribe("txbph02/v1/+/telemetry", qos=1)
                async for message in client.messages:
                    try:
                        await asyncio.to_thread(
                            handle_mqtt_message,
                            str(message.topic),
                            bytes(message.payload),
                        )
                    except Exception as msg_exc:
                        logger.warning("Skipping invalid MQTT message on %s: %s", message.topic, msg_exc)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("MQTT listener disconnected, retrying in 5s: %s", exc)
            await asyncio.sleep(5.0)
