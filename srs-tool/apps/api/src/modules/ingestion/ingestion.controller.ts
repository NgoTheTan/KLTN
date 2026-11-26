import {
  Controller,
  Post,
  Get,
  Delete,
  Param,
  Body,
  Req,
  UseGuards,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { IngestionService } from './ingestion.service';
import { ProjectsService } from '../projects/projects.service';
import { JwtAuthGuard } from '../../guards/jwt-auth.guard';
import { RateLimitGuard } from '../../guards/rate-limit.guard';

@Controller()
@UseGuards(JwtAuthGuard, RateLimitGuard)
export class IngestionController {
  constructor(
    private readonly service: IngestionService,
    @Optional() private readonly projectsService?: ProjectsService,
  ) {}

  /**
   * POST /projects/:projectId/documents — Ingest document (text, markdown, or base64 file)
   * and automatically queue background worker pipeline S1->S8.
   */
  @Post('projects/:projectId/documents')
  async uploadDocument(
    @Param('projectId') projectId: string,
    @Body()
    body: {
      text?: string;
      contentBase64?: string;
      filename?: string;
      mimeType?: string;
      kind?: 'srs' | 'text' | 'email';
      autoRun?: boolean;
    },
    @Req() req?: any,
  ) {
    let savedDoc: any;
    if (body.contentBase64) {
      const buffer = Buffer.from(body.contentBase64, 'base64');
      savedDoc = await this.service.ingestFile(projectId, {
        buffer,
        filename: body.filename || `upload_${Date.now()}.txt`,
        mimeType: body.mimeType || 'application/octet-stream',
        kind: body.kind,
      });
    } else if (body.text !== undefined) {
      savedDoc = await this.service.ingestText(projectId, {
        text: body.text,
        kind: body.kind,
        filename: body.filename,
      });
    } else {
      throw new BadRequestException('Request body must contain either "text" or "contentBase64"');
    }

    let autoRunResult: any = null;
    if (this.projectsService && body.autoRun !== false) {
      try {
        const userId = req?.user?.id || '00000000-0000-0000-0000-000000000001';
        autoRunResult = await this.projectsService.startRun(
          projectId,
          { mode: 'standard', from_stage: 1 },
          userId,
        );
      } catch {
        autoRunResult = null;
      }
    }

    return {
      ...savedDoc,
      auto_run: autoRunResult,
    };
  }

  /**
   * GET /projects/:projectId/documents — List all ingested documents for project.
   */
  @Get('projects/:projectId/documents')
  listDocuments(@Param('projectId') projectId: string) {
    return this.service.listDocuments(projectId);
  }

  /**
   * GET /documents/:id — Get document details.
   */
  @Get('documents/:id')
  getDocument(@Param('id') id: string) {
    return this.service.getDocument(id);
  }

  /**
   * DELETE /documents/:id — Remove document and its stored original file.
   */
  @Delete('documents/:id')
  deleteDocument(@Param('id') id: string) {
    return this.service.deleteDocument(id);
  }
}
