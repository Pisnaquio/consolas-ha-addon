"""Explain, in user-facing Spanish, which auction sources failed and why."""

from __future__ import annotations

import re

STEP_SOURCE_LABELS = {
    "bavastro_discovery": "Bavastro",
    "bavastro_matches": "Bavastro",
    "castells_discovery": "Castells",
    "castells_matches": "Castells",
}
EXTRA_SOURCES_LABEL = "Remotes, Todo Remates y Prado"
CLOUDFLARE_CHALLENGE_DETAIL = "verificación de Cloudflare"
HTTP_STATUS_PATTERN = re.compile(
    r"\bHTTP(?: Error)? ([1-5]\d{2})\b|\b([45]\d{2}) (?:Client|Server) Error\b",
    re.IGNORECASE,
)
CONNECTION_ERROR_MARKERS = (
    "error de conexión",
    "connectionerror",
    "max retries exceeded",
    "failed to resolve",
    "name or service not known",
    "nodename nor servname",
    "temporary failure in name resolution",
)
MAX_DETAIL_LENGTH = 400


def http_status_from_detail(detail: str) -> int | None:
    match = HTTP_STATUS_PATTERN.search(detail)
    return int(match.group(1) or match.group(2)) if match else None


def summarize_http_status(code: int) -> str:
    if code in {401, 403}:
        return f"El sitio rechazó la consulta (HTTP {code})."
    if code in {404, 410}:
        return f"El sitio ya no tiene la página que consultamos (HTTP {code})."
    if code == 429:
        return "El sitio pidió frenar: demasiadas consultas (HTTP 429)."
    if code in {502, 503, 504} or 520 <= code <= 524:
        return f"El sitio está caído o no responde (HTTP {code})."
    if code >= 500:
        return f"El sitio tuvo un error interno (HTTP {code})."
    return f"El sitio devolvió un error (HTTP {code})."


def summarize_issue_detail(raw: str) -> str:
    detail = str(raw or "").strip()
    normalized = detail.lower()
    if "connection reset by peer" in normalized:
        return "El servidor cortó la conexión mientras se consultaban los lotes."
    if CLOUDFLARE_CHALLENGE_DETAIL.lower() in normalized:
        return "El sitio pide una verificación de Cloudflare que el agente no puede pasar (HTTP 403)."
    code = http_status_from_detail(detail)
    if code is not None:
        return summarize_http_status(code)
    if "timed out" in normalized or "timeout" in normalized:
        return "El servidor no respondió dentro del tiempo esperado."
    if "connection refused" in normalized:
        return "El servidor rechazó la conexión."
    if any(marker in normalized for marker in CONNECTION_ERROR_MARKERS):
        return "No se pudo conectar con el sitio."
    if detail:
        return detail[:240] + ("…" if len(detail) > 240 else "")
    return "La fuente no pudo completar la consulta."


def summarize_unconfirmed_inventory(source: dict) -> str:
    receipts = [item for item in source.get("receipts") or [] if isinstance(item, dict)]
    incomplete = [
        str(item.get("groupId") or "").strip()
        for item in receipts
        if str(item.get("status") or "").strip().lower() != "complete"
    ]
    if len(incomplete) == 1 and incomplete[0]:
        return f"El remate {incomplete[0]} no confirmó todos sus lotes; el resto se procesó."
    if incomplete:
        return f"{len(incomplete)} remates no confirmaron todos sus lotes; el resto se procesó."
    return "No se pudo confirmar el inventario completo de esta fuente."


