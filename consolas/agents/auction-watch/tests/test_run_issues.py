import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

import requests

AGENT_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = AGENT_DIR.parents[1]
for path in (REPO_ROOT, AGENT_DIR / "scripts", AGENT_DIR):
    if str(path) not in sys.path:
        sys.path.insert(0, str(path))

import run_watch  # noqa: E402
from run_issues import (  # noqa: E402
    build_run_issues,
    step_error_detail,
    summarize_issue_detail,
    summarize_issue_sources,
)
from sources.remotes import _safe_request_error  # noqa: E402

CLOUDFLARE_SUMMARY = (
    "El sitio pide una verificación de Cloudflare que el agente no puede pasar (HTTP 403)."
)


def issue(label: str, status: str = "failed", summary: str = "x") -> dict[str, str]:
    return {"sourceId": label.lower(), "sourceLabel": label, "status": status, "summary": summary}


def http_error(status: int, headers: dict[str, str] | None = None) -> requests.HTTPError:
    return requests.HTTPError(response=SimpleNamespace(status_code=status, headers=headers or {}))


class IssueReasonTests(unittest.TestCase):
    def test_reasons_are_explained_in_plain_language(self) -> None:
        cases = {
            "feed: HTTP 403": "El sitio rechazó la consulta (HTTP 403).",
            "feed: HTTP 522": "El sitio está caído o no responde (HTTP 522).",
            "HTTPError: 503 Server Error: Unavailable for url: https://a.test/": (
                "El sitio está caído o no responde (HTTP 503)."
            ),
            "HTTP Error 500: Internal Server Error": "El sitio tuvo un error interno (HTTP 500).",
            "HTTP 429": "El sitio pidió frenar: demasiadas consultas (HTTP 429).",
            "feed: timeout": "El servidor no respondió dentro del tiempo esperado.",
            "feed: error de conexión": "No se pudo conectar con el sitio.",
            "subasta 3356: lote 500 sin título": "subasta 3356: lote 500 sin título",
        }
        for detail, expected in cases.items():
            with self.subTest(detail=detail):
                self.assertEqual(summarize_issue_detail(detail), expected)

    def test_cloudflare_challenge_is_told_apart_from_a_plain_403(self) -> None:
        blocked = _safe_request_error(http_error(403, {"cf-mitigated": "challenge"}))
        self.assertEqual(summarize_issue_detail(f"feed: {blocked}"), CLOUDFLARE_SUMMARY)
        self.assertEqual(_safe_request_error(http_error(403)), "HTTP 403")

    def test_step_detail_ignores_noise_and_keeps_the_first_error(self) -> None:
        stdout = "Buscando\n[ERR] listado: HTTP 503\n[ERR] otro\n"
        self.assertEqual(step_error_detail(stdout, "Traceback\nValueError: x"), "listado: HTTP 503")
        self.assertEqual(step_error_detail("ok", "Traceback\nValueError: x\n"), "ValueError: x")
        self.assertEqual(step_error_detail("ok", ""), "")


class RunIssueTests(unittest.TestCase):
    def test_every_partial_or_failed_step_names_its_source(self) -> None:
        cases = [
            ({"name": "bavastro_discovery", "status": "failed", "detail": "HTTP 503"}, "Bavastro", "failed"),
            ({"name": "bavastro_matches", "status": "partial"}, "Bavastro", "partial"),
            ({"name": "castells_matches", "status": "failed", "exit_code": 0}, "Castells", "failed"),
            (
                {"name": "castells_matches", "status": "success", "inventory_authoritative": False},
                "Castells",
                "partial",
            ),
            ({"name": "extra_sources", "status": "failed"}, "Remotes, Todo Remates y Prado", "failed"),
        ]
        for step, label, status in cases:
            with self.subTest(step=step):
                issues = build_run_issues({"steps": [step]})
                self.assertEqual([(i["sourceLabel"], i["status"]) for i in issues], [(label, status)])
                self.assertTrue(issues[0]["summary"])

    def test_healthy_and_skipped_steps_report_nothing(self) -> None:
        steps = [
            {"name": "bavastro_discovery", "status": "success", "inventory_authoritative": True},
            {"name": "bavastro_matches", "status": "skipped", "inventory_authoritative": False},
            {"name": "castells_matches", "status": "success", "inventory_authoritative": True},
            {"name": "extra_sources", "status": "success"},
        ]
        self.assertEqual(build_run_issues({"steps": steps}), [])

    def test_a_failed_step_wins_over_a_partial_one_of_the_same_source(self) -> None:
        issues = build_run_issues(
            {
                "steps": [
                    {"name": "bavastro_discovery", "status": "partial"},
                    {"name": "bavastro_matches", "status": "failed", "detail": "HTTP 503"},
                ]
            }
        )
        self.assertEqual(len(issues), 1)
        self.assertEqual(issues[0]["summary"], "El sitio está caído o no responde (HTTP 503).")

    def test_source_step_is_not_reported_twice_with_the_extra_scanner(self) -> None:
        issues = build_run_issues(
            {
                "steps": [{"name": "extra_sources", "status": "partial"}],
                "extra_sources": {
                    "sources": [
                        {"source_id": "remotes", "label": "Remotes", "status": "failed", "errors": ["HTTP 403"]}
                    ]
                },
            }
        )
        self.assertEqual([i["sourceLabel"] for i in issues], ["Remotes"])

    def test_short_line_names_the_affected_sources(self) -> None:
        self.assertEqual(summarize_issue_sources([]), "")
        self.assertEqual(summarize_issue_sources([issue("Remotes")]), "Remotes no se pudo revisar")
        self.assertEqual(
            summarize_issue_sources([issue("Remotes"), issue("Prado")]),
            "Remotes y Prado no se pudieron revisar",
        )
        self.assertEqual(
            summarize_issue_sources([issue("Bavastro", "partial")]), "Bavastro se revisó a medias"
        )
        self.assertEqual(
            summarize_issue_sources([issue("Remotes"), issue("Prado", "partial")]),
            "Problemas en Remotes y Prado",
        )


