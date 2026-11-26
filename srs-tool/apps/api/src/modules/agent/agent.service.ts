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
   * Supports fixed commands, Tier-0 architectural tactics, diagram type generation/switching
   * (Context, Container, Component, Sequence, ER, Deployment, Dataflow), and Tech Stack adjustments.
   * Preserves `FR-AGT-003` by default (proposing pending patch) or applies directly when `options.auto_apply` is true.
   */
  async sendMessage(
    sessionId: string,
    message: string,
    _userId: string = '00000000-0000-0000-0000-000000000001',
    options?: { auto_apply?: boolean; active_view?: ViewType },
  ) {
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
    const previewView: ViewType = options?.active_view || 'container';

    // 1. Try Command Parser first (fixed syntax -> 0 tokens)
    const fixedParse = CommandParser.parse(message);
    if (fixedParse.matched) {
      return this.finalizeAgentReply(
        sessionId,
        currentModel,
        fixedParse.operations,
        `Đã thực thi lệnh: ${fixedParse.explanation}`,
        0,
        previewView,
        undefined,
        options?.auto_apply,
      );
    }

    // 2. Deterministic Tier-0 bilingual design + stack + diagram intent matching (0 LLM tokens)
    const operations: PatchOperation[] = [];
    const notes: string[] = [];
    const lower = message.toLowerCase();
    const apiEl = currentModel.elements.find((e) => e.id === 'api_server' || e.id === 'api');
    const apiId = apiEl?.id ?? 'api_server';
    let suggestedView: ViewType | undefined;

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

    // 2c. Detect architectural element additions / tactics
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
        notes.push('Thêm Cache Store (Redis) nối với API Server để giảm tải CSDL và tăng tốc phản hồi');
      } else if (notes.length === 0) {
        notes.push('Thành phần Cache (Redis) đã tồn tại trong mô hình kiến trúc hiện tại');
      }
    }

    if (
      lower.includes('broker') ||
      lower.includes('queue') ||
      lower.includes('hàng đợi') ||
      lower.includes('kafka') ||
      lower.includes('rabbitmq')
    ) {
      const hasBroker = currentModel.elements.some((e) =>
        /broker|queue|kafka|rabbit/i.test(`${e.id} ${e.name} ${e.technology ?? ''}`),
      );
      if (!hasBroker) {
        const techName = lower.includes('kafka')
          ? 'Apache Kafka'
          : lower.includes('rabbitmq')
            ? 'RabbitMQ'
            : 'RabbitMQ / BullMQ';
        operations.push({
          op: 'add_element',
          element: {
            id: 'message_broker',
            kind: 'container',
            name: 'Message Broker',
            technology: techName,
            platform: 'shared',
            requirement_ids: [],
          },
        });
        operations.push({
          op: 'add_relationship',
          relationship: {
            id: `rel_api_broker_${Date.now()}`,
            source_id: apiId,
            target_id: 'message_broker',
            label: 'Đẩy sự kiện và tác vụ bất đồng bộ',
            protocol: lower.includes('kafka') ? 'Kafka Protocol' : 'AMQP / Redis',
            async: true,
            requirement_ids: [],
          },
        });
        notes.push(`Thêm Message Broker (${techName}) cho xử lý bất đồng bộ`);
      }
    }

    if (lower.includes('cdn') || lower.includes('static')) {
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
        notes.push('Thêm Edge CDN phục vụ tài nguyên tĩnh với độ trễ thấp');
      } else {
        notes.push('Edge CDN đã tồn tại trong mô hình');
      }
    }

    if (lower.includes('gateway') || lower.includes('waf') || lower.includes('rate limit')) {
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
        notes.push('Thêm API Gateway / WAF bảo vệ biên và kiểm soát lưu lượng');
      }
    }

    if (lower.includes('ota') || lower.includes('firmware')) {
      if (!currentModel.elements.some((e) => e.id === 'ota_service')) {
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
        notes.push('Thêm OTA Firmware Service quản lý cập nhật và rollback firmware thiết bị IoT');
      }
    }

    if (lower.includes('payment') || lower.includes('thanh toán') || lower.includes('vnpay') || lower.includes('stripe')) {
      if (!currentModel.elements.some((e) => e.id === 'payment_gateway')) {
        operations.push({
          op: 'add_element',
          element: {
            id: 'payment_gateway',
            kind: 'system',
            name: 'Payment Gateway',
            technology: 'VNPay / Stripe API',
            platform: 'shared',
            requirement_ids: [],
          },
        });
        operations.push({
          op: 'add_relationship',
          relationship: {
            id: `rel_pay_${Date.now()}`,
            source_id: apiId,
            target_id: 'payment_gateway',
            label: 'Xử lý giao dịch & webhook thanh toán',
            protocol: 'HTTPS / Webhook',
            async: false,
            requirement_ids: [],
          },
        });
        notes.push('Thêm tích hợp Cổng thanh toán (Payment Gateway) kết nối qua API Server');
      }
    }

    if (lower.includes('notification') || lower.includes('thông báo') || lower.includes('email service')) {
      if (!currentModel.elements.some((e) => e.id === 'notification_service')) {
        operations.push({
          op: 'add_element',
          element: {
            id: 'notification_service',
            kind: 'container',
            name: 'Notification Service',
            technology: 'FCM / SMTP Worker',
            platform: 'shared',
            requirement_ids: [],
          },
        });
        operations.push({
          op: 'add_relationship',
          relationship: {
            id: `rel_notify_${Date.now()}`,
            source_id: apiId,
            target_id: 'notification_service',
            label: 'Gửi email, push notification và cảnh báo',
            protocol: 'Async / HTTPS',
            async: true,
            requirement_ids: [],
          },
        });
        notes.push('Thêm Notification Service (Email / Push Notification)');
      }
    }

    if (lower.includes('search') || lower.includes('tìm kiếm') || lower.includes('elastic')) {
      if (!currentModel.elements.some((e) => e.id === 'search_engine')) {
        operations.push({
          op: 'add_element',
          element: {
            id: 'search_engine',
            kind: 'datastore',
            name: 'Full-Text Search Engine',
            technology: 'Elasticsearch / Meilisearch',
            platform: 'shared',
            requirement_ids: [],
          },
        });
        operations.push({
          op: 'add_relationship',
          relationship: {
            id: `rel_search_${Date.now()}`,
            source_id: apiId,
            target_id: 'search_engine',
            label: 'Lập chỉ mục & truy vấn tìm kiếm nhanh',
            protocol: 'HTTP / JSON',
            async: false,
            requirement_ids: [],
          },
        });
        notes.push('Thêm Search Engine để tăng tốc truy vấn tìm kiếm toàn văn');
      }
    }

    if (notes.length > 0 && suggestedView) {
      notes.unshift(`Chuyển góc nhìn sang sơ đồ **${suggestedView.toUpperCase()}**`);
    } else if (suggestedView) {
      notes.push(
        `Đã chuyển góc nhìn sang sơ đồ **${suggestedView.toUpperCase()}** từ mô hình kiến trúc hiện tại (${currentModel.elements.length} thành phần).`,
      );
    }

    const explanation =
      notes.length > 0
        ? notes.join('. ') + '.'
        : `Đã ghi nhận yêu cầu "${message}". Mô hình hiện tại có ${currentModel.elements.length} thành phần và ${currentModel.tech_choices.length} lớp công nghệ. Bạn có thể yêu cầu: "Vẽ sơ đồ sequence", "Xem sơ đồ ER", "Thêm Redis cache", "Thêm cổng thanh toán", hoặc "Đổi backend sang Go / Spring Boot".`;

    return this.finalizeAgentReply(
      sessionId,
      currentModel,
      operations,
      explanation,
      0,
      suggestedView ?? previewView,
      suggestedView,
      options?.auto_apply,
    );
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

  private async finalizeAgentReply(
    sessionId: string,
    currentModel: ArchitectureModel,
    operations: PatchOperation[],
    explanation: string,
    tokenCost: number,
    previewView: ViewType,
    suggestedView?: ViewType,
    autoApply?: boolean,
  ) {
    const draft = await this.createDraftPatch(
      sessionId,
      currentModel,
      operations,
      explanation,
      tokenCost,
      previewView,
    );

    if (autoApply && operations.length > 0) {
      const applied = await this.acceptPatch(draft.patch_id);
      return {
        ...draft,
        status: 'applied',
        new_version: applied.new_version,
        applied_model: applied.model,
        suggested_diagram_type: suggestedView,
      };
    }

    return {
      ...draft,
      suggested_diagram_type: suggestedView,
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
