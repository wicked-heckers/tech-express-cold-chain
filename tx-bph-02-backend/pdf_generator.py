"""In-memory ReportLab vector ALCOA+ QA Audit Dossier PDF generator."""

from __future__ import annotations

import hashlib
import io
from typing import Any
from xml.sax.saxutils import escape as xml_escape

from reportlab.graphics.charts.lineplots import LinePlot
from reportlab.graphics.shapes import Drawing, Line, String
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


def _build_temp_plot(rows: list[dict[str, Any]]) -> Drawing:
    """Render vector Core vs. Air temperature plot with 0C & 2-8C threshold guides."""
    drawing = Drawing(480, 150)
    core_pts = [(idx, float(r["core_temp"])) for idx, r in enumerate(rows[-40:])] or [(0, 4.5), (1, 4.5)]
    air_pts = [(idx, float(r["air_temp"])) for idx, r in enumerate(rows[-40:])] or [(0, 5.0), (1, 5.0)]
    if len(core_pts) == 1:
        core_pts.append((1, core_pts[0][1]))
        air_pts.append((1, air_pts[0][1]))

    lp = LinePlot()
    lp.x = 40
    lp.y = 22
    lp.width = 410
    lp.height = 110
    lp.data = [core_pts, air_pts]
    lp.lines[0].strokeColor = colors.HexColor("#0f766e")
    lp.lines[0].strokeWidth = 2.0
    lp.lines[1].strokeColor = colors.HexColor("#dc2626")
    lp.lines[1].strokeWidth = 1.4
    lp.xValueAxis.valueMin = 0
    lp.xValueAxis.valueMax = max(1, len(core_pts) - 1)
    y_vals = [p[1] for p in core_pts + air_pts] + [0.0, 2.0, 8.0]
    lp.yValueAxis.valueMin = min(-4.0, min(y_vals) - 1.0)
    lp.yValueAxis.valueMax = max(12.0, max(y_vals) + 2.0)

    drawing.add(lp)
    drawing.add(String(45, 138, "Vector Thermal Trace: Glycol Core (Teal) vs. Evap Air (Red) [C]", fontSize=8, fillColor=colors.HexColor("#0f172a")))
    drawing.add(Line(40, 22, 450, 22, strokeColor=colors.HexColor("#cbd5e1"), strokeWidth=0.5))
    return drawing