class IssueEmailTests(unittest.TestCase):
    def test_steps_keep_the_reason_and_ignore_warnings_of_clean_exits(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            run_dir = Path(temp_dir)
            (run_dir / "err.log").write_text("DeprecationWarning: x\n", encoding="utf-8")
            (run_dir / "out.log").write_text("ok\n", encoding="utf-8")
            steps = [
                run_watch.StepResult("bavastro_discovery", [], "out.log", "err.log", code, status, "", "")
                for code, status in ((0, "partial"), (1, "failed"), (1, "success"))
            ]
            run_watch.attach_step_error_details(steps, run_dir)
        self.assertEqual([step.detail for step in steps], ["", "DeprecationWarning: x", ""])

    def test_canonical_email_says_what_failed_and_why_in_every_format(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            run_dir = Path(temp_dir)
            (run_dir / "summary.md").write_text("summary\n", encoding="utf-8")
            issues = [issue("Remotes", summary=CLOUDFLARE_SUMMARY), issue("<b>Prado</b>", summary="a < b")]
            publication = run_watch.PublicationResult(
                "ha-required", "published", True, True, "ok",
                run_id="run-1", snapshot_hash="a" * 64, canonical_verified=True,
                canonical_snapshot={"matches": [], "counts": {"total_matches": 0}},
            )
            source = {
                "status": "partial_failure",
                "counts": {"total_matches": 0},
                "summaryPath": str(run_dir / "summary.md"),
                "matchViews": [],
                "watchHits": [],
                "issues": issues,
            }
            config = {"AUCTION_WATCH_EMAIL_METHOD": "smtp", "AUCTION_WATCH_EMAIL_TO": "owner@example.test"}
            email = run_watch.prepare_canonical_email_delivery(
                config, {"runId": "run-1", "email": {}, "emailSource": source}, publication, run_dir
            )
            legacy = {key: value for key, value in source.items() if key != "issues"}
            old_email = run_watch.prepare_canonical_email_delivery(
                config, {"runId": "run-1", "email": {}, "emailSource": legacy}, publication, run_dir
            )

        self.assertEqual(
            email["subject"], "[Auction Watch] ⚠️ Remotes y <b>Prado</b> no se pudieron revisar"
        )
        rich = "\n".join(str(item.get("text") or "") for item in email["richParagraphs"])
        for body in (email["body"], email["htmlBody"], rich):
            self.assertIn(CLOUDFLARE_SUMMARY, body)
        self.assertIn("&lt;b&gt;Prado&lt;/b&gt;", email["htmlBody"])
        self.assertNotIn("<b>Prado</b>", email["htmlBody"])
        # Manifests written before this change have no issues to show.
        self.assertEqual(old_email["subject"], "[Auction Watch] ⚠️ Auction Watch: falla parcial")

    def test_subject_keeps_the_match_count_next_to_the_failure(self) -> None:
        self.assertEqual(
            run_watch.build_email_subject("[AW]", "partial_failure", 3, [], [issue("Remotes")]),
            "[AW] ⚠️ Remotes no se pudo revisar · 3 oportunidades activas",
        )
        self.assertEqual(
            run_watch.build_email_subject("[AW]", "success", 3, []), "[AW] 📡 3 oportunidades activas"
        )


if __name__ == "__main__":
    unittest.main()
