import { Injectable, NotFoundException, BadRequestException, Inject, Logger } from '@nestjs/common';
import { DatabaseService } from '../../db/database.service';
import { agentSessions, agentPatches } from '../../db/schema';
import { eq, desc } from 'drizzle-orm';
import { ArchitectureService } from '../architecture/architecture.service';
import { CommandParser } from '../architecture/command-parser';
import { RenderPort } from '../../ports';
import { UsageService } from '../usage/usage.service';
import { generateDiagram } from '@srs-tool/plantuml-gen';
import {
  ModelPatch,
  PatchOperation,
  ArchitectureModel,
  ArchElement,
  ArchRelationship,
  ViewType,
} from '@srs-tool/schemas';
import * as crypto from 'crypto';

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);

  constructor(
    private readonly dbService: DatabaseService,
    private readonly archService: ArchitectureService,
    private readonly usageService: UsageService,
    @Inject('RENDER_PORT') private readonly renderPort: RenderPort,
  ) {}

  /**
   * Create an agent session scoped to a valid `projectId`.
   */
  async createSession(projectId: string, userId: string = '00000000-0000-0000-0000-000000000001') {
    if (!projectId || projectId.trim().length === 0) {
      throw new BadRequestException('projectId is required to create an agent session');
    }

    const sessionId = crypto.randomUUID();
    const session = {
      id: sessionId,
      projectId,
      userId,
      createdAt: new Date(),
    };

    if (this.dbService.isConnected && this.dbService.db) {
      await this.dbService.db.insert(agentSessions).values(session);
    } else {
      this.dbService.memAgentSessions.set(sessionId, session);
    }

    return session;
  }

  /**
   * GET /agent/sessions/:id — Get session details and proposed patches.
   */
  async getSession(sessionId: string) {
    const session = await this.findSession(sessionId);
    if (!session) {
      throw new NotFoundException(`Agent session '${sessionId}' not found`);
    }

    let patches: any[] = [];
    if (this.dbService.isConnected && this.dbService.db) {
      patches = await this.dbService.db
        .select()
        .from(agentPatches)
        .where(eq(agentPatches.sessionId, sessionId))
        .orderBy(desc(agentPatches.createdAt));
    } else {
      patches = Array.from(this.dbService.memAgentPatches.values()).filter((p) => p.sessionId === sessionId);
    }

    return {
      ...session,
      patches,
    };
  }

  /**
   * POST /agent/sessions/:id/messages — Process user instruction.
   * - Fixed commands & Tier-0 architectural tactics run deterministically at **0 LLM token cost** (`NFR-LLM-002`).
   * - Crucial invariant (`FR-AGT-003`): Agent NEVER directly modifies the live `ArchitectureModel`; it only proposes `ModelPatch` drafts.
   */
  async sendMessage(sessionId: string, message: string, _userId: string = '00000000-0000-0000-0000-000000000001') {
    if (!message || message.trim().length === 0) {
      throw new BadRequestException('Message cannot be empty');
    }

    const session = await this.findSession(sessionId);
    if (!session) {
      throw new NotFoundException(
        `Agent session '${sessionId}' not found. Create a session first via POST /api/v1/agent/sessions.`,
      );
    }

    const currentModel = await this.archService.findByProject(session.projectId);

    // 1. Try Command Parser first (fixed syntax -> 0 tokens)
    const fixedParse = CommandParser.parse(message);
    if (fixedParse.matched) {
      return this.createDraftPatch(
        sessionId,
        currentModel,
        fixedParse.operations,
        `Fixed command: ${fixedParse.explanation}`,
        0,
      );
    }

    // 2. Deterministic Tier-0 bilingual architectural intent matching (0 LLM tokens consumed!)
    const operations: PatchOperation[] = [];
    const notes: string[] = [];
    const lower = message.toLowerCase();
    const apiEl = currentModel.elements.find((e) => e.id === 'api_server' || e.id === 'api');
    let suggestedView: ViewType | undefined;
    const apiId = apiEl?.id ?? 'api_server';

    // 2a. Detect diagram view request
    if (/(sequence|tuần tự|trình tự)/i.test(lower)) suggestedView = 'sequence';
    else if (/(\ber\b|erd|thực thể|database schema|bảng dữ liệu)/i.test(lower)) suggestedView = 'er';
    else if (/(deployment|triển khai|hạ tầng|kubernetes|docker)/i.test(lower)) suggestedView = 'deployment';
    else if (/(dataflow|data flow|luồng dữ liệu)/i.test(lower)) suggestedView = 'dataflow';
    else if (/(context|ngữ cảnh)/i.test(lower)) suggestedView = 'context';
    else if (/(component|thành phần bên trong)/i.test(lower)) suggestedView = 'component';
    else if (/(container|kiến trúc tổng thể|khối triển khai)/i.test(lower)) suggestedView = 'container';

    // 2b. Detect Tech Stack changes (Backend / Frontend / Mobile / Database / Cache / Queue)
    const techRules: Array<{
      pattern: RegExp;
      layer: string;
      choice: string;
      alternatives: string[];
      rationale: string;
      elementId?: string;
    }> = [
      {
        pattern: /\b(go|golang|fiber|gin)\b/i,
        layer: 'backend',
        choice: 'Go (Fiber)',
        alternatives: ['NestJS', 'Fastify', 'Spring Boot'],
        rationale: 'Hiệu năng cao, concurrency tốt với goroutine và tối ưu tài nguyên container.',
        elementId: apiEl?.id,
      },
      {
        pattern: /(spring\s*boot|java\b)/i,
        layer: 'backend',
        choice: 'Spring Boot (Java 21)',
        alternatives: ['NestJS', 'Go (Fiber)', 'ASP.NET Core'],
        rationale: 'Hệ sinh thái doanh nghiệp mạnh mẽ, bảo mật và ổn định cho hệ thống quy mô lớn.',
        elementId: apiEl?.id,
      },
      {
        pattern: /(fastapi|python|django)/i,
        layer: 'backend',
        choice: 'FastAPI (Python)',
        alternatives: ['NestJS', 'Go (Fiber)', 'Django'],
        rationale: 'Nhanh chóng tích hợp AI/ML, dữ liệu và tự động sinh tài liệu OpenAPI.',
        elementId: apiEl?.id,
      },
      {
        pattern: /\b(nestjs|typescript\s+backend)\b/i,
        layer: 'backend',
        choice: 'NestJS (TypeScript)',
        alternatives: ['Hono', 'Fastify', 'Go (Fiber)'],
        rationale: 'Kiến trúc modular chuẩn hoá, đồng bộ schema TypeScript xuyên suốt FE-BE.',
        elementId: apiEl?.id,
      },
      {
        pattern: /(next\.?js|ssr)/i,
        layer: 'frontend',
        choice: 'Next.js (React SSR)',
        alternatives: ['React + Vite', 'Vue / Nuxt', 'SvelteKit'],
        rationale: 'Hỗ trợ SSR/SEO, tối ưu tải trang đầu và App Router hiện đại.',
        elementId: 'web_app',
      },
      {
        pattern: /\b(vue|nuxt)\b/i,
        layer: 'frontend',
        choice: 'Vue 3 + Vite',
        alternatives: ['React', 'Next.js', 'Svelte'],
        rationale: 'Đường cong học tập nhẹ, reactive hiệu quả và cấu trúc template rõ ràng.',
        elementId: 'web_app',
      },
      {
        pattern: /\bflutter\b/i,
        layer: 'mobile',
        choice: 'Flutter (Dart)',
        alternatives: ['React Native', 'Swift/Kotlin Native'],
        rationale: 'Hiệu năng render UI 60-120fps đồng nhất trên iOS và Android từ một codebase.',
        elementId: 'mobile_app',
      },
      {
        pattern: /\b(mongodb|nosql)\b/i,
        layer: 'database',
        choice: 'MongoDB',
        alternatives: ['PostgreSQL + pgvector', 'MySQL'],
        rationale: 'Lưu trữ document JSON linh hoạt cho schema thay đổi nhanh và dữ liệu phi cấu trúc.',
        elementId: 'database',
      },
      {
        pattern: /\b(mysql|mariadb)\b/i,
        layer: 'database',
        choice: 'MySQL 8',
        alternatives: ['PostgreSQL + pgvector', 'MongoDB'],
        rationale: 'CSDL quan hệ phổ biến, dễ vận hành với hiệu năng đọc tốt.',
        elementId: 'database',
      },
      {
        pattern: /\b(postgres|postgresql|pgvector)\b/i,
        layer: 'database',
        choice: 'PostgreSQL + pgvector',
        alternatives: ['MySQL', 'MongoDB'],
        rationale: 'Chuẩn ACID tin cậy, hỗ trợ JSONB, RLS đa người dùng và tìm kiếm vector.',
        elementId: 'database',
      },
      {
        pattern: /\bkafka\b/i,
        layer: 'queue',
        choice: 'Apache Kafka',
        alternatives: ['RabbitMQ', 'BullMQ'],
        rationale: 'Thông lượng sự kiện cực lớn, lưu log sự kiện bền vững cho streaming.',
      },
      {
        pattern: /\brabbitmq\b/i,
        layer: 'queue',
        choice: 'RabbitMQ',
        alternatives: ['BullMQ', 'Apache Kafka'],
        rationale: 'Định tuyến message linh hoạt với AMQP, độ trễ thấp cho hàng đợi tác vụ.',
      },
    ];

    // Apply tech choice switches when user asks to change/use a technology
    const wantsTechChange = /(đổi|chuyển|dùng|sử dụng|thay|switch|use|change|stack|tech)/i.test(lower);
    if (wantsTechChange) {
      for (const rule of techRules) {
        if (rule.pattern.test(lower)) {
          operations.push({
            op: 'add_tech_choice',
            tech_choice: {
              layer: rule.layer,
              choice: rule.choice,
              alternatives: rule.alternatives,
              rationale: rule.rationale,
              requirement_ids: [],
            },
          });
          if (rule.elementId && currentModel.elements.some((e) => e.id === rule.elementId)) {
            operations.push({
              op: 'update_element',
              element_id: rule.elementId,
              changes: { technology: rule.choice },
            });
          }
          notes.push(`Cập nhật lớp ${rule.layer.toUpperCase()} sang **${rule.choice}**`);
        }
      }
    }
    let explanation = '';

    if (lower.includes('cache') || lower.includes('redis') || lower.includes('bộ nhớ đệm')) {
      const hasCache = currentModel.elements.some((e: ArchElement) =>
        /cache|redis/i.test(`${e.id} ${e.name} ${e.technology ?? ''}`),
      );
      if (!hasCache) {
        operations.push({
          op: 'add_element',
          element: {
            id: 'cache_service',
            kind: 'datastore',
            name: 'Cache Store (Redis)',
            technology: 'Redis 7',
            platform: 'shared',
            requirement_ids: [],
          },
        });
        operations.push({
          op: 'add_relationship',
          relationship: {
            id: `rel_api_cache_${Date.now()}`,
            source_id: apiId,
            target_id: 'cache_service',
            label: 'Đọc/ghi cache dữ liệu và rate-limit',
            protocol: 'TCP 6379',
            async: false,
            requirement_ids: [],
          },
        });
        explanation = 'Đề xuất thêm Cache Store (Redis) nối với API Server để giảm tải CSDL và tăng tốc phản hồi.';
      } else {
        explanation = 'Thành phần Cache (Redis) đã tồn tại trong mô hình kiến trúc hiện tại.';
      }
    } else if (
      lower.includes('broker') ||
      lower.includes('queue') ||
      lower.includes('hàng đợi') ||
      lower.includes('kafka') ||
      lower.includes('rabbitmq')
    ) {
      const brokerId = currentModel.elements.some((e) => e.id === 'message_broker')
        ? `message_broker_${Date.now().toString(36).slice(-3)}`
        : 'message_broker';
      operations.push({
        op: 'add_element',
        element: {
          id: brokerId,
          kind: 'container',
          name: 'Message Broker',
          technology: 'RabbitMQ / BullMQ',
          platform: 'shared',
          requirement_ids: [],
        },
      });
      operations.push({
        op: 'add_relationship',
        relationship: {
          id: `rel_api_broker_${Date.now()}`,
          source_id: apiId,
          target_id: brokerId,
          label: 'Đẩy sự kiện và tác vụ bất đồng bộ',
          protocol: 'AMQP / Redis',
          async: true,
          requirement_ids: [],
        },
      });
      explanation = 'Đề xuất thêm Message Broker để tách rời xử lý nền và sự kiện bất đồng bộ.';
    } else if (lower.includes('cdn') || lower.includes('static')) {
      if (!currentModel.elements.some((e) => e.id === 'cdn_edge')) {
        const clientEl = currentModel.elements.find((e) => e.id === 'web_app' || e.id === 'user')?.id ?? apiId;
        operations.push({
          op: 'add_element',
          element: {
            id: 'cdn_edge',
            kind: 'system',
            name: 'Edge CDN',
            technology: 'Cloudflare CDN',
            platform: 'web',
            requirement_ids: [],
          },
        });
        operations.push({
          op: 'add_relationship',
          relationship: {
            id: `rel_cdn_${Date.now()}`,
            source_id: clientEl,
            target_id: 'cdn_edge',
            label: 'Tải tài nguyên tĩnh qua mạng biên',
            protocol: 'HTTPS',
            async: false,
            requirement_ids: [],
          },
        });
        explanation = 'Đề xuất thêm Edge CDN phục vụ tài nguyên tĩnh với độ trễ thấp.';
      } else {
        explanation = 'Edge CDN đã tồn tại trong mô hình.';
      }
    } else if (lower.includes('gateway') || lower.includes('waf') || lower.includes('rate limit')) {
      if (!currentModel.elements.some((e) => e.id === 'api_gateway')) {
        operations.push({
          op: 'add_element',
          element: {
            id: 'api_gateway',
            kind: 'container',
            name: 'API Gateway / WAF',
            technology: 'Nginx / Cloudflare WAF',
            platform: 'shared',
            requirement_ids: [],
          },
        });
        operations.push({
          op: 'add_relationship',
          relationship: {
            id: `rel_gw_api_${Date.now()}`,
            source_id: 'api_gateway',
            target_id: apiId,
            label: 'Chuyển tiếp yêu cầu đã kiểm tra bảo mật & rate-limit',
            protocol: 'HTTPS',
            async: false,
            requirement_ids: [],
          },
        });
        explanation = 'Đề xuất thêm API Gateway / WAF làm lớp bảo vệ biên và giới hạn tốc độ truy cập.';
      } else {
        explanation = 'API Gateway / WAF đã tồn tại trong mô hình.';
      }
    } else if (lower.includes('ota') || lower.includes('firmware')) {
      const iotTarget =
        currentModel.elements.find((e) => e.id === 'iot_device' || e.id === 'iot_gateway' || e.id === 'mqtt_broker')?.id ??
        apiId;
      operations.push({
        op: 'add_element',
        element: {
          id: 'ota_service',
          kind: 'container',
          name: 'OTA Firmware Service',
          technology: 'Node.js Worker',
          platform: 'iot',
          requirement_ids: [],
        },
      });
      operations.push({
        op: 'add_relationship',
        relationship: {
          id: `rel_ota_${Date.now()}`,
          source_id: 'ota_service',
          target_id: iotTarget,
          label: 'Phân phối bản cập nhật firmware an toàn',
          protocol: 'MQTT / HTTPS',
          async: true,
          requirement_ids: [],
        },
      });
      explanation = 'Đề xuất thêm OTA Firmware Service quản lý phát hành và rollback firmware thiết bị IoT.';
    } else {
      explanation =
        `Đã phân tích yêu cầu ở chế độ quy tắc (0 token): "${message}". ` +
        `Bạn có thể dùng cú pháp lệnh trực tiếp ('add element container <tên>', 'rename element <id> to <tên>', 'connect <nguồn> to <đích>', 'change tech of <id> to <tech>') hoặc mô tả chiến thuật (cache, queue/broker, cdn, gateway/waf, ota).`;
    }

    const finalExplanation = notes.length > 0 ? notes.join('. ') + '. ' + explanation : explanation;
    const draft = await this.createDraftPatch(
      sessionId,
      currentModel,
      operations,
      finalExplanation,
      0,
      suggestedView ?? 'container',
    );
    return {
      ...draft,
      suggested_diagram_type: suggestedView,
    };
  }

  /**
   * POST /agent/patches/:id/accept — User accepts patch -> applied to actual ArchitectureModel.
   */
  async acceptPatch(patchId: string) {
    let patchRecord: any;
    if (this.dbService.isConnected && this.dbService.db) {
      const found = await this.dbService.db.select().from(agentPatches).where(eq(agentPatches.id, patchId)).limit(1);
      if (found.length > 0) patchRecord = found[0];
    } else {
      patchRecord = this.dbService.memAgentPatches.get(patchId);
    }

    if (!patchRecord) throw new NotFoundException(`Patch '${patchId}' not found`);
    if (patchRecord.status !== 'pending') {
      throw new BadRequestException(`Patch '${patchId}' is already ${patchRecord.status}`);
    }

    const patch: ModelPatch = patchRecord.patch;
    const updatedModel = await this.archService.applyPatch(patchRecord.modelId, patch);

    if (this.dbService.isConnected && this.dbService.db) {
      await this.dbService.db.update(agentPatches).set({ status: 'accepted' }).where(eq(agentPatches.id, patchId));
    } else {
      patchRecord.status = 'accepted';
    }

    this.logger.log(`User accepted patch ${patchId}. Updated model ${patchRecord.modelId} to version ${updatedModel.version}`);
    return {
      patch_id: patchId,
      status: 'accepted',
      model_id: patchRecord.modelId,
      new_version: updatedModel.version,
      model: updatedModel,
    };
  }

  /**
   * POST /agent/patches/:id/reject — User rejects patch.
   */
  async rejectPatch(patchId: string) {
    let patchRecord: any;
    if (this.dbService.isConnected && this.dbService.db) {
      const found = await this.dbService.db.select().from(agentPatches).where(eq(agentPatches.id, patchId)).limit(1);
      if (found.length > 0) patchRecord = found[0];
    } else {
      patchRecord = this.dbService.memAgentPatches.get(patchId);
    }

    if (!patchRecord) throw new NotFoundException(`Patch '${patchId}' not found`);

    if (this.dbService.isConnected && this.dbService.db) {
      await this.dbService.db.update(agentPatches).set({ status: 'rejected' }).where(eq(agentPatches.id, patchId));
    } else {
      patchRecord.status = 'rejected';
    }

    this.logger.log(`User rejected patch ${patchId}`);
    return {
      patch_id: patchId,
      status: 'rejected',
    };
  }

  private async createDraftPatch(
    sessionId: string,
    currentModel: ArchitectureModel,
    operations: PatchOperation[],
    explanation: string,
    tokenCost: number,
    previewView: ViewType = 'container',
  ) {
    const patchId = crypto.randomUUID();

    const patch: ModelPatch = {
      operations,
      expected_version: currentModel.version,
      reason: explanation,
    };

    // Apply patch to an isolated draft copy to render preview without touching the active model
    const draftModel: ArchitectureModel = {
      ...currentModel,
      elements: currentModel.elements.map((e) => ({ ...e })),
      relationships: currentModel.relationships.map((r) => ({ ...r })),
      tech_choices: currentModel.tech_choices.map((t) => ({ ...t })),
    };

    for (const op of operations) {
      if (op.op === 'add_element') {
        draftModel.elements.push(op.element);
      } else if (op.op === 'remove_element') {
        draftModel.elements = draftModel.elements.filter((e: ArchElement) => e.id !== op.element_id);
        draftModel.relationships = draftModel.relationships.filter(
          (r: ArchRelationship) => r.source_id !== op.element_id && r.target_id !== op.element_id,
        );
      } else if (op.op === 'update_element') {
        const el = draftModel.elements.find((e: ArchElement) => e.id === op.element_id);
        if (el) Object.assign(el, op.changes);
      } else if (op.op === 'add_relationship') {
        draftModel.relationships.push(op.relationship);
      } else if (op.op === 'remove_relationship') {
        draftModel.relationships = draftModel.relationships.filter((r) => r.id !== op.relationship_id);
      } else if (op.op === 'add_tech_choice') {
        const idx = draftModel.tech_choices.findIndex(
          (t) => t.layer.toLowerCase() === op.tech_choice.layer.toLowerCase(),
        );
        if (idx >= 0) draftModel.tech_choices[idx] = op.tech_choice;
        else draftModel.tech_choices.push(op.tech_choice);
      }
    }

    const previewPuml = generateDiagram(draftModel, previewView);
    const renderResult = await this.renderPort.render(previewPuml, 'svg');

    const patchRecord = {
      id: patchId,
      sessionId,
      modelId: currentModel.id,
      patch,
      status: 'pending',
      reason: explanation,
      createdAt: new Date(),
    };

    if (this.dbService.isConnected && this.dbService.db) {
      await this.dbService.db.insert(agentPatches).values(patchRecord);
    } else {
      this.dbService.memAgentPatches.set(patchId, patchRecord);
    }

    return {
      patch_id: patchId,
      status: 'pending_approval',
      explanation,
      token_cost: tokenCost,
      operations_count: operations.length,
      patch,
      preview_puml: previewPuml,
      preview_svg: renderResult.svg,
    };
  }

  private async findSession(sessionId: string) {
    if (this.dbService.isConnected && this.dbService.db) {
      const found = await this.dbService.db
        .select()
        .from(agentSessions)
        .where(eq(agentSessions.id, sessionId))
        .limit(1);
      return found[0];
    }
    return this.dbService.memAgentSessions.get(sessionId);
  }
}
