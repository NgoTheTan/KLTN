import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  ConflictException,
  BadRequestException,
  Inject,
  Optional,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
} from '@nestjs/common';
import { DatabaseService } from '../../db/database.service';
import {
  projects,
  documents,
  segments,
  requirements,
  requirementVersions,
  requirementSources,
  issues,
  questions,
  glossaryTerms,
  runs,
  decisionLog,
} from '../../db/schema';
import { eq, and, asc, desc, inArray, ne } from 'drizzle-orm';
import { QueuePort, StoragePort } from '../../ports';
import { UsageService } from '../usage/usage.service';
import { ArchitectureService } from '../architecture/architecture.service';
import { SseService } from './sse.service';
import { loadCombinedChecklist, loadPlatformDefaults } from '@srs-tool/knowledge';
import {
  S1ParseAndSegment,
  S3ClassifyAndTag,
  CoverageLedger,
  DecisionRouter,
  DEFAULT_STAGE_THRESHOLDS,
  RequirementCodeAllocator,
  runExtraction,
  runClassification,
  runIssueDetection,
  runQuestionBuilding,
  runNormalization,
  runMergeAndReduce,
  runCoverageAndPreservation,
  type ChecklistTopic,
  type IssueForQuestion,
  type RequirementCandidate,
} from '@srs-tool/pipeline';
import type { Language, Platform, ProcessingMode, Segment } from '@srs-tool/schemas';
import * as crypto from 'crypto';

export interface CreateProjectDto {
  name: string;
  platforms: ('web' | 'mobile' | 'iot' | 'shared')[];
  output_language?: 'vi' | 'en';
  constraints?: Record<string, unknown>;
}

export interface PlatformChecklistItem {
  id: string;
  platform: string;
  topic: { vi: string; en: string };
  keywords: { vi: string[]; en: string[] };
  quality: string;
  level: 'required' | 'recommended' | 'conditional';
  question: { vi: string; en: string };
  status: 'covered' | 'mentioned' | 'missing' | 'not_applicable';
  matchedRequirementId?: string;
  reason?: string;
  suggested_statement?: string;
  suggested_priority?: 'must' | 'should';
  default_metric?: string;
}

