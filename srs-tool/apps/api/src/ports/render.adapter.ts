import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RenderPort, RenderResult } from './index';

interface ParsedElement {
  id: string;
  name: string;
  type: string;
  tech?: string;
  desc?: string;
  inBoundary: boolean;
}

interface ParsedRel {
  from: string;
  to: string;
  label: string;
  tech?: string;
}

@Injectable()
export class PlantUMLRenderAdapter implements RenderPort {
  private readonly logger = new Logger(PlantUMLRenderAdapter.name);
  private readonly plantumlUrl: string;

  constructor(private readonly config?: ConfigService) {
    this.plantumlUrl = this.config?.get<string>('PLANTUML_URL') ?? process.env['PLANTUML_URL'] ?? 'http://localhost:8080';
  }

  async render(puml: string, format: 'svg' | 'png'): Promise<RenderResult> {
    try {
      // Attempt HTTP request to air-gapped PlantUML server
      const url = `${this.plantumlUrl}/${format}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: puml,
        signal: AbortSignal.timeout(4000),
      });

      if (response.ok) {
        if (format === 'svg') {
          const svg = await response.text();
          return { svg };
        } else {
          const arrayBuffer = await response.arrayBuffer();
          return { png: Buffer.from(arrayBuffer) };
        }
      }

      const errorText = await response.text();
      this.logger.warn(`PlantUML server error: ${response.status} ${errorText}`);
      return {
        error: errorText || `PlantUML error status: ${response.status}`,
        svg: this.generateFallbackSvg(puml, `Render Server Notice: ${response.statusText}`),
      };
    } catch (err: any) {
      // PlantUML server offline or timed out -> use deterministic C4 SVG renderer
      this.logger.debug(`PlantUML server unreachable (${err?.message}). Using deterministic C4 fallback SVG.`);
      return {
        svg: this.generateFallbackSvg(puml),
      };
    }
  }

  /**
   * High-clarity Light Mode deterministic SVG renderer when the Docker PlantUML server is offline.
   * Parses C4 macros (Person, System, Container, Component, Boundary, Deployment_Node, Rel),
   * Sequence diagrams (participant, ->, ->>), and ER diagrams (entity {...}, cardinality edges).
   */
  generateFallbackSvg(puml: string, notice?: string): string {
    const lines = puml.split(/\r?\n/);
    const titleLine = lines.find((l) => l.trim().startsWith('title '));
    const title = titleLine ? titleLine.trim().replace(/^title\s+/, '') : 'Architecture Diagram';

    // Check for Sequence diagram
    if (lines.some((l) => l.trim().startsWith('participant '))) {
      return this.renderSequenceSvg(lines, title, notice);
    }

    // Check for ER diagram
    if (lines.some((l) => /^entity\s+"/.test(l.trim()))) {
      return this.renderErSvg(lines, title || 'Entity Relationship Diagram (ER)', notice);
    }

    const elements: ParsedElement[] = [];
    const relationships: ParsedRel[] = [];
    let boundaryDepth = 0;
    const boundaries: Array<{ title: string }> = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || line.startsWith("'") || line.startsWith('!include')) continue;

      const boundaryMatch = line.match(
        /^(?:System_Boundary|Container_Boundary|Deployment_Node)\s*\(\s*[A-Za-z0-9_]+\s*,\s*"([^"]+)"(?:\s*,\s*"([^"]*)")?\s*\)\s*\{?/,
      );
      if (boundaryMatch) {
        boundaryDepth++;
        boundaries.push({ title: boundaryMatch[1] ?? 'Boundary' });
        continue;
      }
      if (line === '}' && boundaryDepth > 0) {
        boundaryDepth--;
        continue;
      }

      const argsMatch = line.match(/^([A-Za-z0-9_]+)\s*\((.+)\)$/);
      if (!argsMatch) continue;
      const macro = argsMatch[1]!;
      const rawArgs = argsMatch[2]!;
      const parts = this.splitMacroArgs(rawArgs);
      if (parts.length < 2) continue;

      if (macro.startsWith('Rel')) {
        relationships.push({
          from: parts[0]!,
          to: parts[1]!,
          label: parts[2] ?? '',
          tech: parts[3],
        });
      } else if (
        ['Person', 'Person_Ext', 'System', 'System_Ext', 'Container', 'ContainerDb', 'ContainerQueue', 'Component', 'ComponentDb'].includes(macro)
      ) {
        const hasTech = macro.startsWith('Container') || macro.startsWith('Component');
        elements.push({
          id: parts[0]!,
          name: parts[1] ?? parts[0]!,
          type: macro,
          tech: hasTech ? parts[2] : undefined,
          desc: hasTech ? parts[3] : parts[2],
          inBoundary: boundaryDepth > 0,
        });
      }
    }

    if (elements.length === 0) {
      return `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 820 260" width="100%" height="100%" style="background-color: #f8fafc;">
  <text x="28" y="40" fill="#0f172a" font-family="system-ui, sans-serif" font-size="18" font-weight="bold">${this.escapeXml(title)}</text>
  ${notice ? `<text x="28" y="64" fill="#d97706" font-family="system-ui, sans-serif" font-size="12">${this.escapeXml(notice)}</text>` : ''}
  <rect x="28" y="82" width="764" height="148" rx="10" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>
  <text x="48" y="116" fill="#475569" font-family="monospace" font-size="12">${this.escapeXml(puml.slice(0, 180))}</text>
</svg>`.trim();
    }

    const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(elements.length))));
    const cardW = 248;
    const cardH = 88;
    const gapX = 64;
    const gapY = 68;
    const padX = 52;
    const topY = notice ? 108 : 88;

    const coords = new Map<string, { x: number; y: number }>();
    elements.forEach((el, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      coords.set(el.id, {
        x: padX + col * (cardW + gapX),
        y: topY + row * (cardH + gapY),
      });
    });

    const totalRows = Math.ceil(elements.length / cols);
    const width = Math.max(860, padX * 2 + cols * cardW + (cols - 1) * gapX);
    const height = Math.max(380, topY + totalRows * cardH + Math.max(0, totalRows - 1) * gapY + 64);

    // Optional boundary box around boundary elements
    const boundaryCoords = elements.filter((e) => e.inBoundary).map((e) => coords.get(e.id)!);
    let boundarySvg = '';
    if (boundaryCoords.length > 0) {
      const minX = Math.min(...boundaryCoords.map((c) => c.x)) - 20;
      const minY = Math.min(...boundaryCoords.map((c) => c.y)) - 30;
      const maxX = Math.max(...boundaryCoords.map((c) => c.x)) + cardW + 20;
      const maxY = Math.max(...boundaryCoords.map((c) => c.y)) + cardH + 18;
      const bTitle = boundaries[0]?.title ?? 'System Boundary';
      boundarySvg = `
  <rect x="${minX}" y="${minY}" width="${maxX - minX}" height="${maxY - minY}" rx="12" fill="#ffffff" fill-opacity="0.65" stroke="#94a3b8" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="${minX + 14}" y="${minY + 18}" fill="#475569" font-size="11.5" font-weight="600">${this.escapeXml(bTitle)}</text>`;
    }

    let edgesSvg = '';
    for (const rel of relationships) {
      const src = coords.get(rel.from);
      const dst = coords.get(rel.to);
      if (!src || !dst) continue;
      const x1 = src.x + cardW / 2;
      const y1 = src.y + cardH / 2;
      const x2 = dst.x + cardW / 2;
      const y2 = dst.y + cardH / 2;
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      const edgeLabel = rel.tech ? `${rel.label} [${rel.tech}]` : rel.label;
      edgesSvg += `
  <g class="c4-edge">
    <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#94a3b8" stroke-width="1.6" marker-end="url(#c4-arrow)"/>
    ${
      edgeLabel
        ? `<rect x="${mx - 88}" y="${my - 17}" width="176" height="18" rx="4" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>
           <text x="${mx}" y="${my - 4.5}" text-anchor="middle" fill="#334155" font-size="10">${this.escapeXml(edgeLabel.slice(0, 32))}</text>`
        : ''
    }
  </g>`;
    }

    let nodesSvg = '';
    for (const el of elements) {
      const pos = coords.get(el.id)!;
      const palette = this.getPalette(el.type);
      const subtitle = el.tech ? `${el.type} • ${el.tech}` : el.type;
      const desc = (el.desc ?? '').slice(0, 42);
      nodesSvg += `
  <g class="c4-node" data-element-id="${this.escapeXml(el.id)}" transform="translate(${pos.x}, ${pos.y})">
    <rect width="${cardW}" height="${cardH}" rx="10" fill="${palette.fill}" stroke="${palette.stroke}" stroke-width="2"/>
    <text x="${cardW / 2}" y="27" text-anchor="middle" fill="#0f172a" font-weight="700" font-size="13.5">${this.escapeXml(el.name.slice(0, 30))}</text>
    <text x="${cardW / 2}" y="47" text-anchor="middle" fill="${palette.badge}" font-weight="600" font-size="11">${this.escapeXml(subtitle.slice(0, 38))}</text>
    ${desc ? `<text x="${cardW / 2}" y="67" text-anchor="middle" fill="#475569" font-size="10.5">${this.escapeXml(desc)}</text>` : ''}
  </g>`;
    }

    return `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" height="100%" style="background-color: #f8fafc;">
  <defs>
    <marker id="c4-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b"/>
    </marker>
  </defs>
  <style>
    text { font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  </style>
  <text x="32" y="40" fill="#0f172a" font-size="18" font-weight="700">${this.escapeXml(title)}</text>
  ${notice ? `<text x="32" y="62" fill="#d97706" font-size="12">${this.escapeXml(notice)}</text>` : ''}
  ${boundarySvg}
  ${edgesSvg}
  ${nodesSvg}
</svg>`.trim();
  }

  private renderSequenceSvg(lines: string[], title: string, notice?: string): string {
    const participants: Array<{ id: string; name: string }> = [];
    const steps: Array<{ from: string; to: string; label: string; async: boolean }> = [];

    for (const raw of lines) {
      const line = raw.trim();
      const pMatch = line.match(/^participant\s+"([^"]+)"\s+as\s+([A-Za-z0-9_]+)$/);
      if (pMatch) {
        participants.push({ name: pMatch[1]!, id: pMatch[2]! });
        continue;
      }
      const sMatch = line.match(/^([A-Za-z0-9_]+)\s+(->>|->)\s+([A-Za-z0-9_]+)\s*:\s*(.+)$/);
      if (sMatch) {
        steps.push({
          from: sMatch[1]!,
          async: sMatch[2] === '->>',
          to: sMatch[3]!,
          label: sMatch[4]!.trim(),
        });
      }
    }

    const colW = 190;
    const padX = 48;
    const startY = notice ? 100 : 80;
    const stepH = 54;
    const width = Math.max(760, padX * 2 + Math.max(1, participants.length) * colW);
    const height = Math.max(360, startY + 70 + steps.length * stepH + 40);

    const xById = new Map<string, number>();
    let pSvg = '';
    participants.forEach((p, idx) => {
      const cx = padX + idx * colW + 80;
      xById.set(p.id, cx);
      pSvg += `
  <line x1="${cx}" y1="${startY + 42}" x2="${cx}" y2="${height - 28}" stroke="#cbd5e1" stroke-width="1.5" stroke-dasharray="5 5"/>
  <rect x="${cx - 74}" y="${startY}" width="148" height="42" rx="8" fill="#eff6ff" stroke="#3b82f6" stroke-width="1.8"/>
  <text x="${cx}" y="${startY + 25}" text-anchor="middle" fill="#0f172a" font-size="12.5" font-weight="600">${this.escapeXml(p.name.slice(0, 22))}</text>`;
    });

    let stepsSvg = '';
    steps.forEach((s, idx) => {
      const x1 = xById.get(s.from);
      const x2 = xById.get(s.to);
      if (x1 === undefined || x2 === undefined) return;
      const y = startY + 76 + idx * stepH;
      const dash = s.async ? 'stroke-dasharray="5 3"' : '';
      const mx = (x1 + x2) / 2;
      stepsSvg += `
  <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#2563eb" stroke-width="1.8" ${dash} marker-end="url(#seq-arrow)"/>
  <rect x="${mx - 100}" y="${y - 22}" width="200" height="17" rx="4" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>
  <text x="${mx}" y="${y - 10}" text-anchor="middle" fill="#1e293b" font-size="10.5">${idx + 1}. ${this.escapeXml(s.label.slice(0, 32))}</text>`;
    });

    return `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" height="100%" style="background-color: #f8fafc;">
  <defs>
    <marker id="seq-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#2563eb"/>
    </marker>
  </defs>
  <style>text { font-family: Inter, system-ui, sans-serif; }</style>
  <text x="32" y="40" fill="#0f172a" font-size="18" font-weight="700">${this.escapeXml(title)}</text>
  ${notice ? `<text x="32" y="62" fill="#d97706" font-size="12">${this.escapeXml(notice)}</text>` : ''}
  ${pSvg}
  ${stepsSvg}
</svg>`.trim();
  }

  private renderErSvg(lines: string[], title: string, notice?: string): string {
    interface ErEntity {
      name: string;
      fields: string[];
    }
    const entities: ErEntity[] = [];
    const rels: Array<{ from: string; to: string; label: string }> = [];
    let current: ErEntity | null = null;

    for (const raw of lines) {
      const line = raw.trim();
      const startMatch = line.match(/^entity\s+"([^"]+)"\s*\{$/);
      if (startMatch) {
        current = { name: startMatch[1]!, fields: [] };
        continue;
      }
      if (current) {
        if (line === '}') {
          entities.push(current);
          current = null;
        } else if (line) {
          current.fields.push(line);
        }
        continue;
      }
      const relMatch = line.match(/^"([^"]+)"\s+\S+\s+"([^"]+)"\s*:\s*(.+)$/);
      if (relMatch) {
        rels.push({ from: relMatch[1]!, to: relMatch[2]!, label: relMatch[3]!.trim() });
      }
    }

    const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(entities.length))));
    const boxW = 240;
    const gapX = 64;
    const gapY = 56;
    const padX = 48;
    const topY = notice ? 100 : 80;

    const coords = new Map<string, { x: number; y: number; h: number }>();
    const rowHeights: number[] = [];
    entities.forEach((ent, idx) => {
      const row = Math.floor(idx / cols);
      const h = 38 + Math.max(1, ent.fields.length) * 20 + 10;
      rowHeights[row] = Math.max(rowHeights[row] ?? 0, h);
    });

    entities.forEach((ent, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      let y = topY;
      for (let r = 0; r < row; r++) y += (rowHeights[r] ?? 120) + gapY;
      coords.set(ent.name, {
        x: padX + col * (boxW + gapX),
        y,
        h: 38 + Math.max(1, ent.fields.length) * 20 + 10,
      });
    });

    const width = Math.max(820, padX * 2 + cols * boxW + (cols - 1) * gapX);
    const totalH = rowHeights.reduce((a, b) => a + b, 0) + Math.max(0, rowHeights.length - 1) * gapY;
    const height = Math.max(360, topY + totalH + 56);

    let edgesSvg = '';
    for (const rel of rels) {
      const a = coords.get(rel.from);
      const b = coords.get(rel.to);
      if (!a || !b) continue;
      const x1 = a.x + boxW / 2;
      const y1 = a.y + a.h / 2;
      const x2 = b.x + boxW / 2;
      const y2 = b.y + b.h / 2;
      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2;
      edgesSvg += `
  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#94a3b8" stroke-width="1.6" marker-end="url(#er-arrow)"/>
  <rect x="${mx - 42}" y="${my - 10}" width="84" height="16" rx="4" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>
  <text x="${mx}" y="${my + 1.5}" text-anchor="middle" fill="#475569" font-size="10">${this.escapeXml(rel.label.slice(0, 16))}</text>`;
    }

    let boxesSvg = '';
    for (const ent of entities) {
      const pos = coords.get(ent.name)!;
      let fieldsSvg = '';
      ent.fields.forEach((f, i) => {
        const clean = f.replace(/^\*\s*/, 'PK ').replace(/<<FK>>/g, '[FK]');
        fieldsSvg += `<text x="14" y="${54 + i * 20}" fill="${clean.startsWith('PK ') ? '#1d4ed8' : '#334155'}" font-family="monospace" font-size="11">${this.escapeXml(clean.slice(0, 32))}</text>`;
      });
      boxesSvg += `
  <g transform="translate(${pos.x}, ${pos.y})">
    <rect width="${boxW}" height="${pos.h}" rx="8" fill="#ffffff" stroke="#0d9488" stroke-width="1.8"/>
    <path d="M 0 8 Q 0 0 8 0 L ${boxW - 8} 0 Q ${boxW} 0 ${boxW} 8 L ${boxW} 32 L 0 32 Z" fill="#ccfbf1"/>
    <text x="${boxW / 2}" y="21" text-anchor="middle" fill="#0f766e" font-size="13" font-weight="700">${this.escapeXml(ent.name)}</text>
    ${fieldsSvg}
  </g>`;
    }

    return `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" height="100%" style="background-color: #f8fafc;">
  <defs>
    <marker id="er-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b"/>
    </marker>
  </defs>
  <style>text { font-family: Inter, system-ui, sans-serif; }</style>
  <text x="32" y="40" fill="#0f172a" font-size="18" font-weight="700">${this.escapeXml(title)}</text>
  ${notice ? `<text x="32" y="62" fill="#d97706" font-size="12">${this.escapeXml(notice)}</text>` : ''}
  ${edgesSvg}
  ${boxesSvg}
</svg>`.trim();
  }

  private splitMacroArgs(raw: string): string[] {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i]!;
      if (ch === '"') {
        inQuotes = !inQuotes;
        continue;
      }
      if (ch === ',' && !inQuotes) {
        result.push(current.trim());
        current = '';
        continue;
      }
      current += ch;
    }
    if (current.trim().length > 0 || raw.endsWith(',')) {
      result.push(current.trim());
    }
    return result;
  }

  private getPalette(type: string): { fill: string; stroke: string; badge: string } {
    if (type.startsWith('Person')) return { fill: '#eef2ff', stroke: '#6366f1', badge: '#4338ca' };
    if (type === 'System_Ext') return { fill: '#f1f5f9', stroke: '#94a3b8', badge: '#475569' };
    if (type === 'System') return { fill: '#dbeafe', stroke: '#2563eb', badge: '#1d4ed8' };
    if (type.endsWith('Db')) return { fill: '#f0fdfa', stroke: '#0d9488', badge: '#0f766e' };
    if (type.startsWith('Component')) return { fill: '#f5f3ff', stroke: '#7c3aed', badge: '#6d28d9' };
    return { fill: '#ffffff', stroke: '#3b82f6', badge: '#2563eb' };
  }

  private escapeXml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }
}
