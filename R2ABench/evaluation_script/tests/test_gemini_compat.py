import csv
import io
import json
import os
import tempfile
import unittest
import urllib.error
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

import run_gemini_experiment
from evaluation_script.l1_structural import L1AlignmentConfig, _call_alignment_judge, _post_judge_json
from evaluation_script.l2_semantic import L2JudgeConfig, _chat_completion


class _FakeResponse:
    def __init__(self, payload: dict):
        self._data = json.dumps(payload).encode("utf-8")

    def read(self):
        return self._data

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


def _http_error(url: str, code: int, body: str) -> urllib.error.HTTPError:
    return urllib.error.HTTPError(
        url=url,
        code=code,
        msg="Error",
        hdrs={},
        fp=io.BytesIO(body.encode("utf-8")),
    )


class GeminiCompatibilityTests(unittest.TestCase):
    def test_l1_falls_back_to_json_object_on_http_400(self):
        seen_formats = []
        valid_content = json.dumps(
            {
                "reference_node_coverage": [
                    {"gt_node": "r1", "covered": True, "covering_predicted_nodes": ["p1"]}
                ],
                "predicted_node_grounding": [
                    {"predicted_node": "p1", "grounded": True, "reference_nodes": ["r1"]}
                ],
                "matched_pairs": [
                    {"gt_node": "r1", "predicted_nodes": ["p1"], "is_boundary_correct": True}
                ],
            }
        )

        def fake_urlopen(request, timeout=0):
            body = json.loads(request.data.decode("utf-8"))
            seen_formats.append(body["response_format"]["type"])
            if len(seen_formats) == 1:
                raise _http_error(request.full_url, 400, '{"error": "unsupported schema"}')
            return _FakeResponse({"choices": [{"message": {"content": valid_content}}], "model": "gemini-3.5-flash-lite"})

        with patch("evaluation_script.l1_structural.urllib.request.urlopen", side_effect=fake_urlopen):
            res = _call_alignment_judge(
                prd_summary="SRS",
                gt_nodes=["Global::Auth"],
                predicted_nodes=["Global::AuthService"],
                config=L1AlignmentConfig(
                    enabled=True,
                    model="gemini-3.5-flash-lite",
                    base_url="https://example.invalid/v1beta/openai",
                    api_key="test-key",
                ),
            )

        self.assertEqual(seen_formats, ["json_schema", "json_object"])
        self.assertEqual(res["matched_pairs"][0]["gt_nodes"], ["Global::Auth"])
        self.assertEqual(res["matched_pairs"][0]["predicted_nodes"], ["Global::AuthService"])

    def test_l1_retries_on_http_503(self):
        attempts = []

        def fake_urlopen(request, timeout=0):
            attempts.append(1)
            if len(attempts) == 1:
                raise _http_error(request.full_url, 503, "Service Unavailable")
            return _FakeResponse({"choices": [{"message": {"content": "{}"}}]})

        with patch.dict(
            os.environ,
            {"JUDGE_MAX_RETRIES": "1", "JUDGE_RETRY_BACKOFF": "0", "JUDGE_SLEEP_SECONDS": "0"},
        ), patch("evaluation_script.l1_structural.urllib.request.urlopen", side_effect=fake_urlopen):
            body = _post_judge_json(
                "https://example.invalid/v1beta/openai",
                "test-key",
                {"model": "gemini-3.5-flash-lite", "messages": []},
                30,
                "alignment judge request",
            )

        self.assertEqual(len(attempts), 2)
        self.assertEqual(body["choices"][0]["message"]["content"], "{}")

    def test_l2_retries_on_http_503_and_omits_thinking_when_disabled(self):
        seen_payloads = []

        def fake_urlopen(request, timeout=0):
            seen_payloads.append(json.loads(request.data.decode("utf-8")))
            if len(seen_payloads) == 1:
                raise _http_error(request.full_url, 503, "Service Unavailable")
            return _FakeResponse({"choices": [{"message": {"content": '{"scores":{}}'}}]})

        with patch.dict(
            os.environ,
            {
                "L2_DISABLE_THINKING": "0",
                "JUDGE_MAX_RETRIES": "1",
                "JUDGE_RETRY_BACKOFF": "0",
                "JUDGE_SLEEP_SECONDS": "0",
            },
        ), patch("evaluation_script.l2_semantic.urllib.request.urlopen", side_effect=fake_urlopen):
            text = _chat_completion(
                "prompt",
                L2JudgeConfig(
                    enabled=True,
                    model="gemini-3.5-flash-lite",
                    base_url="https://example.invalid/v1beta/openai",
                    api_key="test-key",
                ),
            )

        self.assertEqual(len(seen_payloads), 2)
        self.assertNotIn("thinking", seen_payloads[0])
        self.assertEqual(text, '{"scores":{}}')

    def test_recompute_hierarchy_matches_frozen_asp_result(self):
        root = Path(__file__).resolve().parents[2]
        l1_csv = root / "Results" / "l1.csv"
        if not l1_csv.exists():
            self.skipTest("Results/l1.csv not present")

        with l1_csv.open(encoding="utf-8-sig", newline="") as fh:
            frozen = next(
                r
                for r in csv.DictReader(fh)
                if r["model_id"] == "claude-sonnet-4-6"
                and r["workflow"] == "direct"
                and r["sample_id"] == "asp"
            )

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            in_csv = tmp_path / "in.csv"
            out_csv = tmp_path / "out_hierarchy.csv"
            with in_csv.open("w", encoding="utf-8-sig", newline="") as fh:
                writer = csv.DictWriter(
                    fh,
                    fieldnames=["sample_id", "candidate_id", "workflow", "model_id", "l0_valid", "l1_status"],
                )
                writer.writeheader()
                writer.writerow(
                    {
                        "sample_id": "asp",
                        "candidate_id": "direct/claude-sonnet-4-6",
                        "workflow": "direct",
                        "model_id": "claude-sonnet-4-6",
                        "l0_valid": "True",
                        "l1_status": "completed",
                    }
                )

            rows = run_gemini_experiment.recompute_hierarchy_csv(
                in_csv,
                root / "Dataset" / "E-R2A",
                root / "Output" / "E-R2A",
                out_csv,
                l1_model="gpt-5.4-mini",
            )

        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertEqual(row["l1_metric_version"], "l1-hierarchy-offline-v1")
        for key in ("l1_edge_precision", "l1_edge_recall", "l1_edge_f1", "l1_structural_similarity"):
            self.assertAlmostEqual(float(row[key]), float(frozen[key]), places=5)
        self.assertEqual(int(row["l1_structural_discrepancy"]), int(frozen["l1_structural_discrepancy"]))
        self.assertEqual(int(row["l1_structural_denominator"]), int(frozen["l1_structural_denominator"]))

    def test_orchestrator_status_and_generate_dry_run(self):
        out_status = io.StringIO()
        with redirect_stdout(out_status):
            rc_status = run_gemini_experiment.main(["status"])
        self.assertEqual(rc_status, 0)
        self.assertIn("Dataset E-R2A: 17 projects", out_status.getvalue())

        out_dry = io.StringIO()
        with tempfile.TemporaryDirectory() as tmp, redirect_stdout(out_dry):
            rc_dry = run_gemini_experiment.main(
                [
                    "generate",
                    "--dataset",
                    "E-R2A",
                    "--model",
                    "gemini-4-hydrogen",
                    "--output-root",
                    tmp,
                    "--dry-run",
                ]
            )
        self.assertEqual(rc_dry, 0)
        self.assertIn("total=17, already_done=0, to_run=17", out_dry.getvalue())