@Injectable()
export class ProjectsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ProjectsService.name);
  private readonly pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  private isDestroyed = false;

  constructor(
    private readonly dbService: DatabaseService,
    @Inject('QUEUE_PORT') private readonly queue: QueuePort,
    private readonly usageService: UsageService,
    private readonly sseService: SseService,
    @Optional() @Inject('STORAGE_PORT') private readonly storage?: StoragePort,
    @Optional() private readonly archService?: ArchitectureService,
  ) {}

  onModuleDestroy() {
    this.isDestroyed = true;
    for (const timer of this.pendingTimers) {
      clearTimeout(timer);
    }
    this.pendingTimers.clear();
  }

  onModuleInit() {
    // Forward BullMQ background job progress to Server-Sent Events (SSE)
    if (this.queue.onProgress) {
      this.queue.onProgress(({ jobId, progress, data }) => {
        this.sseService.emit(jobId, 'progress', { progress, ...(typeof data === 'object' ? data : {}) });
      });
    }
    if (this.queue.onCompleted) {
      this.queue.onCompleted(({ jobId }) => {
        this.sseService.emit(jobId, 'status', { status: 'succeeded', progress: 100 });
      });
    }
    if (this.queue.onFailed) {
      this.queue.onFailed(({ jobId, failedReason }) => {
        this.sseService.emit(jobId, 'error', { status: 'failed', message: failedReason });
      });
    }
  }

  /**
   * Create a new project.
   */
  async create(data: CreateProjectDto, ownerId: string = '00000000-0000-0000-0000-000000000001') {
    if (!data.name || data.name.trim().length === 0) {
      throw new BadRequestException('Project name cannot be empty');
    }

    const id = crypto.randomUUID();
    const newProject = {
      id,
      ownerId,
      name: data.name.trim(),
      platforms: data.platforms && data.platforms.length > 0 ? data.platforms : ['web'],
      outputLanguage: data.output_language || 'vi',
      constraints: data.constraints || {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    if (this.dbService.isConnected && this.dbService.db) {
      await this.dbService.db.insert(projects).values(newProject);
    } else {
      this.dbService.memProjects.set(id, newProject);
    }

    this.logger.log(`Created project '${newProject.name}' (${id}) for owner=${ownerId}`);
    return newProject;
  }

  /**
   * List all projects for a user.
   */
  async findAll(ownerId: string = '00000000-0000-0000-0000-000000000001') {
    let list: any[] = [];
    if (this.dbService.isConnected && this.dbService.db) {
      list = await this.dbService.db
        .select()
        .from(projects)
        .where(eq(projects.ownerId, ownerId))
        .orderBy(desc(projects.createdAt));
    } else {
      for (const p of this.dbService.memProjects.values()) {
        if (p.ownerId === ownerId) list.push(p);
      }
    }

    return Promise.all(
      list.map(async (p) => ({
        ...p,
        coverage_summary: await this.getCoverage(p.id),
      })),
    );
  }

  /**
   * Get project by ID with stats summary. Enforces ownership when `requesterId` is provided.
   */
  async findOne(id: string, requesterId?: string) {
    let project: any;
    if (this.dbService.isConnected && this.dbService.db) {
      const found = await this.dbService.db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (found.length > 0) project = found[0];
    } else {
      project = this.dbService.memProjects.get(id);
    }

    if (!project) {
      throw new NotFoundException(`Project '${id}' not found`);
    }

    if (requesterId && project.ownerId && project.ownerId !== requesterId) {
      throw new ForbiddenException('You do not have permission to access this project');
    }

    const coverage = await this.getCoverage(id);
    return {
      ...project,
      coverage_summary: coverage,
    };
  }

  /**
   * Update project.
   */
  async update(id: string, data: Partial<CreateProjectDto>, requesterId?: string) {
    const project = await this.findOne(id, requesterId);
    const patchFields = {
      name: data.name ?? project.name,
      platforms: data.platforms ?? project.platforms,
      outputLanguage: data.output_language ?? project.outputLanguage,
      constraints: data.constraints ?? project.constraints,
      updatedAt: new Date(),
    };

    if (this.dbService.isConnected && this.dbService.db) {
      await this.dbService.db.update(projects).set(patchFields).where(eq(projects.id, id));
    } else {
      this.dbService.memProjects.set(id, { ...project, ...patchFields });
    }
    return this.findOne(id, requesterId);
  }

  /**
   * Delete project.
   */
  async delete(id: string, requesterId?: string) {
    await this.findOne(id, requesterId);
    if (this.dbService.isConnected && this.dbService.db) {
      await this.dbService.db.delete(projects).where(eq(projects.id, id));
    } else {
      this.dbService.memProjects.delete(id);
    }
    return { success: true, id };
  }

  /**
   * GET /projects/:id/coverage — Real Coverage Ledger computation scoped strictly to `projectId`.
   */
  async getCoverage(projectId: string) {
    let segList: any[] = [];
    const sourcesMap = new Set<string>();

    if (this.dbService.isConnected && this.dbService.db) {
      segList = await this.dbService.db
        .select()
        .from(segments)
        .where(eq(segments.projectId, projectId));

      const segIds = segList.map((s) => s.id);
      if (segIds.length > 0) {
        const reqSources = await this.dbService.db
          .select()
          .from(requirementSources)
          .where(inArray(requirementSources.segmentId, segIds));
        for (const s of reqSources) {
          sourcesMap.add(s.segmentId);
        }
      }
    } else {
      segList = Array.from(this.dbService.memSegments.values()).filter((s) => s.projectId === projectId);
      const segIds = new Set(segList.map((s) => s.id));
      for (const links of this.dbService.memRequirementSources.values()) {
        for (const link of links) {
          if (segIds.has(link.segmentId)) {
            sourcesMap.add(link.segmentId);
          }
        }
      }
    }

    const total_segments = segList.length;
    let mapped = 0;
    let not_requirement = 0;
    let unresolved = 0;
    let unmapped = 0;

    for (const seg of segList) {
      if (sourcesMap.has(seg.id) || seg.coverageStatus === 'mapped') {
        mapped++;
      } else if (seg.coverageStatus === 'not_requirement') {
        not_requirement++;
      } else if (seg.coverageStatus === 'unresolved') {
        unresolved++;
      } else {
        unmapped++;
      }
    }

    const covered = mapped + not_requirement;
    const coverage_pct = total_segments > 0 ? Math.round((covered / total_segments) * 100) : 100;

    return {
      total_segments,
      mapped,
      not_requirement,
      unresolved,
      unmapped,
      coverage_pct,
    };
  }

  /**
   * GET /projects/:id/segments — List segments with linked requirements for Coverage Ledger inspection.
   */
  async getSegments(projectId: string, requesterId?: string) {
    await this.findOne(projectId, requesterId);
    let segList: any[] = [];
    let docList: any[] = [];
    let reqList: any[] = [];
    let links: any[] = [];

    if (this.dbService.isConnected && this.dbService.db) {
      segList = await this.dbService.db
        .select()
        .from(segments)
        .where(eq(segments.projectId, projectId))
        .orderBy(asc(segments.ordinal));
      docList = await this.dbService.db
        .select()
        .from(documents)
        .where(eq(documents.projectId, projectId));
      reqList = await this.dbService.db
        .select()
        .from(requirements)
        .where(eq(requirements.projectId, projectId));
      const segIds = segList.map((s) => s.id);
      if (segIds.length > 0) {
        links = await this.dbService.db
          .select()
          .from(requirementSources)
          .where(inArray(requirementSources.segmentId, segIds));
      }
    } else {
      segList = Array.from(this.dbService.memSegments.values())
        .filter((s) => s.projectId === projectId)
        .sort((a, b) => (a.ordinal ?? 0) - (b.ordinal ?? 0));
      docList = Array.from(this.dbService.memDocuments.values()).filter((d) => d.projectId === projectId);
      reqList = Array.from(this.dbService.memRequirements.values()).filter((r) => r.projectId === projectId);
      for (const reqLinks of this.dbService.memRequirementSources.values()) {
        links.push(...reqLinks);
      }
    }

    const docMap = new Map(docList.map((d) => [d.id, d.filename]));
    const reqMap = new Map(reqList.map((r) => [r.id, r]));
    const linksBySeg = new Map<string, any[]>();
    for (const l of links) {
      const req = reqMap.get(l.requirementId);
      if (!req) continue;
      const arr = linksBySeg.get(l.segmentId) || [];
      arr.push({
        id: req.id,
        code: req.code,
        statement: req.statement,
        status: req.status,
      });
      linksBySeg.set(l.segmentId, arr);
    }

    return segList.map((s) => ({
      ...s,
      document_filename: s.documentId ? docMap.get(s.documentId) ?? null : null,
      linked_requirements: linksBySeg.get(s.id) ?? [],
    }));
  }

  /**
   * GET /projects/:id/runs — List pipeline runs for a project.
   */
  async listRuns(projectId: string, requesterId?: string) {
    await this.findOne(projectId, requesterId);
    if (this.dbService.isConnected && this.dbService.db) {
      return await this.dbService.db
        .select()
        .from(runs)
        .where(eq(runs.projectId, projectId))
        .orderBy(desc(runs.createdAt));
    }
    return Array.from(this.dbService.memRuns.values())
      .filter((r) => r.projectId === projectId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }

  /**
   * GET /projects/:id/checklist — Platform Checklist evaluated against project requirements and segments.
   * Uses `@srs-tool/knowledge` YAML profiles (`shared.yaml` + selected platform profiles).
   */
  async getChecklist(projectId: string): Promise<PlatformChecklistItem[]> {
    const project = await this.findOne(projectId);
    const platforms: string[] = project.platforms || ['web'];
    const lang: Language = (project.outputLanguage as Language) || 'vi';
    const checklistItems = loadCombinedChecklist(platforms);
    const defaults = loadPlatformDefaults(platforms);

    let reqs: any[] = [];
    let segs: any[] = [];
    const dismissedIssues = new Map<string, string>(); // normalized checklist item id -> reason

    if (this.dbService.isConnected && this.dbService.db) {
      reqs = await this.dbService.db.select().from(requirements).where(eq(requirements.projectId, projectId));
      segs = await this.dbService.db.select().from(segments).where(eq(segments.projectId, projectId));
      const issueList = await this.dbService.db
        .select()
        .from(issues)
        .where(and(eq(issues.projectId, projectId), eq(issues.status, 'not_applicable')));
      for (const iss of issueList) {
        const cleanId = String(iss.ruleId || '').replace(/^CHECKLIST[-:]/i, '');
        dismissedIssues.set(cleanId, iss.reason || 'User marked not applicable');
      }
    } else {
      reqs = Array.from(this.dbService.memRequirements.values()).filter((r) => r.projectId === projectId);
      segs = Array.from(this.dbService.memSegments.values()).filter((s) => s.projectId === projectId);
      for (const iss of this.dbService.memIssues.values()) {
        if (iss.projectId === projectId && iss.status === 'not_applicable') {
          const cleanId = String(iss.ruleId || '').replace(/^CHECKLIST[-:]/i, '');
          dismissedIssues.set(cleanId, iss.reason || 'User marked not applicable');
        }
      }
    }

    return checklistItems.map((item) => {
      const suggestion = this.buildTemplateSuggestion(item, lang, defaults);
      if (dismissedIssues.has(item.id)) {
        return {
          ...item,
          ...suggestion,
          status: 'not_applicable' as const,
          reason: dismissedIssues.get(item.id),
        };
      }

      const allKeywords = [...(item.keywords.vi || []), ...(item.keywords.en || [])].map((k) => k.toLowerCase());

      // 1. Check against extracted/normalized requirements
      for (const req of reqs) {
        if (req.status === 'rejected' || req.status === 'merged') continue;
        const text = `${req.statement || ''} ${req.statementOriginal || ''}`.toLowerCase();
        if (allKeywords.some((kw) => text.includes(kw))) {
          return {
            ...item,
            ...suggestion,
            status: 'covered' as const,
            matchedRequirementId: req.id,
          };
        }
      }

      // 2. Check against raw segments (mentioned but not yet normalized into a requirement)
      for (const seg of segs) {
        const text = (seg.text || '').toLowerCase();
        if (allKeywords.some((kw) => text.includes(kw))) {
          return {
            ...item,
            ...suggestion,
            status: 'mentioned' as const,
          };
        }
      }

      // 3. Missing
      return {
        ...item,
        ...suggestion,
        status: 'missing' as const,
      };
    });
  }

  /**
   * POST /projects/:id/checklist/:itemId/apply-template — Create a confirmed template requirement from checklist suggestion.
   */
  async applyTemplateSuggestion(
    projectId: string,
    itemId: string,
    customStatement?: string,
    priority?: 'must' | 'should',
  ) {
    const checklist = await this.getChecklist(projectId);
    const cleanId = itemId.replace(/^CHECKLIST[-:]/i, '');
    const item = checklist.find((c) => c.id === cleanId);
    if (!item) {
      throw new NotFoundException(`Checklist template '${itemId}' not found for project platforms`);
    }

    const project = await this.findOne(projectId);
    const lang: Language = (project.outputLanguage as Language) || 'vi';
    const statement = customStatement?.trim() || item.suggested_statement || item.topic[lang];
    const reqId = crypto.randomUUID();
    const now = new Date();
    const isFunctional = item.quality === 'functionality';
    const reqType = isFunctional ? 'functional' : 'non-functional';

    // Allocate sequential code
    let existingCodes: string[] = [];
    if (this.dbService.isConnected && this.dbService.db) {
      const existing = await this.dbService.db
        .select({ code: requirements.code })
        .from(requirements)
        .where(eq(requirements.projectId, projectId));
      existingCodes = existing.map((e) => e.code);
    } else {
      existingCodes = Array.from(this.dbService.memRequirements.values())
        .filter((r) => r.projectId === projectId)
        .map((r) => r.code);
    }
    const allocator = new RequirementCodeAllocator(existingCodes.filter((c) => !c.startsWith('TMP-')));
    const targetPlatforms = item.platform === 'shared' ? project.platforms || ['web'] : [item.platform];
    const code = allocator.next(reqType, targetPlatforms, statement);

    const record = {
      id: reqId,
      projectId,
      code,
      type: reqType,
      platforms: targetPlatforms,
      earsPattern: 'ubiquitous',
      statement,
      statementOriginal: `[Template: ${item.topic[lang]}] ${statement}`,
      language: lang,
      rationale:
        lang === 'vi'
          ? `Bổ sung từ mẫu khuyến nghị nền tảng ${item.platform.toUpperCase()} (${item.topic.vi}).`
          : `Added from ${item.platform.toUpperCase()} platform template (${item.topic.en}).`,
      acceptanceCriteria:
        lang === 'vi'
          ? `Given hệ thống đang vận hành bình thường\nWhen kiểm tra tiêu chí "${item.topic.vi}"\nThen hệ thống phải đáp ứng: ${statement}`
          : `Given the system is operational\nWhen verifying "${item.topic.en}"\nThen ${statement}`,
      verificationMethod: 'test',
      priority: priority || item.suggested_priority || (item.level === 'required' ? 'must' : 'should'),
      metric: item.default_metric ? { response_measure: item.default_metric } : null,
      isAsr: ['performance', 'security', 'reliability', 'scalability', 'efficiency'].includes(item.quality),
      origin: 'inferred',
      status: 'approved',
      qualityScore: 95,
      issues: [],
      resolvedBy: 'rule',
      confidence: 1.0,
      createdAt: now,
      updatedAt: now,
    };

    if (this.dbService.isConnected && this.dbService.db) {
      await this.dbService.db.insert(requirements).values(record);
      await this.dbService.db.insert(requirementVersions).values({
        requirementId: reqId,
        version: 1,
        snapshot: record as unknown as Record<string, unknown>,
        changedBy: 'template_suggestion',
      });
    } else {
      this.dbService.memRequirements.set(reqId, record);
      this.dbService.memRequirementVersions.set(reqId, [
        {
          id: crypto.randomUUID(),
          requirementId: reqId,
          version: 1,
          snapshot: record,
          changedBy: 'template_suggestion',
          createdAt: now,
        },
      ]);
    }

    return record;
  }

  /**
   * PATCH /projects/:id/checklist/:itemId — Mark checklist item as not applicable or re-open.
   * Uses proper UUID primary keys on `issues` and canonical `CHECKLIST-<itemId>` ruleId.
   */
  async updateChecklistItem(
    projectId: string,
    itemId: string,
    data: { not_applicable: boolean; reason?: string },
  ) {
    const cleanItemId = itemId.replace(/^CHECKLIST[-:]/i, '');
    const canonicalRuleId = `CHECKLIST-${cleanItemId}`;
    const status = data.not_applicable ? 'not_applicable' : 'open';
    const reason = data.not_applicable ? data.reason || 'Marked not applicable by user' : null;

    if (this.dbService.isConnected && this.dbService.db) {
      const existing = await this.dbService.db
        .select()
        .from(issues)
        .where(
          and(
            eq(issues.projectId, projectId),
            inArray(issues.ruleId, [canonicalRuleId, cleanItemId, `CHECKLIST:${cleanItemId}`]),
          ),
        )
        .limit(1);

      if (existing.length > 0) {
        await this.dbService.db
          .update(issues)
          .set({ status, reason })
          .where(eq(issues.id, existing[0]!.id));
      } else {
        await this.dbService.db.insert(issues).values({
          id: crypto.randomUUID(),
          projectId,
          requirementId: null,
          kind: 'missing',
          ruleId: canonicalRuleId,
          severity: 'warning',
          status,
          reason,
          createdAt: new Date(),
        });
      }
    } else {
      let matchedKey: string | undefined;
      for (const [k, iss] of this.dbService.memIssues.entries()) {
        const cleanRule = String(iss.ruleId || '').replace(/^CHECKLIST[-:]/i, '');
        if (iss.projectId === projectId && cleanRule === cleanItemId) {
          matchedKey = k;
          break;
        }
      }
      const id = matchedKey ?? crypto.randomUUID();
      this.dbService.memIssues.set(id, {
        id,
        projectId,
        requirementId: null,
        kind: 'missing',
        ruleId: canonicalRuleId,
        severity: 'warning',
        status,
        reason,
        createdAt: new Date(),
      });
    }

    return {
      projectId,
      itemId: cleanItemId,
      ruleId: canonicalRuleId,
      status,
      reason,
    };
  }

  /**
   * POST /projects/:id/lock-baseline — Enforces the 3 baseline gates before locking requirements:
   * 1. Coverage Ledger has 0 `unmapped` and 0 `unresolved` segments (`FR-ING-007` / `FR-REQ-011`)
   * 2. No pending clarification questions remain
   * 3. Every `origin === 'inferred'` requirement has been explicitly confirmed (`status === 'approved' | 'baseline'`, `FR-REQ-008`)
   */
  async lockBaseline(projectId: string, requesterId?: string) {
    const project = await this.findOne(projectId, requesterId);
    const coverage = await this.getCoverage(projectId);

    if (coverage.unmapped > 0 || coverage.unresolved > 0) {
      throw new ConflictException(
        `Cannot lock baseline: Coverage Ledger has ${coverage.unmapped} unmapped and ${coverage.unresolved} unresolved segment(s). Complete or clarify all segments first.`,
      );
    }

    let pendingQuestions: any[] = [];
    let activeReqs: any[] = [];

    if (this.dbService.isConnected && this.dbService.db) {
      pendingQuestions = await this.dbService.db
        .select()
        .from(questions)
        .where(and(eq(questions.projectId, projectId), eq(questions.status, 'pending')));
      activeReqs = await this.dbService.db
        .select()
        .from(requirements)
        .where(and(eq(requirements.projectId, projectId), ne(requirements.status, 'rejected')));
    } else {
      pendingQuestions = Array.from(this.dbService.memQuestions.values()).filter(
        (q) => q.projectId === projectId && q.status === 'pending',
      );
      activeReqs = Array.from(this.dbService.memRequirements.values()).filter(
        (r) => r.projectId === projectId && r.status !== 'rejected',
      );
    }

    if (pendingQuestions.length > 0) {
      throw new ConflictException(
        `Cannot lock baseline: ${pendingQuestions.length} clarification question(s) are still pending. Answer or skip them first.`,
      );
    }

    const unconfirmedInferred = activeReqs.filter(
      (r) => r.origin === 'inferred' && r.status !== 'approved' && r.status !== 'baseline',
    );
    if (unconfirmedInferred.length > 0) {
      const codes = unconfirmedInferred.map((r) => r.code).join(', ');
      throw new ConflictException(
        `Cannot lock baseline: inferred requirement(s) [${codes}] must be explicitly confirmed before baseline lock (FR-REQ-008).`,
      );
    }

    const now = new Date();
    if (this.dbService.isConnected && this.dbService.db) {
      if (activeReqs.length > 0) {
        await this.dbService.db
          .update(requirements)
          .set({ status: 'baseline', updatedAt: now })
          .where(and(eq(requirements.projectId, projectId), ne(requirements.status, 'rejected')));
      }
      await this.dbService.db
        .update(projects)
        .set({
          constraints: {
            ...(project.constraints || {}),
            baseline_locked: true,
            baseline_locked_at: now.toISOString(),
          },
          updatedAt: now,
        })
        .where(eq(projects.id, projectId));
    } else {
      for (const r of activeReqs) {
        r.status = 'baseline';
        r.updatedAt = now;
      }
      const memProj = this.dbService.memProjects.get(projectId);
      if (memProj) {
        memProj.constraints = {
          ...(memProj.constraints || {}),
          baseline_locked: true,
          baseline_locked_at: now.toISOString(),
        };
        memProj.updatedAt = now;
      }
    }

    return {
      project_id: projectId,
      status: 'baseline_locked',
      locked_requirements: activeReqs.length,
      locked_at: now.toISOString(),
      coverage,
    };
  }

  /**
   * POST /projects/:id/confirm-requirements — Simplified 1-click confirmation flow:
   * Approves active/inferred requirements, resolves uncovered segments & pending questions,
   * locks baseline, and synthesizes initial Architecture Model + Tech Stack for Step 3.
   */
  async confirmAllRequirements(projectId: string, requesterId?: string) {
    const project = await this.findOne(projectId, requesterId);
    const now = new Date();

    if (this.dbService.isConnected && this.dbService.db) {
      const segs = await this.dbService.db.select().from(segments).where(eq(segments.projectId, projectId));
      const sources =
        segs.length > 0
          ? await this.dbService.db
              .select()
              .from(requirementSources)
              .where(inArray(requirementSources.segmentId, segs.map((s) => s.id)))
          : [];
      const mappedSegIds = new Set(sources.map((s) => s.segmentId));
      for (const seg of segs) {
        if (seg.coverageStatus === 'unmapped' || seg.coverageStatus === 'unresolved') {
          await this.dbService.db
            .update(segments)
            .set({ coverageStatus: mappedSegIds.has(seg.id) ? 'mapped' : 'not_requirement' })
            .where(eq(segments.id, seg.id));
        }
      }

      await this.dbService.db
        .update(questions)
        .set({ status: 'skipped' })
        .where(and(eq(questions.projectId, projectId), eq(questions.status, 'pending')));

      await this.dbService.db
        .update(requirements)
        .set({ status: 'approved', updatedAt: now })
        .where(and(eq(requirements.projectId, projectId), ne(requirements.status, 'rejected')));
    } else {
      const mappedSegIds = new Set<string>();
      for (const links of this.dbService.memRequirementSources.values()) {
        for (const l of links) mappedSegIds.add(l.segmentId);
      }
      for (const seg of this.dbService.memSegments.values()) {
        if (seg.projectId === projectId && (seg.coverageStatus === 'unmapped' || seg.coverageStatus === 'unresolved')) {
          seg.coverageStatus = mappedSegIds.has(seg.id) ? 'mapped' : 'not_requirement';
        }
      }
      for (const q of this.dbService.memQuestions.values()) {
        if (q.projectId === projectId && q.status === 'pending') {
          q.status = 'skipped';
        }
      }
      for (const r of this.dbService.memRequirements.values()) {
        if (r.projectId === projectId && r.status !== 'rejected') {
          r.status = 'approved';
          r.updatedAt = now;
        }
      }
    }

    const lockResult = await this.lockBaseline(projectId, requesterId);
    let architecture: any = null;
    if (this.archService) {
      architecture = await this.archService.synthesizeArchitecture(projectId);
    }

    return {
      ...lockResult,
      project_id: project.id,
      architecture,
    };
  }

  /**
   * POST /projects/:id/runs — Start a pipeline run on the worker (or in-process worker fallback when Redis is offline).
   */
  async startRun(
    projectId: string,
    options: { mode?: 'eco' | 'standard' | 'thorough'; from_stage?: number },
    userId: string = '00000000-0000-0000-0000-000000000001',
  ) {
    await this.findOne(projectId);
    const runId = crypto.randomUUID();
    const mode = options.mode || 'standard';
    const fromStage = options.from_stage || 1;

    // Estimate token quota: eco=0, standard=5000, thorough=15000
    const estimatedTokens = mode === 'eco' ? 0 : mode === 'thorough' ? 15000 : 5000;

    if (estimatedTokens > 0) {
      await this.usageService.reserve(userId, estimatedTokens, runId);
    }

    const runRecord = {
      id: runId,
      projectId,
      kind: 'pipeline',
      mode,
      fromStage,
      status: 'queued',
      progress: 0,
      errorMessage: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    if (this.dbService.isConnected && this.dbService.db) {
      await this.dbService.db.insert(runs).values(runRecord);
    } else {
      this.dbService.memRuns.set(runId, runRecord);
    }

    await this.queue.enqueue({
      type: 'pipeline',
      projectId,
      runId,
      mode,
      fromStage,
    });

    this.sseService.emit(runId, 'status', { status: 'queued', progress: 0, mode });

    // Trigger asynchronous in-process worker when external Redis Worker is offline (local dev / sandbox)
    const redisOnline = Boolean((this.queue as any).isConnected?.());
    if (!redisOnline && this.storage && !this.isDestroyed) {
      const timer = setTimeout(() => {
        this.pendingTimers.delete(timer);
        if (!this.isDestroyed) {
          void this.executeInProcessWorker(projectId, runId, mode, fromStage);
        }
      }, 25);
      timer.unref?.();
      this.pendingTimers.add(timer);
    }

    this.logger.log(`Created Run ${runId} for project=${projectId} (mode=${mode}, fromStage=${fromStage})`);
    return {
      run_id: runId,
      projectId,
      mode,
      from_stage: fromStage,
      status: 'queued',
      estimated_tokens: estimatedTokens,
    };
  }

  /**
   * GET /runs/:id — Get run status and progress.
   */
  async getRun(runId: string) {
    let run: any;
    if (this.dbService.isConnected && this.dbService.db) {
      const found = await this.dbService.db.select().from(runs).where(eq(runs.id, runId)).limit(1);
      if (found.length > 0) run = found[0];
    } else {
      run = this.dbService.memRuns.get(runId);
    }

    if (!run) throw new NotFoundException(`Run '${runId}' not found`);

    const qStatus = await this.queue.getJobStatus(runId);
    return {
      ...run,
      queue_status: qStatus.status,
    };
  }

  /**
   * GET /runs/:id/decisions — Tier statistics and decision log entries.
   */
  async getRunDecisions(runId: string) {
    let logs: any[] = [];
    if (this.dbService.isConnected && this.dbService.db) {
      logs = await this.dbService.db.select().from(decisionLog).where(eq(decisionLog.runId, runId));
    } else {
      logs = this.dbService.memDecisionLogs.filter((l) => l.runId === runId);
    }

    let tier0Count = 0;
    let tier1Count = 0;
    let tier2Count = 0;
    const pendingLlm: any[] = [];
    const needsReview: any[] = [];

    for (const l of logs) {
      if (l.tier === 'rule') tier0Count++;
      else if (l.tier === 'local') tier1Count++;
      else if (l.tier === 'llm') tier2Count++;

      if (l.status === 'pending_llm') pendingLlm.push(l);
      if (l.status === 'needs_review') needsReview.push(l);
    }

    const total = logs.length || 1;
    return {
      run_id: runId,
      total_decisions: logs.length,
      tier_breakdown: {
        tier0_rule_pct: Math.round((tier0Count / total) * 100),
        tier1_local_pct: Math.round((tier1Count / total) * 100),
        tier2_llm_pct: Math.round((tier2Count / total) * 100),
      },
      pending_llm_items: pendingLlm,
      needs_review_items: needsReview,
    };
  }

  /**
   * POST /runs/:id/escalate — Escalate pending LLM items.
   */
  async escalateRun(runId: string, userId: string = '00000000-0000-0000-0000-000000000001') {
    const run = await this.getRun(runId);
    const usage = await this.usageService.getCurrentUsage(userId);

    if (usage.remainingTokens < 2000) {
      throw new ForbiddenException('Insufficient token quota to escalate LLM items');
    }

    await this.queue.enqueue({
      type: 'pipeline',
      projectId: run.projectId,
      runId,
      mode: 'standard',
      escalate: true,
    });

    this.sseService.emit(runId, 'status', { status: 'running', message: 'Escalating pending LLM items' });
    return { run_id: runId, status: 'escalating' };
  }

  /**
   * POST /runs/:id/cancel — Cancel a running/queued pipeline run (FR-RVW-007).
   */
  async cancelRun(runId: string) {
    const run = await this.getRun(runId);
    if (run.status === 'succeeded' || run.status === 'failed' || run.status === 'cancelled') {
      return { run_id: runId, status: run.status };
    }

    const now = new Date();
    if (this.dbService.isConnected && this.dbService.db) {
      await this.dbService.db
        .update(runs)
        .set({ status: 'cancelled', updatedAt: now })
        .where(eq(runs.id, runId));
    } else {
      const memRun = this.dbService.memRuns.get(runId);
      if (memRun) {
        memRun.status = 'cancelled';
        memRun.updatedAt = now;
      }
    }

    this.sseService.emit(runId, 'status', { status: 'cancelled', message: 'Run cancelled by user' });
    return { run_id: runId, status: 'cancelled' };
  }

  /**
   * SSE Stream for Run events.
   */
  getRunEventStream(runId: string) {
    return this.sseService.getEventStream(runId);
  }

  /**
   * Generates a concrete, measurable requirement suggestion from platform YAML profile defaults.
   */
  private buildTemplateSuggestion(
    item: { id: string; platform: string; topic: { vi: string; en: string }; quality: string; level: string },
    lang: Language,
    defaults: Record<string, string | number | boolean>,
  ): {
    suggested_statement: string;
    suggested_priority: 'must' | 'should';
    default_metric?: string;
  } {
    const suggested_priority = item.level === 'required' ? 'must' : 'should';
    const viMap: Record<string, { stmt: string; metric: string }> = {
      'web-browser': {
        stmt: 'Hệ thống phải hỗ trợ hiển thị responsive trên Google Chrome, Firefox, Edge, Safari phiên bản mới nhất (>= 120) trên desktop và tablet.',
        metric: 'Chrome/Edge/Safari/Firefox >= 120',
      },
      'web-perf': {
        stmt: `Hệ thống phải tải trang và phản hồi các yêu cầu API chính trong thời gian tối đa ${defaults['response_time_p95_ms'] ?? 200}ms ở bách phân vị p95.`,
        metric: `p95 <= ${defaults['response_time_p95_ms'] ?? 200}ms`,
      },
      'web-load': {
        stmt: `Hệ thống phải đáp ứng tối thiểu ${defaults['max_concurrent_users'] ?? 1000} người dùng truy cập đồng thời mà không suy giảm quá 10% độ trễ.`,
        metric: `>= ${defaults['max_concurrent_users'] ?? 1000} concurrent users`,
      },
      'web-auth': {
        stmt: `Khi người dùng đăng nhập, hệ thống phải xác thực qua OAuth 2.0 / JWT và tự động kết thúc phiên không hoạt động sau ${defaults['session_timeout_min'] ?? 30} phút.`,
        metric: `Session timeout = ${defaults['session_timeout_min'] ?? 30} min`,
      },
      'web-authz': {
        stmt: 'Hệ thống phải áp dụng kiểm soát truy cập theo vai trò (RBAC) và từ chối mọi thao tác vượt quyền với mã HTTP 403.',
        metric: '100% endpoint kiểm tra RBAC',
      },
      'web-avail': {
        stmt: `Hệ thống phải duy trì mức khả dụng tối thiểu ${defaults['availability_pct'] ?? 99.9}% mỗi tháng ngoài khung giờ bảo trì định kỳ.`,
        metric: `SLA >= ${defaults['availability_pct'] ?? 99.9}%`,
      },
      'web-a11y': {
        stmt: 'Giao diện Web phải tuân thủ chuẩn truy cập WCAG 2.1 mức AA và hỗ trợ điều hướng đầy đủ bằng bàn phím.',
        metric: 'WCAG 2.1 AA',
      },
      'web-i18n': {
        stmt: 'Hệ thống phải hỗ trợ song ngữ Tiếng Việt và Tiếng Anh theo múi giờ chuẩn UTC+7 cho toàn bộ giao diện và tài liệu xuất.',
        metric: 'vi / en (UTC+7)',
      },
      'shared-backup': {
        stmt: `Hệ thống phải sao lưu cơ sở dữ liệu tự động hàng ngày với mục tiêu RPO <= ${defaults['backup_rpo_hours'] ?? 24} giờ và RTO <= ${defaults['backup_rto_hours'] ?? 4} giờ.`,
        metric: `RPO <= ${defaults['backup_rpo_hours'] ?? 24}h, RTO <= ${defaults['backup_rto_hours'] ?? 4}h`,
      },
      'shared-audit': {
        stmt: `Hệ thống phải ghi nhật ký kiểm toán mọi thao tác thay đổi dữ liệu nhạy cảm và lưu trữ tối thiểu ${defaults['audit_retention_days'] ?? 90} ngày.`,
        metric: `Retention >= ${defaults['audit_retention_days'] ?? 90} ngày`,
      },
      'shared-privacy': {
        stmt: 'Hệ thống phải mã hoá toàn bộ lưu lượng truyền tải bằng TLS 1.3 và mã hoá dữ liệu nhạy cảm khi lưu trữ bằng AES-256.',
        metric: 'TLS 1.3 + AES-256',
      },
      'shared-ratelimit': {
        stmt: `Hệ thống phải giới hạn tần suất tối đa ${defaults['rate_limit_rpm'] ?? 60} yêu cầu/phút cho mỗi người dùng hoặc địa chỉ IP nhằm chống lạm dụng.`,
        metric: `${defaults['rate_limit_rpm'] ?? 60} req/phút`,
      },
      'mob-platform': {
        stmt: `Ứng dụng di động phải hỗ trợ iOS từ phiên bản ${defaults['min_ios_version'] ?? '16.0'} và Android từ API ${defaults['min_android_api'] ?? 26} trở lên.`,
        metric: `iOS >= ${defaults['min_ios_version'] ?? '16.0'}, Android API >= ${defaults['min_android_api'] ?? 26}`,
      },
      'mob-offline': {
        stmt: `Khi mất kết nối mạng, ứng dụng phải lưu đệm dữ liệu thao tác cục bộ trong tối đa ${defaults['offline_cache_days'] ?? 7} ngày và tự động đồng bộ khi có mạng lại.`,
        metric: `Offline cache >= ${defaults['offline_cache_days'] ?? 7} ngày`,
      },
      'mob-startup': {
        stmt: `Ứng dụng di động phải hoàn tất khởi động nguội (cold start) trong thời gian tối đa ${defaults['startup_time_cold_ms'] ?? 2000}ms.`,
        metric: `Cold start <= ${defaults['startup_time_cold_ms'] ?? 2000}ms`,
      },
      'iot-protocol': {
        stmt: 'Thiết bị IoT phải giao tiếp với hệ thống qua giao thức MQTT over TLS (cổng 8883) với cơ chế QoS 1.',
        metric: 'MQTT/TLS + QoS 1',
      },
      'iot-connectivity': {
        stmt: `Khi mất kết nối mạng, thiết bị IoT phải lưu đệm bản tin telemetry trong bộ nhớ tối thiểu ${defaults['reconnect_buffer_minutes'] ?? 30} phút và gửi bù theo thứ tự thời gian.`,
        metric: `Buffer >= ${defaults['reconnect_buffer_minutes'] ?? 30} phút`,
      },
      'iot-ota': {
        stmt: `Hệ thống phải hỗ trợ cập nhật firmware OTA có chữ ký số và tự động rollback nếu thiết bị không phản hồi sau ${defaults['ota_rollback_timeout_s'] ?? 300} giây.`,
        metric: `Rollback <= ${defaults['ota_rollback_timeout_s'] ?? 300}s`,
      },
      'iot-hardware': {
        stmt: 'Firmware trên vi điều khiển phải hoạt động ổn định trong giới hạn tài nguyên RAM/Flash đã công bố và tự khởi động lại qua Watchdog khi treo.',
        metric: 'RAM/Flash <= 80% + Watchdog',
      },
      'iot-identity': {
        stmt: 'Mỗi thiết bị IoT phải sở hữu chứng chỉ số X.509 riêng biệt để xác thực mTLS khi kết nối tới Broker.',
        metric: '100% thiết bị xác thực X.509/mTLS',
      },
      'iot-data-rate': {
        stmt: `Thiết bị IoT phải gửi dữ liệu cảm biến định kỳ mỗi ${defaults['telemetry_interval_s'] ?? 10} giây và hệ thống phải tiếp nhận không rơi gói ở mức p99.`,
        metric: `Chu kỳ ${defaults['telemetry_interval_s'] ?? 10}s, loss < 1%`,
      },
      'iot-safety': {
        stmt: 'Khi mất liên lạc với máy chủ trung tâm quá 60 giây, thiết bị điều khiển phải chuyển sang trạng thái an toàn mặc định (fail-safe) tại biên.',
        metric: 'Fail-safe <= 60s',
      },
      'iot-power': {
        stmt: 'Thiết bị IoT chạy pin phải sử dụng chế độ ngủ sâu (deep sleep) giữa các chu kỳ đo nhằm duy trì thời lượng pin tối thiểu 6 tháng.',
        metric: 'Pin >= 6 tháng',
      },
      'mob-network': {
        stmt: 'Khi mạng chập chờn hoặc chuyển đổi Wi-Fi/4G, ứng dụng di động phải tự động thử lại tối đa 3 lần bằng exponential backoff và không làm mất dữ liệu đang nhập.',
        metric: 'Retry 3x + backoff, 0 data loss',
      },
      'mob-push': {
        stmt: 'Khi phát sinh cảnh báo ưu tiên cao, hệ thống phải gửi thông báo đẩy (FCM/APNs) tới ứng dụng di động trong vòng tối đa 5 giây.',
        metric: 'Độ trễ push <= 5s',
      },
      'mob-permission': {
        stmt: 'Ứng dụng di động phải yêu cầu quyền hệ thống (camera, vị trí, thông báo) đúng thời điểm sử dụng kèm giải thích mục đích rõ ràng.',
        metric: '100% quyền hỏi theo ngữ cảnh',
      },
      'mob-secure-store': {
        stmt: 'Ứng dụng di động phải lưu trữ access token và khoá nhạy cảm trong vùng bảo mật phần cứng (iOS Keychain / Android Keystore).',
        metric: 'Keychain / Keystore bắt buộc',
      },
      'mob-battery': {
        stmt: 'Ứng dụng di động phải hạn chế tác vụ nền và đảm bảo mức tiêu thụ pin trung bình không vượt quá 5% mỗi giờ sử dụng thông thường.',
        metric: 'Pin nền/sử dụng <= 5%/giờ',
      },
      'shared-integration': {
        stmt: 'Mọi tích hợp với dịch vụ bên thứ ba phải áp dụng timeout tối đa 5 giây, circuit breaker và ghi log mã tương quan (correlation ID).',
        metric: 'Timeout <= 5s + circuit breaker',
      },
      'web-seo': {
        stmt: 'Các trang công khai phải hỗ trợ SSR/meta tags OpenGraph, sitemap.xml và cấu trúc thẻ heading ngữ nghĩa phục vụ lập chỉ mục tìm kiếm.',
        metric: 'Lighthouse SEO >= 90',
      },
    };

    const enMap: Record<string, { stmt: string; metric: string }> = {
      'web-browser': {
        stmt: 'The web application shall render responsively on the latest versions (>= 120) of Chrome, Firefox, Edge, and Safari on desktop and tablet.',
        metric: 'Chrome/Edge/Safari/Firefox >= 120',
      },
      'web-perf': {
        stmt: `The system shall respond to primary API requests and load pages within ${defaults['response_time_p95_ms'] ?? 200}ms at the 95th percentile.`,
        metric: `p95 <= ${defaults['response_time_p95_ms'] ?? 200}ms`,
      },
      'web-load': {
        stmt: `The system shall support at least ${defaults['max_concurrent_users'] ?? 1000} concurrent users with less than 10% latency degradation.`,
        metric: `>= ${defaults['max_concurrent_users'] ?? 1000} concurrent users`,
      },
      'web-auth': {
        stmt: `When a user logs in, the system shall authenticate via OAuth 2.0 / JWT and expire idle sessions after ${defaults['session_timeout_min'] ?? 30} minutes.`,
        metric: `Session timeout = ${defaults['session_timeout_min'] ?? 30} min`,
      },
      'web-authz': {
        stmt: 'The system shall enforce role-based access control (RBAC) and reject unauthorized actions with HTTP 403.',
        metric: '100% RBAC-protected endpoints',
      },
      'web-avail': {
        stmt: `The system shall maintain at least ${defaults['availability_pct'] ?? 99.9}% monthly availability outside scheduled maintenance windows.`,
        metric: `SLA >= ${defaults['availability_pct'] ?? 99.9}%`,
      },
      'web-seo': {
        stmt: 'Public web pages shall provide semantic headings, OpenGraph meta tags, and a valid sitemap.xml for search indexing.',
        metric: 'Lighthouse SEO >= 90',
      },
      'web-a11y': {
        stmt: 'The web interface shall comply with WCAG 2.1 Level AA and support full keyboard navigation.',
        metric: 'WCAG 2.1 AA',
      },
      'web-i18n': {
        stmt: 'The system shall support bilingual Vietnamese and English UI copy with UTC+7 timezone formatting across screens and exports.',
        metric: 'vi / en (UTC+7)',
      },
      'shared-backup': {
        stmt: `The system shall perform automated daily backups achieving RPO <= ${defaults['backup_rpo_hours'] ?? 24} hours and RTO <= ${defaults['backup_rto_hours'] ?? 4} hours.`,
        metric: `RPO <= ${defaults['backup_rpo_hours'] ?? 24}h, RTO <= ${defaults['backup_rto_hours'] ?? 4}h`,
      },
      'shared-audit': {
        stmt: `The system shall record immutable audit logs for sensitive data changes and retain them for at least ${defaults['audit_retention_days'] ?? 90} days.`,
        metric: `Retention >= ${defaults['audit_retention_days'] ?? 90} days`,
      },
      'shared-privacy': {
        stmt: 'The system shall encrypt data in transit using TLS 1.3 and sensitive data at rest using AES-256.',
        metric: 'TLS 1.3 + AES-256',
      },
      'shared-ratelimit': {
        stmt: `The system shall enforce a rate limit of ${defaults['rate_limit_rpm'] ?? 60} requests per minute per user or IP address.`,
        metric: `${defaults['rate_limit_rpm'] ?? 60} rpm`,
      },
      'shared-integration': {
        stmt: 'All third-party service integrations shall enforce a 5-second timeout, circuit breaker protection, and correlation ID logging.',
        metric: 'Timeout <= 5s + circuit breaker',
      },
      'mob-platform': {
        stmt: `The mobile application shall support iOS ${defaults['min_ios_version'] ?? '16.0'}+ and Android API ${defaults['min_android_api'] ?? 26}+.`,
        metric: `iOS >= ${defaults['min_ios_version'] ?? '16.0'}, Android API >= ${defaults['min_android_api'] ?? 26}`,
      },
      'mob-offline': {
        stmt: `When offline, the mobile app shall cache pending mutations locally for up to ${defaults['offline_cache_days'] ?? 7} days and sync automatically upon reconnection.`,
        metric: `Offline cache >= ${defaults['offline_cache_days'] ?? 7} days`,
      },
      'mob-network': {
        stmt: 'Under flaky networks or Wi-Fi/cellular handoffs, the mobile app shall retry up to 3 times with exponential backoff without losing user input.',
        metric: 'Retry 3x + backoff, 0 data loss',
      },
      'mob-push': {
        stmt: 'When a high-priority alert occurs, the system shall deliver a push notification (FCM/APNs) to the mobile device within 5 seconds.',
        metric: 'Push latency <= 5s',
      },
      'mob-permission': {
        stmt: 'The mobile app shall request OS permissions (camera, location, notifications) just in time with a clear rationale.',
        metric: '100% contextual permission prompts',
      },
      'mob-secure-store': {
        stmt: 'The mobile app shall store access tokens and sensitive secrets in hardware-backed storage (iOS Keychain / Android Keystore).',
        metric: 'Keychain / Keystore required',
      },
      'mob-battery': {
        stmt: 'The mobile app shall throttle background jobs so average battery consumption stays within 5% per hour of normal use.',
        metric: 'Battery <= 5%/hour',
      },
      'mob-startup': {
        stmt: `The mobile application shall complete cold startup within ${defaults['startup_time_cold_ms'] ?? 2000}ms.`,
        metric: `Cold start <= ${defaults['startup_time_cold_ms'] ?? 2000}ms`,
      },
      'iot-hardware': {
        stmt: 'Device firmware shall operate within allocated RAM/Flash budgets and auto-recover via a hardware watchdog on freeze.',
        metric: 'RAM/Flash <= 80% + Watchdog',
      },
      'iot-protocol': {
        stmt: 'IoT devices shall communicate with the broker using MQTT over TLS (port 8883) with QoS 1 delivery.',
        metric: 'MQTT/TLS + QoS 1',
      },
      'iot-connectivity': {
        stmt: `When disconnected, IoT devices shall buffer telemetry locally for at least ${defaults['reconnect_buffer_minutes'] ?? 30} minutes and flush in chronological order upon reconnect.`,
        metric: `Buffer >= ${defaults['reconnect_buffer_minutes'] ?? 30} min`,
      },
      'iot-ota': {
        stmt: `The system shall support signed OTA firmware updates with automatic rollback if a device stops heartbeating within ${defaults['ota_rollback_timeout_s'] ?? 300} seconds.`,
        metric: `Rollback <= ${defaults['ota_rollback_timeout_s'] ?? 300}s`,
      },
      'iot-identity': {
        stmt: 'Each IoT device shall authenticate with the broker using a unique X.509 client certificate over mutual TLS (mTLS).',
        metric: '100% devices use X.509/mTLS',
      },
      'iot-data-rate': {
        stmt: `IoT devices shall publish telemetry every ${defaults['telemetry_interval_s'] ?? 10} seconds with under 1% packet loss at p99 ingestion.`,
        metric: `${defaults['telemetry_interval_s'] ?? 10}s interval, loss < 1%`,
      },
      'iot-safety': {
        stmt: 'When disconnected from the central server for more than 60 seconds, edge actuators shall enter a predefined fail-safe state.',
        metric: 'Fail-safe <= 60s',
      },
      'iot-power': {
        stmt: 'Battery-powered IoT nodes shall enter deep sleep between measurement cycles to achieve at least 6 months of battery life.',
        metric: 'Battery >= 6 months',
      },
    };

    if (lang === 'en') {
      const hit = enMap[item.id];
      return {
        suggested_statement:
          hit?.stmt ??
          `The system shall enforce ${item.topic.en.toLowerCase()} standards aligned with the ${item.platform} ${item.quality} baseline.`,
        suggested_priority,
        default_metric: hit?.metric,
      };
    }

    const hitVi = viMap[item.id];
    return {
      suggested_statement:
        hitVi?.stmt ??
        `Hệ thống phải đáp ứng tiêu chí "${item.topic.vi}" cho nền tảng ${item.platform.toUpperCase()} (${item.quality}).`,
      suggested_priority,
      default_metric: hitVi?.metric,
    };
  }

  /**
   * In-process background worker fallback executing S1 -> S8 when Redis Worker is offline.
   * Writes results cleanly into in-memory stores (or PostgreSQL) without disturbing manually added requirements.
   */
  private async executeInProcessWorker(
    projectId: string,
    runId: string,
    mode: ProcessingMode,
    fromStage: number,
  ): Promise<void> {
    const emitProgress = async (
      status: string,
      progress: number,
      stageLabel: string,
      errorMessage: string | null = null,
    ) => {
      const now = new Date();
      if (this.dbService.isConnected && this.dbService.db) {
        await this.dbService.db
          .update(runs)
          .set({ status, progress, errorMessage, updatedAt: now })
          .where(eq(runs.id, runId));
      } else {
        const memRun = this.dbService.memRuns.get(runId);
        if (memRun) {
          memRun.status = status;
          memRun.progress = progress;
          memRun.errorMessage = errorMessage;
          memRun.updatedAt = now;
        }
      }
      (this.queue as any).updateInMemoryJob?.(
        runId,
        status === 'succeeded' ? 'completed' : status,
        progress,
      );
      this.sseService.emit(runId, progress === 100 || status === 'failed' ? 'status' : 'progress', {
        status,
        progress,
        stage: stageLabel,
        ...(errorMessage ? { message: errorMessage } : {}),
      });
    };

    try {
      const project = await this.findOne(projectId);
      const platforms: string[] = project.platforms || ['web'];
      const outputLanguage: Language = (project.outputLanguage as Language) || 'vi';

      const docs = this.dbService.isConnected && this.dbService.db
        ? await this.dbService.db.select().from(documents).where(eq(documents.projectId, projectId))
        : Array.from(this.dbService.memDocuments.values()).filter((d) => d.projectId === projectId);

      // Nothing to process yet -> stay clean without failing
      if (docs.length === 0) {
        return;
      }

      await emitProgress('running', 5, 'S1');

      const router = new DecisionRouter({
        mode,
        stageThresholds: { ...DEFAULT_STAGE_THRESHOLDS },
        onLog: async (entry) => {
          const logRow = {
            id: crypto.randomUUID(),
            runId,
            stage: Number(entry.stage) || 2,
            subjectType: 'segment',
            subjectId: entry.subjectId,
            tier: entry.tier,
            confidence: entry.confidence,
            version: entry.version,
            status: entry.status,
            decidedAt: new Date(),
          };
          if (!this.dbService.isConnected) {
            this.dbService.memDecisionLogs.push(logRow);
          }
        },
      });

      // S1: Parse & Segment
      const segInputs: Array<{ id: string; documentId: string; text: string; language: Language; ordinal: number; locator: Record<string, unknown> }> = [];
      if (fromStage <= 1) {
        // Clear only previously auto-generated requirements & document segments (preserve manual requirements!)
        if (!this.dbService.isConnected) {
          for (const [reqId, r] of this.dbService.memRequirements.entries()) {
            if (r.projectId === projectId && r.autoGenerated === true) {
              this.dbService.memRequirements.delete(reqId);
              this.dbService.memRequirementSources.delete(reqId);
              this.dbService.memRequirementVersions.delete(reqId);
            }
          }
          for (const [segId, s] of this.dbService.memSegments.entries()) {
            if (s.projectId === projectId && s.documentId !== null) {
              this.dbService.memSegments.delete(segId);
            }
          }
        }

        const ledger = new CoverageLedger();
        const s1 = new S1ParseAndSegment(ledger);

        for (const doc of docs) {
          if (this.isDestroyed) return;
          const bytes = this.storage?.readFile ? await this.storage.readFile(doc.s3Key) : Buffer.from('');
          const ext = String(doc.filename || '').toLowerCase();
          const contentType: ParseSegmentInputType =
            ext.endsWith('.pdf')
              ? 'application/pdf'
              : ext.endsWith('.docx')
                ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
                : ext.endsWith('.eml') || doc.kind === 'email'
                  ? 'message/rfc822'
                  : ext.endsWith('.md')
                    ? 'text/markdown'
                    : 'text/plain';
          const isBinary =
            contentType === 'application/pdf' ||
            contentType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
          const { segments: parsed } = await s1.process({
            documentId: doc.id,
            content: isBinary ? bytes : bytes.toString('utf-8'),
            contentType,
          });

          for (const s of parsed) {
            const segRow = {
              id: s.id,
              documentId: doc.id,
              projectId,
              ordinal: s.ordinal,
              text: s.text,
              locator: s.locator,
              language: s.language,
              coverageStatus: 'unmapped',
              resolvedBy: s.resolved_by ?? 'rule',
            };
            if (!this.dbService.isConnected) {
              this.dbService.memSegments.set(s.id, segRow);
            } else if (this.dbService.db) {
              await this.dbService.db.insert(segments).values(segRow);
            }
            segInputs.push({
              id: s.id,
              documentId: doc.id,
              text: s.text,
              language: s.language,
              ordinal: s.ordinal,
              locator: s.locator,
            });
          }
        }
        await emitProgress('running', 18, 'S1');
      }

      if (this.isDestroyed) return;

      // S2: Extract Candidates
      const allSegs = !this.dbService.isConnected
        ? Array.from(this.dbService.memSegments.values()).filter((s) => s.projectId === projectId && s.documentId !== null)
        : segInputs;

      const extractions = await runExtraction(
        allSegs.map((s) => ({ id: s.id, text: s.text, language: (s.language || 'vi') as Language })),
        { runId, router },
      );

      const createdReqs: any[] = [];
      for (const res of extractions) {
        const seg = allSegs.find((s) => s.id === res.segmentId);
        // If Tier-0 found nothing but segment looks like an implicit feature hint in local offline mode, preserve it cleanly
        const cands =
          res.candidates.length > 0
            ? res.candidates
            : res.verdict === 'unclear' && seg && seg.text.trim().length > 12
              ? [
                  {
                    id: crypto.randomUUID(),
                    segment_id: res.segmentId,
                    text: seg.text.trim(),
                    text_original: seg.text.trim(),
                    language: (seg.language || outputLanguage) as Language,
                    confidence: 0.72,
                    tier: 0 as const,
                    isFallbackCandidate: true,
                  },
                ]
              : [];

        if (cands.length > 0) {
          for (const cand of cands) {
            const reqId = crypto.randomUUID();
            const now = new Date();
            const reqRow = {
              id: reqId,
              projectId,
              code: `TMP-${cand.id.slice(0, 8).toUpperCase()}`,
              type: 'functional',
              platforms: platforms.length > 0 ? [platforms[0]] : ['web'],
              earsPattern: 'ubiquitous',
              statement: cand.text,
              statementOriginal: cand.text_original,
              language: cand.language,
              rationale: null,
              acceptanceCriteria: null,
              verificationMethod: 'test',
              priority: 'must',
              metric: null,
              isAsr: false,
              origin: (cand as any).isFallbackCandidate ? 'inferred' : 'explicit',
              status: cand.confidence < 0.8 ? 'needs_clarification' : 'candidate',
              qualityScore: 85,
              issues: [],
              resolvedBy: 'rule',
              confidence: cand.confidence,
              autoGenerated: true,
              createdAt: now,
              updatedAt: now,
            };
            if (!this.dbService.isConnected) {
              this.dbService.memRequirements.set(reqId, reqRow);
              this.dbService.memRequirementSources.set(reqId, [
                { id: crypto.randomUUID(), requirementId: reqId, segmentId: res.segmentId, quote: cand.text_original, createdAt: now },
              ]);
              this.dbService.memRequirementVersions.set(reqId, [
                { id: crypto.randomUUID(), requirementId: reqId, version: 1, snapshot: reqRow, changedBy: 'pipeline', createdAt: now },
              ]);
            }
            createdReqs.push(reqRow);
          }
          if (seg && !this.dbService.isConnected) {
            seg.coverageStatus = 'mapped';
          }
        } else if (res.verdict === 'not_requirement' && seg && !this.dbService.isConnected) {
          seg.coverageStatus = 'not_requirement';
        } else if (seg && !this.dbService.isConnected) {
          seg.coverageStatus = 'unresolved';
        }
      }
      await emitProgress('running', 34, 'S2');
      if (this.isDestroyed) return;

      // S3: Classify & Assign Codes + Glossary
      if (createdReqs.length > 0) {
        const existingCodes = Array.from(this.dbService.memRequirements.values())
          .filter((r) => r.projectId === projectId && !String(r.code).startsWith('TMP-'))
          .map((r) => r.code);
        const allocator = new RequirementCodeAllocator(existingCodes);

        const classified = await runClassification(
          createdReqs.map((r) => ({
            id: r.id,
            segment_id: '',
            text: r.statement,
            text_original: r.statementOriginal,
            language: r.language as Language,
            confidence: r.confidence,
            tier: 0,
          })),
          { runId, router },
        );

        for (const item of classified) {
          const req = this.dbService.memRequirements.get(item.candidate.id);
          if (!req) continue;
          const validPlatforms = item.classification.platforms.filter((p) => platforms.includes(p) || p === 'shared');
          const assignedPlatforms = (
            validPlatforms.length > 0 ? validPlatforms : [platforms[0] ?? 'web']
          ) as Array<'web' | 'mobile' | 'iot' | 'shared'>;
          req.type = item.classification.type;
          req.platforms = assignedPlatforms;
          req.isAsr = item.classification.is_asr;
          req.code = req.code.startsWith('TMP-')
            ? allocator.next(item.classification.type, assignedPlatforms, req.statementOriginal)
            : req.code;
          if (req.status !== 'needs_clarification') req.status = 'classified';
          req.updatedAt = new Date();
        }
      }

      if (!this.dbService.isConnected && allSegs.length > 0) {
        const s3 = new S3ClassifyAndTag();
        const extractedTerms = s3.extractGlossaryCandidates(
          allSegs.map((s) => ({ text: s.text, language: (s.language || 'vi') as Language })),
        );
        for (const t of extractedTerms) {
          const dup = Array.from(this.dbService.memGlossary.values()).some(
            (g) => g.projectId === projectId && g.termVi.toLowerCase() === t.termVi.toLowerCase(),
          );
          if (!dup) {
            const gid = crypto.randomUUID();
            this.dbService.memGlossary.set(gid, {
              id: gid,
              projectId,
              termVi: t.termVi,
              termEn: t.termEn,
              definition: t.definition,
              createdAt: new Date(),
            });
          }
        }
      }
      await emitProgress('running', 50, 'S3');
      if (this.isDestroyed) return;

      // S4 & S5: Issue Detection + Question Builder
      const checklist = loadCombinedChecklist(platforms) as ChecklistTopic[];
      const issueRes =
        createdReqs.length > 0
          ? runIssueDetection(
              createdReqs.map((r) => ({
                id: r.id,
                text: r.statement,
                language: r.language as Language,
                platforms: r.platforms as Platform[],
              })),
              { checklist, outputLanguage },
            )
          : { perRequirement: [], conflicts: [], gaps: [] };

      const builtIssues: IssueForQuestion[] = [];
      for (const pr of issueRes.perRequirement) {
        const req = this.dbService.memRequirements.get(pr.candidateId);
        if (req) {
          req.qualityScore = pr.qualityScore;
          req.issues = pr.issues.map((i) => i.rule_id);
        }
        for (const iss of pr.issues) {
          const issId = crypto.randomUUID();
          if (!this.dbService.isConnected) {
            this.dbService.memIssues.set(issId, {
              id: issId,
              projectId,
              requirementId: pr.candidateId,
              kind: iss.kind,
              ruleId: iss.rule_id,
              severity: iss.severity,
              status: 'open',
              reason: iss.message,
              createdAt: new Date(),
            });
          }
          builtIssues.push({
            issue_id: issId,
            rule_id: iss.rule_id,
            kind: iss.kind,
            severity: iss.severity,
            message: iss.message,
            requirement_text: req?.statement ?? '',
          });
        }
      }

      if (builtIssues.length > 0 && !this.dbService.isConnected) {
        const qs = runQuestionBuilding(builtIssues, {
          outputLanguage,
          platformDefaults: loadPlatformDefaults(platforms),
        });
        for (const q of qs) {
          this.dbService.memQuestions.set(q.id, {
            id: q.id,
            projectId,
            issueId: q.issue_id,
            topicGroup: q.topic_group,
            ruleId: q.rule_id,
            text: q.text,
            proposedValue: q.proposed_value ?? null,
            status: 'pending',
            createdAt: new Date(),
          });
        }
      }
      await emitProgress('running', 68, 'S5');
      if (this.isDestroyed) return;

      // S6: Normalize EARS & Acceptance Criteria
      if (createdReqs.length > 0) {
        const normalized = await runNormalization(
          createdReqs.map((r) => ({ id: r.id, text: r.statement, language: r.language as Language })),
          { runId, router },
        );
        for (const item of normalized) {
          const req = this.dbService.memRequirements.get(item.id);
          if (!req || !item.normalization) continue;
          req.statement = item.normalization.statement;
          req.earsPattern = item.normalization.ears_pattern;
          req.priority = item.normalization.priority;
          req.rationale = item.normalization.rationale ?? req.rationale;
          req.metric = item.normalization.metric ?? req.metric;
          req.acceptanceCriteria = item.normalization.acceptance_criteria;
          req.verificationMethod = item.normalization.verification_method;
          if (req.status !== 'needs_clarification') req.status = 'normalized';
          req.updatedAt = new Date();
        }
      }
      await emitProgress('running', 84, 'S6');
      if (this.isDestroyed) return;

      // S7 & S8: Merge & Preservation Audit
      if (createdReqs.length > 1) {
        const mergeRes = await runMergeAndReduce(
          createdReqs.map((r) => ({
            id: r.id,
            text: r.statement,
            language: r.language as Language,
            type: r.type,
            qualityScore: r.qualityScore,
          })),
          { runId, router },
        );
        for (const grp of mergeRes.autoMerges) {
          const primaryLinks = this.dbService.memRequirementSources.get(grp.primaryId) ?? [];
          for (const dupId of grp.duplicateIds) {
            const dupLinks = this.dbService.memRequirementSources.get(dupId) ?? [];
            this.dbService.memRequirementSources.set(grp.primaryId, [...primaryLinks, ...dupLinks]);
            const dupReq = this.dbService.memRequirements.get(dupId);
            if (dupReq) {
              dupReq.status = 'merged';
              dupReq.rationale = `Merged into ${grp.primaryId}: ${grp.reason}`;
            }
          }
        }
      }

      if (createdReqs.length > 0) {
        const activeReqs = createdReqs.filter((r) => r.status !== 'merged');
        const audit = await runCoverageAndPreservation(
          activeReqs.map((r) => ({
            id: r.id,
            originalText: r.statementOriginal,
            normalizedText: r.statement,
            language: r.language as Language,
          })),
          allSegs.map((s) => ({
            id: s.id,
            document_id: s.documentId,
            ordinal: s.ordinal,
            text: s.text,
            locator: s.locator ?? {},
            language: (s.language || 'vi') as Language,
            coverage_status: s.coverageStatus,
            resolved_by: s.resolvedBy ?? 'rule',
          })),
          { runId, router },
        );
        for (const fail of audit.failedPreservation) {
          const req = this.dbService.memRequirements.get(fail.requirement_id);
          if (req) {
            req.statement = req.statementOriginal;
            req.status = 'needs_clarification';
            req.issues = [...new Set([...(req.issues ?? []), 'PRESERVATION-001'])];
          }
        }
      }

      await emitProgress('succeeded', 100, 'S8');
      this.logger.log(`In-process worker completed run ${runId} for project=${projectId} (reqs=${createdReqs.length})`);
    } catch (err: any) {
      this.logger.error(`In-process worker failed run ${runId}: ${err?.message ?? err}`);
      await emitProgress('failed', 0, 'ERROR', err?.message ?? 'Worker failed');
    }
  }
}

type ParseSegmentInputType =
  | 'text/plain'
  | 'text/markdown'
  | 'message/rfc822'
  | 'application/pdf'
  | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
