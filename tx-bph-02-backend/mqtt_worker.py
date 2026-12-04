"""Optional MQTT QoS 1 edge ingestion worker bridging Mosquitto topics to _process_packet_sync."""

from __future__ import annotations

import asyncio
import json
from typing import Any

from config import get_settings


def _extract_batch_from_topic(topic: str) -> str | None:
    parts = [p for p in topic.strip("/").split("/") if p]
    # Expected format: txbph02/v1/{batch_id}/telemetry
    if len(parts) >= 4 and parts[0] == "txbph02" and parts[1] == "v1":
        return parts[2]
    return None


def handle_mqtt_message(topic: str, payload_bytes: bytes) -> dict[str, Any]:
    """Parse an edge MQTT telemetry payload and process via the canonical ingestion pipeline."""
    from main import TelemetryPacket, _process_packet_sync

    data = json.loads(payload_bytes.decode("utf-8"))
    topic_batch = _extract_batch_from_topic(topic)
    if topic_batch and not data.get("batch_id"):
        data["batch_id"] = topic_batch
    data.setdefault("source_mode", "MQTT_LIVE")
    packet = TelemetryPacket(**data)
    return _process_packet_sync(packet, dt_min=None)


async def mqtt_listener_loop() -> None:
    """Connect to Mosquitto when MQTT_ENABLED=true; fail gracefully if broker is absent."""
    cur = get_settings()
    if not cur.mqtt_enabled:
        return
    try:
        import aiomqtt  # type: ignore[import-not-found]
    except ImportError:
        return

    while True:
        try:
            async with aiomqtt.Client(cur.mqtt_broker_host, port=cur.mqtt_broker_port) as client:
                await client.subscribe("txbph02/v1/+/telemetry", qos=1)
                async for message in client.messages:
                    await asyncio.to_thread(
                        handle_mqtt_message,
                        str(message.topic),
                        bytes(message.payload),
                    )
        except asyncio.CancelledError:
            raise
        except Exception:
            await asyncio.sleep(5.0)