def build_run_issues(run_json: dict) -> list[dict[str, str]]:
    issues: list[dict[str, str]] = []
    reported_sources: set[str] = set()
    extra_sources = (run_json.get("extra_sources") or {}).get("sources") or []

    for source in extra_sources:
        if not isinstance(source, dict):
            continue
        status = str(source.get("status") or "unknown").strip().lower()
        source_id = str(source.get("source_id") or "").strip().lower()
        if status == "success" and source.get("inventory_authoritative") is False:
            # The runner already counts unproven coverage as a partial run;
            # without this the banner says "partial" and names no source.
            issues.append(
                {
                    "sourceId": source_id,
                    "sourceLabel": str(source.get("label") or source_id or "Fuente externa"),
                    "status": "partial",
                    "summary": summarize_unconfirmed_inventory(source),
                }
            )
            if source_id:
                reported_sources.add(source_id)
            continue
        if status not in {"failed", "partial"}:
            continue
        errors = source.get("errors") or []
        detail = next((str(item).strip() for item in errors if str(item).strip()), "")
        issues.append(
            {
                "sourceId": source_id,
                "sourceLabel": str(source.get("label") or source_id or "Fuente externa"),
                "status": status,
                "summary": summarize_issue_detail(detail),
            }
        )
        if source_id:
            reported_sources.add(source_id)

    steps = [step for step in run_json.get("steps") or [] if isinstance(step, dict)]
    extra_step = next((step for step in steps if step.get("name") == "extra_sources"), {})
    extra_step_status = str(extra_step.get("status") or "").strip().lower()
    if extra_step_status in {"failed", "partial"} and not issues:
        # The scanner died before writing a per-source status.
        detail = str(extra_step.get("detail") or "").strip()
        issues.append(
            {
                "sourceId": "extra_sources",
                "sourceLabel": EXTRA_SOURCES_LABEL,
                "status": extra_step_status,
                "summary": summarize_issue_detail(detail)
                if detail
                else "La revisión de estas casas se cortó antes de terminar.",
            }
        )

    source_steps = [step for step in steps if step.get("name") in STEP_SOURCE_LABELS]
    # A failed step explains more than a partial one of the same source.
    for wanted in ("failed", "partial"):
        for step in source_steps:
            step_name = str(step["name"])
            source_id = step_name.split("_", 1)[0]
            if source_id in reported_sources or step_issue_status(step) != wanted:
                continue
            issues.append(
                {
                    "sourceId": source_id,
                    "sourceLabel": STEP_SOURCE_LABELS[step_name],
                    "status": wanted,
                    "summary": summarize_step_issue(step, wanted),
                }
            )
            reported_sources.add(source_id)

    return issues


def step_issue_status(step: dict) -> str:
    """Mirror the conditions that make the runner call a run partial or failed."""
    status = str(step.get("status") or "").strip().lower()
    if status in {"failed", "partial"}:
        return status
    unproven = (
        status == "success"
        and str(step.get("name") or "").endswith("_matches")
        and step.get("inventory_authoritative") is False
    )
    return "partial" if unproven else ""


def summarize_step_issue(step: dict, status: str) -> str:
    detail = str(step.get("detail") or "").strip()
    if detail:
        return summarize_issue_detail(detail)
    if status == "partial":
        return summarize_unconfirmed_inventory(step)
    exit_code = step.get("exit_code")
    if exit_code:
        return f"La consulta de esta fuente no pudo completarse (código {exit_code})."
    return "La consulta terminó, pero no se pudo confirmar la lista de remates."


def step_error_detail(stdout_text: str, stderr_text: str) -> str:
    """Return the first error a source script reported, or how it crashed."""
    for line in stdout_text.splitlines():
        if line.strip().startswith("[ERR]"):
            return line.strip().removeprefix("[ERR]").strip()[:MAX_DETAIL_LENGTH]
    crash_lines = [line.strip() for line in stderr_text.splitlines() if line.strip()]
    return crash_lines[-1][:MAX_DETAIL_LENGTH] if crash_lines else ""


def join_labels(labels: list[str]) -> str:
    if len(labels) < 2:
        return "".join(labels)
    return f"{', '.join(labels[:-1])} y {labels[-1]}"


def summarize_issue_sources(issues: list[dict[str, str]]) -> str:
    """Name the affected sources in one short line, for subjects and titles."""
    if not issues:
        return ""
    labels = [issue["sourceLabel"] for issue in issues]
    statuses = {issue["status"] for issue in issues}
    names = join_labels(labels) if len(labels) <= 3 else f"{len(labels)} casas"
    plural = len(labels) > 1 or issues[0]["sourceId"] == "extra_sources"
    if statuses == {"failed"}:
        return f"{names} no se {'pudieron' if plural else 'pudo'} revisar"
    if statuses == {"partial"}:
        return f"{names} se {'revisaron' if plural else 'revisó'} a medias"
    return f"Problemas en {names}"