def generate_alcoa_pdf(
    dossier: dict[str, Any],
    rows: list[dict[str, Any]],
    bs: dict[str, Any] | None = None,
    highlighted_segments: list[dict[str, Any]] | None = None,
) -> tuple[bytes, str]:
    """Build deterministic-structure in-memory ALCOA+ ReportLab PDF and return (bytes, sha256)."""
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=16 * mm,
        rightMargin=16 * mm,
        topMargin=14 * mm,
        bottomMargin=14 * mm,
        invariant=1,
    )
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "AuditTitle",
        parent=styles["Heading1"],
        fontSize=15,
        textColor=colors.HexColor("#0f172a"),
        spaceAfter=4,
    )
    sub_style = ParagraphStyle(
        "AuditSub",
        parent=styles["Normal"],
        fontSize=9,
        textColor=colors.HexColor("#475569"),
        spaceAfter=8,
    )
    section_style = ParagraphStyle(
        "AuditSection",
        parent=styles["Heading2"],
        fontSize=11,
        textColor=colors.HexColor("#0f766e"),
        spaceBefore=6,
        spaceAfter=4,
    )

    shipment_id = str(dossier.get("shipmentId", "UNKNOWN"))
    lot_id = str(dossier.get("lotId", f"LOT-{shipment_id}"))
    biologic = str(dossier.get("biologicName", "Trastuzumab"))
    corridor = str(dossier.get("corridorId", "NH-16"))
    lane = str(dossier.get("lane", "MANDATORY_QUARANTINE_HOLD"))
    freeze_locked = bool(dossier.get("freezeLocked", False))
    core_vals = [float(r["core_temp"]) for r in rows]
    min_core = f"{min(core_vals):.2f} C" if core_vals else "N/A"
    max_core = f"{max(core_vals):.2f} C" if core_vals else "N/A"
    max_gap = f"{float(bs.get('max_gap_minutes', 0.0)):.1f} min" if bs else "0.0 min"
    tamper_cnt = sum(1 for r in rows if r.get("regime_class") not in (None, "NOMINAL"))

    cell_style = ParagraphStyle(
        "CellText",
        parent=styles["Normal"],
        fontSize=8,
        leading=10,
        textColor=colors.HexColor("#0f172a"),
    )

    story: list[Any] = [
        Paragraph(f"TX-BPH-02 ALCOA+ GxP Cold-Chain Audit Dossier — {xml_escape(lot_id)}", title_style),
        Paragraph(
            f"<b>Shipment:</b> {xml_escape(shipment_id)} | <b>Biologic:</b> {xml_escape(biologic)} | <b>Corridor:</b> {xml_escape(corridor)} | "
            f"<b>Governance:</b> Physics ODE v1.0 + Frozen LightGBM v1.0 (Static EU Annex 22) | "
            f"<b>Final Lane:</b> {xml_escape(lane)}",
            sub_style,
        ),
        Paragraph("1. Compliance & Sensor Verification", section_style),
    ]

    sensor_table = Table(
        [
            ["NABL Cert ID", str(dossier.get("nablCertId", "NABL-TC-6601-KOL")), "Expiry", str(dossier.get("nablExpiry", "2027-06-30"))],
            ["Probe Accuracy", "+/- 0.5 C (WHO TRS 992)", "Max Comm Gap", max_gap],
            ["Tamper Events", str(tamper_cnt), "Chain Integrity", "VERIFIED" if dossier.get("chainIntegrityVerified") else "BROKEN"],
        ],
        colWidths=[88, 152, 88, 152],
    )
    sensor_table.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#f1f5f9")),
                ("BACKGROUND", (2, 0), (2, -1), colors.HexColor("#f1f5f9")),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("PADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.extend([sensor_table, Spacer(1, 6)])

    story.append(Paragraph("2. Thermal & Biopharma Stability Summary", section_style))
    stability_table = Table(
        [
            ["Metric", "Observed Value", "Regulatory Interpretation"],
            ["Min / Max Core Temp", f"{min_core} / {max_core}", "Hard Freeze Status: " + ("LOCKED <0C" if freeze_locked else "PASS (>=0C)")],
            ["Cumulative TOR Consumed", f"{dossier.get('torConsumedPct', 0.0)}%", f"Dynamic LSFO: {dossier.get('lsfoRoutingText', 'STANDARD')}"],
            [
                "USP <1079.2> MKT",
                f"{dossier.get('uspMktC', 5.0):.2f} C",
                "Secondary Audit Artifact — Does Not Override Freeze Lockout",
            ],
        ],
        colWidths=[120, 100, 260],
    )
    stability_table.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0f172a")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("PADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.extend([stability_table, Spacer(1, 8)])

    story.append(Paragraph("3. Vector Temperature Trace (2-8 C Safe Envelope)", section_style))
    story.append(_build_temp_plot(rows))
    story.append(Spacer(1, 6))

    segments = highlighted_segments if highlighted_segments is not None else (dossier.get("highlightedSegments") or [])
    if segments:
        story.append(Paragraph("3b. Highlighted Temperature Spikes & Change Events", section_style))
        seg_rows: list[list[Any]] = [
            ["Window (UTC)", "Event Type", "Severity", "Dur (m)", "Core / Rate", "TOR Burned"],
        ]
        for seg in segments[:18]:
            win = f"{str(seg.get('start_ts_utc', ''))[11:16]} - {str(seg.get('end_ts_utc', ''))[11:16]}"
            seg_rows.append(
                [
                    win,
                    Paragraph(xml_escape(str(seg.get("segment_type", ""))), cell_style),
                    str(seg.get("severity", "")),
                    f"{float(seg.get('duration_minutes', 0.0)):.1f}",
                    f"{float(seg.get('min_temp_c', 0.0)):.1f}..{float(seg.get('peak_temp_c', 0.0)):.1f} C",
                    f"{float(seg.get('tor_minutes_deducted', 0.0)):.1f} m",
                ]
            )
        seg_table = Table(seg_rows, colWidths=[72, 130, 68, 45, 100, 65])
        seg_table.setStyle(
            TableStyle(
                [
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1e293b")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("FONTSIZE", (0, 0), (-1, -1), 7.5),
                    ("PADDING", (0, 0), (-1, -1), 3.5),
                ]
            )
        )
        story.extend([seg_table, Spacer(1, 6)])

    story.append(Paragraph("4. Cryptographic SHA-256 Chain & QA/QP E-Signature", section_style))
    chain_entries = dossier.get("hashChain") or []
    genesis_raw = "0" * 64 if len(rows) > len(chain_entries) else (str(chain_entries[0]["prevHash"]) if chain_entries else "0" * 64)
    genesis = genesis_raw[:20] + "..."
    head = str(chain_entries[-1]["sha256Hash"])[:20] + "..." if chain_entries else "N/A"
    signer = str(dossier.get("signedBy") or "PENDING HUMAN QA/QP REVIEW")
    disp = str(dossier.get("disposition") or dossier.get("status") or "PENDING_QA")
    just = str(dossier.get("justification") or "Awaiting QA officer electronic disposition")
    signed_at = str(dossier.get("signedAtIst") or "Unsigned")

    custody_table = Table(
        [
            ["Genesis Prev Hash", genesis, "Terminal Head Hash", head],
            [
                "Records Chained",
                str(len(rows)),
                "QA Officer / Disposition",
                Paragraph(f"{xml_escape(signer)} ({xml_escape(disp)})", cell_style),
            ],
            [
                "Signed Timestamp (IST)",
                xml_escape(signed_at),
                "Justification",
                Paragraph(xml_escape(just[:240]), cell_style),
            ],
        ],
        colWidths=[95, 145, 105, 135],
    )
    custody_table.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#f8fafc")),
                ("BACKGROUND", (2, 0), (2, -1), colors.HexColor("#f8fafc")),
                ("FONTSIZE", (0, 0), (-1, -1), 8),
                ("PADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.append(custody_table)

    doc.build(story)
    pdf_bytes = buf.getvalue()
    return pdf_bytes, hashlib.sha256(pdf_bytes).hexdigest()
