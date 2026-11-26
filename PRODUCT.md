# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary users:** University students working on software engineering capstone/graduation projects (đồ án / KLTN) and faculty/thesis reviewers evaluating end-to-end SRS quality and architecture synthesis.
- **Secondary users:** Business analysts (BA), software developers, and software architects who need to turn raw, unstructured Vietnamese/English specifications into standardized requirements and editable architecture designs quickly.

## Product Purpose

`SRS Tool` converts raw, messy requirement inputs (PDF with text layer, DOCX, Markdown, TXT, pasted text, and `.eml` email threads) for target Web, Mobile, and IoT systems into:
1. Standardized, de-duplicated, quality-scored **EARS + INCOSE** requirements with full traceability back to immutable source segments.
2. A synthesized **ArchitectureModel** and scored **Tech Stack** recommendations derived from platform YAML knowledge profiles.
3. Editable **PlantUML diagrams across 7 views** (`Context`, `Container`, `Component`, `Sequence`, `ER`, `Deployment`, `Dataflow`), conversational architecture refinement, and exportable SRS + diagram bundles (`.zip`, `.md`, `.csv`, `.puml`, `.svg`, `.png`).

Success means a user can go from raw bilingual specifications to a verified requirement baseline and editable architecture/diagram deliverables without losing a single input requirement, while keeping LLM token usage transparent and controlled.

## Positioning

Unlike generic chat-based LLM SRS generators that rewrite text lossily and hallucinate ungrounded requirements:
- **Lossless Coverage Ledger:** Every input document is split into immutable source `segments` with locators; the system enforces `total_segments == mapped + not_requirement + unresolved + unmapped` and blocks baseline lock while gaps remain.
- **Explicit Epistemic Provenance:** Every requirement carries an explicit origin (`explicit`, `inferred`, or `assumption`), processing tier (`rule`, `local`, `llm`), and deterministic preservation checks that flag dropped numbers, units, named entities, negations, or weakened modality (`phải`/`shall` → `nên`/`should`).
- **3-Tier DecisionRouter (`rule` → `local CPU ML` → `batched LLM`):** Minimizes LLM dependency and cost (`>= 60%` reduction target) and can complete `S1 → S8` end-to-end with 0 LLM calls under Eco / quota-exhausted conditions.
- **Single-Source-of-Truth Architecture & Dual-Mode Diagrams:** `ArchitectureModel` JSON drives all 7 PlantUML views rendered in an air-gapped sandbox (`!include <C4/...>`), while allowing per-diagram `detached` manual edits that are never silently overwritten and patch-preview AI changes (`ModelPatch` with optimistic locking).

## Operating Context

- **3-Step Guided Workflow (authoritative current implementation):**
  1. **Step 1 — Document Ingestion & Auto-Worker:** Upload files or paste text/emails; background worker automatically executes pipeline stages `S1 → S8` with live SSE progress and Coverage Ledger tracking (end users are not forced to pick internal pipeline modes or starting stages).
  2. **Step 2 — Requirements Review, Template Suggestions & Baseline Confirmation:** Inspect EARS/INCOSE requirements alongside source citations, answer or skip `S5` clarification questions (skips become `assumption`), manage bilingual glossary terms, apply 1-click missing-requirement suggestions from platform YAML profiles, and lock the baseline to synthesize architecture.
  3. **Step 3 — Multi-Diagram & Tech Stack Studio:** Switch across 7 diagram views, swap Tech Stack alternatives, edit PlantUML directly in `model`/`detached` dual mode, refine architecture or switch views via the Architecture Chatbot, and export `.zip` / individual deliverables.
- **Evaluation Ritual:** Frequently demonstrated live to thesis advisors/reviewers using the built-in 1-click bilingual sample project (`Dự án mẫu Song ngữ`) as well as custom student SRS documents.
- **Environment:** Web SPA (`srs-tool/apps/web`) backed by modular monolith API (`srs-tool/apps/api`), BullMQ Worker (`srs-tool/apps/worker`, with in-process fallback for local dev/offline demos), PostgreSQL (`pgvector` + RLS), Redis, object storage, and air-gapped PlantUML server (with offline SVG fallback).

