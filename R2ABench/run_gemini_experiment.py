#!/usr/bin/env python3
"""Quota-aware multi-model orchestrator for R2ABench using official scripts.

Reuses `generation.direct`, `evaluation_script.evaluate` / `pipeline`, and
`evaluation_script.l1_hierarchy` so results stay faithful to the R2ABench paper
while allowing different Gemini models and daily sample caps per task.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys
import time
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Tuple

from evaluation_script.l0_syntax import evaluate_l0
from evaluation_script.l1_hierarchy import evaluate_hierarchy
from evaluation_script.l1_metrics import VERSION as L1_V2_VERSION
from evaluation_script.l1_structural import L1AlignmentConfig
from evaluation_script.l2_semantic import L2JudgeConfig, l2_resume_is_current
from evaluation_script.pipeline import (
    _csv_truthy,
    _safe_filename,
    build_dataset_index,
    discover_plantuml_files,
    evaluate_files,
    infer_prediction_metadata,
    load_resume_rows,
    write_csv,
)
from evaluation_script.plantuml_parser import PlantUMLParser
from generation.direct import (
    call_openai_chat,
    discover_dataset_samples,
    generate_one,
    sanitize_for_path,
)

PROJECT_ROOT = Path(__file__).resolve().parent
DATASET_DIR = PROJECT_ROOT / "Dataset"
RUNS_DIR = PROJECT_ROOT / "runs"
RESULTS_DIR = PROJECT_ROOT / "Results"

GEMINI_OPENAI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai"
DEFAULT_JUDGE_MODEL = "gemini-3.5-flash-lite"
SUPPORTED_DATASETS = ("E-R2A", "G-R2A")


def _resolve_api_key() -> str:
    return (
        os.environ.get("OPENAI_API_KEY", "").strip()
        or os.environ.get("GEMINI_API_KEY", "").strip()
    )


def _resolve_base_url() -> str:
    return (
        os.environ.get("OPENAI_BASE_URL", "").strip()
        or os.environ.get("OPENAI_API_URL", "").strip()
        or GEMINI_OPENAI_BASE_URL
    ).rstrip("/")


def _is_quota_error(message: str) -> bool:
    lowered = message.lower()
    return (
        "http 429" in lowered
        or "429" in lowered and ("quota" in lowered or "resource_exhausted" in lowered or "too many requests" in lowered)
        or "resource_exhausted" in lowered
        or "quota" in lowered
    )


def _infer_pred_root(pred: Path, dataset: str, explicit_pred_root: Optional[Path]) -> Path:
    if explicit_pred_root is not None:
        return explicit_pred_root.resolve()
    resolved = pred.resolve()
    runs_dataset = (RUNS_DIR / dataset).resolve()
    if resolved == runs_dataset or runs_dataset in resolved.parents:
        return runs_dataset
    output_candidates = [PROJECT_ROOT / "Output" / dataset]
    if dataset == "G-R2A":
        output_candidates.append(PROJECT_ROOT / "Output" / "G-R2A-52")
    for candidate in output_candidates:
        cand_resolved = candidate.resolve()
        if resolved == cand_resolved or cand_resolved in resolved.parents:
            return cand_resolved
    return resolved


def _discover_prediction_files(pred: Path) -> List[Path]:
    files = discover_plantuml_files(pred)
    predicted_only = [p for p in files if p.name == "predicted.puml"]
    return predicted_only if predicted_only else files


def _find_alignment_cache(pred_path: Path, l1_model: Optional[str]) -> Optional[Path]:
    parent = pred_path.parent
    if l1_model:
        exact = parent / f"judge_alignment_v2_{_safe_filename(l1_model)}.json"
        if exact.exists():
            return exact
    matches = sorted(parent.glob("judge_alignment_v2_*.json"))
    return matches[0] if matches else None


def _build_prediction_lookup(
    pred_root: Path,
) -> Tuple[Dict[Tuple[str, str], Path], Dict[Tuple[Optional[str], Optional[str], str], Path], Dict[str, List[Path]]]:
    by_cand: Dict[Tuple[str, str], Path] = {}
    by_wf_model: Dict[Tuple[Optional[str], Optional[str], str], Path] = {}
    by_sample: Dict[str, List[Path]] = {}
    for pred_path in _discover_prediction_files(pred_root):
        meta = infer_prediction_metadata(pred_path, pred_root)
        sample_id = str(meta["sample_id"])
        candidate_id = str(meta["candidate_id"])
        by_cand[(candidate_id, sample_id)] = pred_path
        by_wf_model[(meta["workflow"], meta["model_id"], sample_id)] = pred_path
        by_sample.setdefault(sample_id, []).append(pred_path)
    return by_cand, by_wf_model, by_sample


def _locate_pred_path(
    row: Dict[str, object],
    by_cand: Dict[Tuple[str, str], Path],
    by_wf_model: Dict[Tuple[Optional[str], Optional[str], str], Path],
    by_sample: Dict[str, List[Path]],
) -> Optional[Path]:
    raw_pred_path = str(row.get("pred_path") or "").strip()
    if raw_pred_path:
        direct = Path(raw_pred_path)
        if not direct.is_absolute():
            direct = PROJECT_ROOT / direct
        if direct.exists():
            return direct

    sample_id = str(row.get("sample_id") or "").strip()
    candidate_id = str(row.get("candidate_id") or "").strip()
    if candidate_id and sample_id and (candidate_id, sample_id) in by_cand:
        return by_cand[(candidate_id, sample_id)]

    wf = str(row.get("workflow") or "").strip() or None
    model_id = str(row.get("model_id") or "").strip() or None
    if sample_id and (wf, model_id, sample_id) in by_wf_model:
        return by_wf_model[(wf, model_id, sample_id)]

    matches = by_sample.get(sample_id, [])
    return matches[0] if len(matches) == 1 else None


def recompute_hierarchy_csv(
    eval_csv: Path,
    dataset_dir: Path,
    pred_root: Path,
    out_csv: Path,
    l1_model: Optional[str] = None,
) -> List[Dict[str, object]]:
    """Apply `evaluate_hierarchy` offline over a saved evaluation CSV."""
    rows = load_resume_rows(eval_csv)
    dataset_index = build_dataset_index(dataset_dir)
    by_cand, by_wf_model, by_sample = _build_prediction_lookup(pred_root)
    parser = PlantUMLParser()

    updated: List[Dict[str, object]] = []
    converted = 0
    for row in rows:
        out_row = dict(row)
        if _csv_truthy(out_row.get("l0_valid")) and out_row.get("l1_status") == "completed":
            sample_id = str(out_row.get("sample_id") or "")
            sample = dataset_index.get(sample_id.casefold())
            pred_path = _locate_pred_path(out_row, by_cand, by_wf_model, by_sample)
            if sample and sample.reference_path and pred_path:
                cache_path = _find_alignment_cache(pred_path, l1_model)
                if cache_path:
                    gt = parser.parse(sample.reference_path.read_text(encoding="utf-8"))
                    pred = parser.parse(pred_path.read_text(encoding="utf-8"))
                    alignment = json.loads(cache_path.read_text(encoding="utf-8"))
                    metrics, _ = evaluate_hierarchy(gt, pred, alignment)
                    out_row.update(metrics)
                    converted += 1
        updated.append(out_row)

    write_csv(updated, out_csv)
    print(f"Hierarchy L1 recomputed offline for {converted}/{len(updated)} rows -> {out_csv}")
    return updated


def _to_float(value: object) -> Optional[float]:
    if value is None or value == "":
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _mean(values: Iterable[Optional[float]]) -> Optional[float]:
    clean = [v for v in values if v is not None]
    return sum(clean) / len(clean) if clean else None


def _fmt(value: Optional[float], digits: int = 3) -> str:
    return "-" if value is None else f"{value:.{digits}f}"


def print_summary(rows: List[Dict[str, object]], dataset: str) -> None:
    """Print aggregate L0/L1/L2/ReqCov summary and frozen paper direct baselines."""
    groups: Dict[Tuple[str, str], List[Dict[str, object]]] = {}
    for row in rows:
        wf = str(row.get("workflow") or "-")
        model = str(row.get("model_id") or row.get("candidate_id") or "-")
        groups.setdefault((wf, model), []).append(row)

    print(f"\n=== Summary ({dataset}) ===")
    for (wf, model), items in sorted(groups.items()):
        n_total = len(items)
        l0_pass = [r for r in items if _csv_truthy(r.get("l0_valid"))]
        l1_ok = [r for r in l0_pass if r.get("l1_status") == "completed"]
        l2_ok = [r for r in l0_pass if r.get("l2_status") in {"completed", "completed_with_reqcov_error"}]
        req_ok = [r for r in l0_pass if r.get("l2_requirement_coverage_status") == "completed"]

        node_f1s: List[float] = []
        for r in l1_ok:
            cov = _to_float(r.get("l1_node_coverage"))
            prec = _to_float(r.get("l1_gen_precision"))
            if cov is not None and prec is not None:
                node_f1s.append((2 * cov * prec / (cov + prec)) if (cov + prec) > 0 else 0.0)

        sv = (len(l0_pass) / n_total) if n_total else None
        print(
            f"[{wf} | {model}] n={n_total} L0_pass={len(l0_pass)} (SV={_fmt(sv)}) | "
            f"L1(n={len(l1_ok)}): NodeCov={_fmt(_mean(_to_float(r.get('l1_node_coverage')) for r in l1_ok))}, "
            f"GenPrec={_fmt(_mean(_to_float(r.get('l1_gen_precision')) for r in l1_ok))}, "
            f"NodeF1={_fmt(_mean(node_f1s))}, "
            f"EdgeF1={_fmt(_mean(_to_float(r.get('l1_edge_f1')) for r in l1_ok))}, "
            f"StructSim={_fmt(_mean(_to_float(r.get('l1_structural_similarity')) for r in l1_ok), 2)}, "
            f"LayerAgr={_fmt(_mean(_to_float(r.get('l1_boundary_accuracy')) for r in l1_ok))}"
        )
        print(
            f"  L2(n={len(l2_ok)}): "
            f"Comp={_fmt(_mean(_to_float(r.get('l2_completeness_score')) for r in l2_ok), 2)}, "
            f"Faith={_fmt(_mean(_to_float(r.get('l2_faithfulness_score')) for r in l2_ok), 2)}, "
            f"Rat={_fmt(_mean(_to_float(r.get('l2_architectural_rationality_score')) for r in l2_ok), 2)}, "
            f"Trace={_fmt(_mean(_to_float(r.get('l2_traceability_score')) for r in l2_ok), 2)}, "
            f"Read={_fmt(_mean(_to_float(r.get('l2_readability_score')) for r in l2_ok), 2)} | "
            f"ReqCov(n={len(req_ok)})={_fmt(_mean(_to_float(r.get('l2_requirement_coverage_percent')) for r in req_ok), 2)}%"
        )

    summary_path = RESULTS_DIR / "configuration_summary.csv"
    if summary_path.exists():
        print(f"\n--- Paper frozen `direct` baselines ({dataset}, judged by gpt-5.4-mini) ---")
        with summary_path.open(encoding="utf-8-sig", newline="") as fh:
            for r in csv.DictReader(fh):
                if r.get("dataset") == dataset and r.get("workflow") == "direct":
                    print(
                        f"[{r['model_id']}] n={r['n_total']} SV={_fmt(_to_float(r['sv']))} | "
                        f"NodeF1={_fmt(_to_float(r['node_f1']))}, EdgeF1={_fmt(_to_float(r['edge_f1']))}, "
                        f"StructSim={_fmt(_to_float(r['structural_similarity']), 2)}, "
                        f"LayerAgr={_fmt(_to_float(r['layer_agreement']))} | "
                        f"Comp={_fmt(_to_float(r['l2_completeness_score']), 2)}, "
                        f"Faith={_fmt(_to_float(r['l2_faithfulness_score']), 2)}, "
                        f"ReqCov={_fmt(_to_float(r['req_cov']), 2)}%"
                    )


def cmd_status(_args: argparse.Namespace) -> int:
    for dataset in SUPPORTED_DATASETS:
        samples = discover_dataset_samples(DATASET_DIR, dataset_names=[dataset])
        sample_names = [s.project_name for s in samples]
        print(f"=== Dataset {dataset}: {len(sample_names)} projects ===")
        ds_runs = RUNS_DIR / dataset
        if not ds_runs.exists():
            print("  (no runs directory yet)")
            continue
        found_any = False
        for wf_dir in sorted(p for p in ds_runs.iterdir() if p.is_dir()):
            for model_dir in sorted(p for p in wf_dir.iterdir() if p.is_dir()):
                found_any = True
                done = {
                    name
                    for name in sample_names
                    if (model_dir / name / "predicted.puml").is_file()
                    and (model_dir / name / "predicted.puml").stat().st_size > 0
                }
                missing = [name for name in sample_names if name not in done]
                print(f"  {wf_dir.name}/{model_dir.name}: {len(done)}/{len(sample_names)} generated")
                if missing:
                    preview = ", ".join(missing) if len(missing) <= 20 else ", ".join(missing[:20]) + f", ... (+{len(missing) - 20} more)"
                    print(f"    missing ({len(missing)}): {preview}")
        if not found_any:
            print("  (no generated models yet)")

    csvs = sorted(RUNS_DIR.glob("*.csv")) if RUNS_DIR.exists() else []
    if csvs:
        print("\n=== Evaluation CSVs in runs/ ===")
        for csv_path in csvs:
            rows = load_resume_rows(csv_path)
            l0_ok = sum(1 for r in rows if _csv_truthy(r.get("l0_valid")))
            l1_ok = sum(1 for r in rows if _csv_truthy(r.get("l0_valid")) and r.get("l1_status") == "completed")
            l2_ok = sum(
                1
                for r in rows
                if _csv_truthy(r.get("l0_valid"))
                and r.get("l2_status") == "completed"
                and r.get("l2_requirement_coverage_status") == "completed"
            )
            print(f"  {csv_path.name}: rows={len(rows)}, l0_valid={l0_ok}, l1_completed={l1_ok}, l2+reqcov_completed={l2_ok}")
    return 0


def cmd_generate(args: argparse.Namespace) -> int:
    samples = discover_dataset_samples(
        DATASET_DIR, dataset_names=[args.dataset], sample_names=args.sample
    )
    if not samples:
        raise RuntimeError(f"No samples found under {DATASET_DIR / args.dataset}")

    output_root = args.output_root or (
        RUNS_DIR / args.dataset / "direct" / sanitize_for_path(args.model)
    )
    pending = []
    already_done = []
    for sample in samples:
        pred_path = output_root / sample.project_name / "predicted.puml"
        if not args.force and pred_path.is_file() and pred_path.stat().st_size > 0:
            already_done.append(sample)
        else:
            pending.append(sample)

    if args.max_samples > 0:
        pending = pending[: args.max_samples]

    print(
        f"Dataset={args.dataset} Model={args.model} Output={output_root} | "
        f"total={len(samples)}, already_done={len(already_done)}, to_run={len(pending)}"
    )
    if args.dry_run:
        for sample in pending:
            target = output_root / sample.project_name / "predicted.puml"
            print(f"  [dry-run] {sample.project_name} <- {sample.srs_path} -> {target}")
        return 0

    if not pending:
        print("All selected samples already have non-empty predicted.puml.")
        return 0

    api_key = _resolve_api_key()
    api_url = _resolve_base_url()
    if not api_key:
        raise RuntimeError("Missing API key: set OPENAI_API_KEY or GEMINI_API_KEY.")

    failures = 0
    for idx, sample in enumerate(pending, start=1):
        print(f"[{idx}/{len(pending)}] Generating {sample.project_name} with {args.model}...")
        try:
            result = generate_one(
                sample=sample,
                output_base_dir=output_root,
                client=call_openai_chat,
                api_key=api_key,
                model=args.model,
                api_url=api_url,
                temperature=0.0,
                timeout=args.timeout,
                retries=args.retries,
                retry_backoff=args.retry_backoff,
                force=args.force,
                include_dataset_in_output=False,
            )
            print(f"  {result.status}: {result.predicted_path}")
        except Exception as exc:
            failures += 1
            msg = str(exc)
            print(f"  failed: {msg}", file=sys.stderr)
            if not args.no_stop_on_quota and _is_quota_error(msg):
                print(
                    "Quota/rate limit reached (429/RESOURCE_EXHAUSTED). Progress is saved; rerun the same command later to resume.",
                    file=sys.stderr,
                )
                return 3
        if args.sleep > 0 and idx < len(pending):
            time.sleep(args.sleep)

    return 1 if failures else 0


def _stage_l0_only(
    pred_paths: List[Path], pred_root: Path, dataset_dir: Path, out_csv: Path
) -> int:
    dataset_index = build_dataset_index(dataset_dir)
    rows: List[Dict[str, object]] = []
    for pred_path in pred_paths:
        meta = infer_prediction_metadata(pred_path, pred_root)
        sample = dataset_index.get(str(meta["sample_id"]).casefold())
        puml = pred_path.read_text(encoding="utf-8")
        l0 = evaluate_l0(puml)
        rows.append(
            {
                "sample_id": meta["sample_id"],
                "candidate_id": meta["candidate_id"],
                "workflow": meta["workflow"],
                "model_id": meta["model_id"],
                "project_language": sample.language if sample else None,
                "stage_status": "l0_only",
                "l0_valid": l0.passed,
                "l0_errors": "; ".join(l0.errors),
                "l0_warnings": "; ".join(l0.warnings),
                "l0_node_count": l0.node_count,
                "l0_edge_count": l0.edge_count,
            }
        )
    write_csv(rows, out_csv)
    passed = sum(1 for r in rows if r["l0_valid"])
    print(f"L0 check completed: {passed}/{len(rows)} valid -> {out_csv}")
    for r in rows:
        if not r["l0_valid"]:
            print(f"  [L0 FAIL] {r['candidate_id']}/{r['sample_id']}: {r['l0_errors']}")
    return 0


def _row_complete_for_stage(
    row: Optional[Dict[str, object]],
    stage: str,
    pred_path: Path,
    dataset_sample,
    l2_config: L2JudgeConfig,
) -> bool:
    if not row:
        return False
    if not _csv_truthy(row.get("l0_valid")):
        return True  # L0-invalid rows already short-circuit without judge calls.
    l1_done = row.get("l1_status") in {"completed", "skipped_no_reference"}
    if stage == "l1":
        return l1_done
    req_path = dataset_sample.requirements_path if dataset_sample else None
    reqcov_path = dataset_sample.reqcov_requirements_path if dataset_sample else None
    req_text = req_path.read_text(encoding="utf-8") if req_path and req_path.exists() else None
    puml = pred_path.read_text(encoding="utf-8")
    l2_done = l2_resume_is_current(row, req_text, puml, l2_config, reqcov_path)
    if stage == "l2":
        return l1_done and l2_done
    return l1_done and l2_done


def cmd_eval(args: argparse.Namespace) -> int:
    pred_path = args.pred.resolve()
    dataset_dir = (DATASET_DIR / args.dataset).resolve()
    pred_root = _infer_pred_root(pred_path, args.dataset, args.pred_root)
    pred_paths = _discover_prediction_files(pred_path)
    if not pred_paths:
        raise RuntimeError(f"No PlantUML files found under {pred_path}")

    if args.stage == "l0":
        return _stage_l0_only(pred_paths, pred_root, dataset_dir, args.out)

    api_key = _resolve_api_key()
    if not api_key:
        raise RuntimeError("Missing API key: set OPENAI_API_KEY or GEMINI_API_KEY.")
    base_url = _resolve_base_url()

    os.environ.setdefault("L2_DISABLE_THINKING", "0")
    os.environ["JUDGE_MAX_RETRIES"] = str(args.retries)
    os.environ["JUDGE_RETRY_BACKOFF"] = str(args.retry_backoff)
    os.environ["JUDGE_SLEEP_SECONDS"] = str(args.sleep)
    os.environ["OPENAI_API_KEY"] = api_key
    os.environ["OPENAI_BASE_URL"] = base_url

    l1_config = L1AlignmentConfig(
        enabled=args.stage in {"l1", "all"},
        model=args.l1_model,
        base_url=base_url,
        api_key=api_key,
    )
    l2_config = L2JudgeConfig(
        enabled=args.stage in {"l2", "all"},
        model=args.l2_model,
        base_url=base_url,
        api_key=api_key,
    )

    existing_rows = load_resume_rows(args.out) if args.out.exists() else []
    existing_by_key = {
        (str(r.get("candidate_id")), str(r.get("sample_id"))): r
        for r in existing_rows
        if r.get("candidate_id") and r.get("sample_id")
    }

    # Exclude failed-L1 rows from resume_rows when running L1 so they get retried cleanly.
    resume_rows_for_eval = [
        r
        for r in existing_rows
        if not (_csv_truthy(r.get("l0_valid")) and r.get("l1_status") == "failed" and args.stage in {"l1", "all"})
    ]

    selected_paths = pred_paths
    if args.max_samples > 0:
        dataset_index = build_dataset_index(dataset_dir)
        done_paths: List[Path] = []
        pending_paths: List[Path] = []
        for p in pred_paths:
            meta = infer_prediction_metadata(p, pred_root)
            key = (str(meta["candidate_id"]), str(meta["sample_id"]))
            ds_sample = dataset_index.get(str(meta["sample_id"]).casefold())
            if _row_complete_for_stage(existing_by_key.get(key), args.stage, p, ds_sample, l2_config):
                done_paths.append(p)
            else:
                pending_paths.append(p)
        selected_paths = done_paths + pending_paths[: args.max_samples]
        print(
            f"Eval stage={args.stage} | total={len(pred_paths)}, already_done={len(done_paths)}, "
            f"running_now={min(len(pending_paths), args.max_samples)}, remaining_after={max(0, len(pending_paths) - args.max_samples)}"
        )

    evaluated_rows = evaluate_files(
        selected_paths,
        None,
        None,
        l2_config,
        l1_config,
        pred_root=pred_root,
        dataset_dir=dataset_dir,
        resume_rows=resume_rows_for_eval,
        checkpoint_path=args.out if args.max_samples <= 0 else None,
        progress_logger=lambda msg: print(msg, file=sys.stderr, flush=True),
    )

    evaluated_keys = {
        (str(r.get("candidate_id")), str(r.get("sample_id")))
        for r in evaluated_rows
    }
    merged_rows = list(evaluated_rows)
    for row in existing_rows:
        key = (str(row.get("candidate_id")), str(row.get("sample_id")))
        if key not in evaluated_keys:
            merged_rows.append(row)

    write_csv(merged_rows, args.out)
    print(f"Wrote {len(merged_rows)} evaluation rows to {args.out}")

    if not args.no_hierarchy:
        hier_csv = args.out.with_name(f"{args.out.stem}_hierarchy.csv")
        hier_rows = recompute_hierarchy_csv(
            args.out, dataset_dir, pred_root, hier_csv, l1_model=args.l1_model
        )
        print_summary(hier_rows, args.dataset)
    else:
        print_summary(merged_rows, args.dataset)
    return 0


def cmd_hierarchy(args: argparse.Namespace) -> int:
    dataset_dir = (DATASET_DIR / args.dataset).resolve()
    out_csv = args.out or args.csv.with_name(f"{args.csv.stem}_hierarchy.csv")
    rows = recompute_hierarchy_csv(
        args.csv,
        dataset_dir,
        args.pred_root.resolve(),
        out_csv,
        l1_model=args.l1_model,
    )
    print_summary(rows, args.dataset)
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Quota-aware multi-model Gemini orchestrator for R2ABench."
    )
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_status = sub.add_parser("status", help="Show generation and evaluation progress.")
    p_status.set_defaults(fn=cmd_status)

    p_gen = sub.add_parser("generate", help="Run generation/direct.py with quota-safe stopping.")
    p_gen.add_argument("--dataset", required=True, choices=SUPPORTED_DATASETS)
    p_gen.add_argument("--model", required=True, help="Gemini model ID (e.g., gemini-3.8-flash, gemini-4-hydrogen).")
    p_gen.add_argument("--output-root", type=Path, default=None)
    p_gen.add_argument("--sample", action="append", default=[])
    p_gen.add_argument("--max-samples", type=int, default=0, help="Max pending samples to generate in this run (0 = all).")
    p_gen.add_argument("--sleep", type=float, default=2.0, help="Seconds to pause between requests.")
    p_gen.add_argument("--retries", type=int, default=4)
    p_gen.add_argument("--retry-backoff", type=float, default=12.0)
    p_gen.add_argument("--timeout", type=int, default=600)
    p_gen.add_argument("--force", action="store_true")
    p_gen.add_argument("--dry-run", action="store_true")
    p_gen.add_argument("--no-stop-on-quota", action="store_true")
    p_gen.set_defaults(fn=cmd_generate)

    p_eval = sub.add_parser("eval", help="Run staged evaluation (l0 / l1 / l2 / all) with auto-resume.")
    p_eval.add_argument("--dataset", required=True, choices=SUPPORTED_DATASETS)
    p_eval.add_argument("--pred", type=Path, required=True, help="Prediction directory or file.")
    p_eval.add_argument("--pred-root", type=Path, default=None)
    p_eval.add_argument("--out", type=Path, required=True, help="Output CSV path (also used for resume).")
    p_eval.add_argument("--stage", choices=["l0", "l1", "l2", "all"], default="all")
    p_eval.add_argument("--l1-model", default=DEFAULT_JUDGE_MODEL)
    p_eval.add_argument("--l2-model", default=DEFAULT_JUDGE_MODEL)
    p_eval.add_argument("--max-samples", type=int, default=0, help="Max pending samples to evaluate in this run (0 = all).")
    p_eval.add_argument("--sleep", type=float, default=2.0)
    p_eval.add_argument("--retries", type=int, default=3)
    p_eval.add_argument("--retry-backoff", type=float, default=12.0)
    p_eval.add_argument("--no-hierarchy", action="store_true")
    p_eval.set_defaults(fn=cmd_eval)

    p_hier = sub.add_parser("hierarchy", help="Recompute hierarchy-aware L1 metrics offline from an existing CSV.")
    p_hier.add_argument("--csv", type=Path, required=True)
    p_hier.add_argument("--dataset", required=True, choices=SUPPORTED_DATASETS)
    p_hier.add_argument("--pred-root", type=Path, required=True)
    p_hier.add_argument("--out", type=Path, default=None)
    p_hier.add_argument("--l1-model", default=None)
    p_hier.set_defaults(fn=cmd_hierarchy)

    return parser


def main(argv: Optional[List[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    return args.fn(args)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except RuntimeError as exc:
        print(f"error: {exc}", file=sys.stderr)
        raise SystemExit(2)