## Capabilities and Constraints

- **Confirmed Capabilities:**
  - Instant Vietnamese/English (`vi` / `en`) UI language switching without page reload (`NFR-USA-001`), plus bilingual & mixed-language document processing.
  - Multi-platform target project profiles (`web`, `mobile`, `iot`, `shared`) with YAML checklists, default metrics, tech catalog, and ASR tactics catalog.
  - Multi-document project ingestion (up to 10 files, 20 MB/file, SHA-256 deduplication; rejects scanned image-only PDFs cleanly with guidance).
  - Requirement version history (`diff` / `revert`), daily UTC token quota visibility (`used / daily_limit`), and strict project ownership isolation.
  - Authoritative scope follows the current implemented 3-step product (7 diagram views + ZIP export + auto-worker), superseding earlier minimal-scope notes in `Phân_tích_yêu_cầu_công_cụ_chuẩn_hoá_SRS.md`.
- **Non-Negotiable Invariants:**
  - Never delete or mutate source `segments`; maintain Coverage Ledger accounting.
  - Never silently approve `inferred` requirements or hide `assumption` origin; never auto-merge requirements with differing numbers, units, subjects, or negations.
  - Never overwrite `detached` diagrams unless the user explicitly resets to `model`.
  - PlantUML generation and user-edited `.puml` validation must remain air-gapped safe (no external `!include http...` or `%getenv`).
  - Error messages must explain the cause and next actionable step (`NFR-USA-005`).
- **Out of Scope & Undecided Facts:**
  - Out of scope: OCR for scanned PDFs, image/diagram extraction from input docs, meeting audio transcription, source-code generation, project cost estimation, Jira/GitHub sync, real-time multi-user co-editing, native mobile app, billing/payments.
  - Undecided / pending Phase 3–4: Finalized production OAuth deployment details, real LLM provider choice/budget tiers for public hosting, empirical thesis benchmark thresholds (recall, latency, availability targets are still hypotheses until measured).

## Brand Commitments

- **Name:** `SRS Tool` (currently no custom logo mark or external brand book).
- **Voice & Language:** Bilingual Vietnamese and English (`vi` / `en`), clear, technical, honest about provenance and uncertainty, and action-oriented in errors and guidance.

## Evidence on Hand

- **Available:**
  - Built-in bilingual sample project flow in `srs-tool/apps/web` for immediate demo.
  - Platform knowledge YAML profiles (`web`, `mobile`, `iot`, `shared`), `tech-catalog.yaml`, and `tactics-catalog.yaml` in `srs-tool/packages/knowledge`.
  - Requirements analysis (`Phân_tích_yêu_cầu_công_cụ_chuẩn_hoá_SRS.md`) and system architecture specification (`Kiến_trúc_công_cụ_SRS (1).md`) at repository root.
- **Explicit Absences (must NOT be fabricated):**
  - No real customer testimonials, logos, case studies, or press coverage.
  - No finalized empirical benchmark metrics (precision/recall/cost-reduction measurements) or production user counts.
  - No published pricing plans, SLA guarantees, or production deployment claims.

## Product Principles

1. **Zero Silent Information Loss:** Every input sentence stays traceable via immutable source segments and Coverage Ledger gates; condensation never hides or drops requirements.
2. **Radical Provenance Transparency:** Always distinguish what the user stated (`explicit`), what the system proposed (`inferred`), what was skipped (`assumption`), and which tier decided it (`rule` / `local` / `llm`).
3. **Deterministic First, LLM Last:** Maximize zero-token rules and local logic before spending LLM tokens, and degrade gracefully to full Eco completion when quotas or keys are unavailable.
4. **Guided Simplicity Over Internal Plumbing:** Present a focused 3-step workflow from document upload to architecture studio without burdening users with internal worker/pipeline parameters.
5. **User Sovereignty Over Models & Diagrams:** Keep `ArchitectureModel` as the single source of truth, respect manual `detached` diagram edits, and never mutate live architecture without clear user intent or review.
