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
    const rawTitle = titleLine ? titleLine.trim().replace(/^title\s+/, '').trim() : '';

    // Check for Sequence diagram
    if (lines.some((l) => l.trim().startsWith('participant '))) {
      return this.renderSequenceSvg(lines, rawTitle || 'Sequence Diagram', notice);
    }

    // Check for ER diagram
    if (lines.some((l) => /^entity\s+"/.test(l.trim()))) {
      return this.renderErSvg(lines, rawTitle || 'Entity Relationship Diagram (ER)', notice);
    }

    const title = rawTitle || 'Architecture Diagram';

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
<svg xmlns="http://www.w3.org/2000/svg" data-renderer="offline-fallback" viewBox="0 0 820 260" width="100%" height="100%" style="background-color: #f8fafc;">
  <text x="28" y="40" fill="#0f172a" font-family="'IBM Plex Sans', 'Segoe UI', system-ui, sans-serif" font-size="18" font-weight="bold">${this.escapeXml(title)}</text>
  ${notice ? `<text x="28" y="64" fill="#d97706" font-family="'IBM Plex Sans', 'Segoe UI', system-ui, sans-serif" font-size="12">${this.escapeXml(notice)}</text>` : ''}
  <rect x="28" y="82" width="764" height="148" rx="10" fill="#ffffff" stroke="#cbd5e1" stroke-width="1.5"/>
  <text x="48" y="116" fill="#475569" font-family="'JetBrains Mono', monospace" font-size="12">${this.escapeXml(puml.slice(0, 180))}</text>
</svg>`.trim();
    }

    const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(elements.length))));
    const cardW = 268;
    const cardH = 104;
    const gapX = 110;
    const gapY = 92;
    const padX = 56;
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
    const width = Math.max(920, padX * 2 + cols * cardW + (cols - 1) * gapX);
    const height = Math.max(400, topY + totalRows * cardH + Math.max(0, totalRows - 1) * gapY + 64);

    // Optional boundary box around boundary elements
    const boundaryCoords = elements.filter((e) => e.inBoundary).map((e) => coords.get(e.id)!);
    let boundarySvg = '';
    if (boundaryCoords.length > 0) {
      const minX = Math.min(...boundaryCoords.map((c) => c.x)) - 22;
      const minY = Math.min(...boundaryCoords.map((c) => c.y)) - 32;
      const maxX = Math.max(...boundaryCoords.map((c) => c.x)) + cardW + 22;
      const maxY = Math.max(...boundaryCoords.map((c) => c.y)) + cardH + 20;
      const bTitle = boundaries[0]?.title ?? 'System Boundary';
      boundarySvg = `
  <rect x="${minX}" y="${minY}" width="${maxX - minX}" height="${maxY - minY}" rx="12" fill="#ffffff" fill-opacity="0.65" stroke="#94a3b8" stroke-width="1.5" stroke-dasharray="6 4"/>
  <text x="${minX + 14}" y="${minY + 18}" fill="#475569" font-size="11.5" font-weight="600">${this.escapeXml(bTitle)}</text>`;
    }

    // Deduplicate identical (from, to, normalizedLabel) edges and draw lines behind nodes, labels on top
    const nodeBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = elements.map((el) => {
      const pos = coords.get(el.id)!;
      return { x1: pos.x - 4, y1: pos.y - 4, x2: pos.x + cardW + 4, y2: pos.y + cardH + 4 };
    });
    const seenEdgeKeys = new Set<string>();
    const placedLabels: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    let edgeLinesSvg = '';
    let edgeLabelsSvg = '';
    for (const rel of relationships) {
      const src = coords.get(rel.from);
      const dst = coords.get(rel.to);
      if (!src || !dst) continue;
      const rawLabel = rel.tech ? `${rel.label} [${rel.tech}]` : rel.label;
      const dedupeKey = `${rel.from}→${rel.to}::${rawLabel.trim().toLowerCase()}`;
      if (seenEdgeKeys.has(dedupeKey)) continue;
      seenEdgeKeys.add(dedupeKey);

      const x1 = src.x + cardW / 2;
      const y1 = src.y + cardH / 2;
      const x2 = dst.x + cardW / 2;
      const y2 = dst.y + cardH / 2;
      edgeLinesSvg += `
  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#94a3b8" stroke-width="1.6" marker-end="url(#c4-arrow)"/>`;

      if (rawLabel.trim()) {
        const displayLabel = this.wrapText(rawLabel.trim(), 30, 1)[0] ?? rawLabel.trim();
        const pillW = Math.min(210, Math.max(88, Math.round(displayLabel.length * 6.0 + 18)));
        const pillH = 21;
        const mx = (x1 + x2) / 2;
        const baseMy = (y1 + y2) / 2 - pillH / 2;
        const pos = this.resolveLabelPosition(mx, baseMy, pillW, pillH, placedLabels, nodeBoxes);
        edgeLabelsSvg += `
  <g class="c4-edge-label">
    <rect x="${pos.cx - pillW / 2}" y="${pos.y}" width="${pillW}" height="${pillH}" rx="4" fill="#ffffff" stroke="#cbd5e1" stroke-width="1"/>
    <text x="${pos.cx}" y="${pos.y + 14.5}" text-anchor="middle" fill="#334155" font-size="11">${this.escapeXml(displayLabel)}</text>
  </g>`;
      }
    }

    let nodesSvg = '';
    for (const el of elements) {
      const pos = coords.get(el.id)!;
      const palette = this.getPalette(el.type);
      const nameLines = this.wrapText(el.name, 26, 2);
      const subtitle = el.tech ? `${el.type} • ${el.tech}` : el.type;
      const subtitleLine = this.wrapText(subtitle, 33, 1)[0] ?? subtitle;
      const descLines = el.desc ? this.wrapText(el.desc, 34, 2) : [];

      const nameY = nameLines.length > 1 ? 21 : 26;
      const subY = nameLines.length > 1 ? 53 : 47;
      const descY = nameLines.length > 1 ? 71 : 66;

      const nameSvg = `<text x="${cardW / 2}" y="${nameY}" text-anchor="middle" fill="#0f172a" font-weight="700" font-size="14">${nameLines
        .map(
          (ln, i) =>
            `<tspan x="${cardW / 2}" dy="${i === 0 ? 0 : 16}">${this.escapeXml(ln)}${i < nameLines.length - 1 ? ' ' : ''}</tspan>`,
        )
        .join('')}</text>`;
      const descSvg =
        descLines.length > 0
          ? `<text x="${cardW / 2}" y="${descY}" text-anchor="middle" fill="#475569" font-size="11.5">${descLines
              .map(
                (ln, i) =>
                  `<tspan x="${cardW / 2}" dy="${i === 0 ? 0 : 14}">${this.escapeXml(ln)}${i < descLines.length - 1 ? ' ' : ''}</tspan>`,
              )
              .join('')}</text>`
          : '';

      nodesSvg += `
  <g class="c4-node" data-element-id="${this.escapeXml(el.id)}" transform="translate(${pos.x}, ${pos.y})">
    <rect width="${cardW}" height="${cardH}" rx="10" fill="${palette.fill}" stroke="${palette.stroke}" stroke-width="2"/>
    ${nameSvg}
    <text x="${cardW / 2}" y="${subY}" text-anchor="middle" fill="${palette.badge}" font-weight="600" font-size="12">${this.escapeXml(subtitleLine)}</text>
    ${descSvg}
  </g>`;
    }

    return `
<svg xmlns="http://www.w3.org/2000/svg" data-renderer="offline-fallback" viewBox="0 0 ${width} ${height}" width="100%" height="100%" style="background-color: #f8fafc;">
  <defs>
    <marker id="c4-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b"/>
    </marker>
  </defs>
  <style>
    text { font-family: 'IBM Plex Sans', 'Segoe UI', system-ui, -apple-system, BlinkMacSystemFont, sans-serif; }
  </style>
  <text x="32" y="40" fill="#0f172a" font-size="18" font-weight="700">${this.escapeXml(title)}</text>
  ${notice ? `<text x="32" y="62" fill="#d97706" font-size="12">${this.escapeXml(notice)}</text>` : ''}
  ${boundarySvg}
  ${edgeLinesSvg}
  ${nodesSvg}
  ${edgeLabelsSvg}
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
      const pLines = this.wrapText(p.name, 19, 2);
      const pTextY = pLines.length > 1 ? startY + 20 : startY + 28;
      const pTextSvg = `<text x="${cx}" y="${pTextY}" text-anchor="middle" fill="#0f172a" font-size="12" font-weight="600">${pLines
        .map(
          (ln, i) =>
            `<tspan x="${cx}" dy="${i === 0 ? 0 : 14}">${this.escapeXml(ln)}${i < pLines.length - 1 ? ' ' : ''}</tspan>`,
        )
        .join('')}</text>`;
      pSvg += `
  <line x1="${cx}" y1="${startY + 48}" x2="${cx}" y2="${height - 28}" stroke="#cbd5e1" stroke-width="1.5" stroke-dasharray="5 5"/>
  <rect x="${cx - 76}" y="${startY}" width="152" height="48" rx="8" fill="#eff6ff" stroke="#3b82f6" stroke-width="1.8"/>
  ${pTextSvg}`;
    });

    let stepsSvg = '';
    steps.forEach((s, idx) => {
      const x1 = xById.get(s.from);
      const x2 = xById.get(s.to);
      if (x1 === undefined || x2 === undefined) return;
      const y = startY + 84 + idx * stepH;
      const dash = s.async ? 'stroke-dasharray="5 3"' : '';
      const mx = (x1 + x2) / 2;
      stepsSvg += `
  <line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#2563eb" stroke-width="1.8" ${dash} marker-end="url(#seq-arrow)"/>
  <rect x="${mx - 100}" y="${y - 22}" width="200" height="17" rx="4" fill="#ffffff" stroke="#e2e8f0" stroke-width="1"/>
  <text x="${mx}" y="${y - 10}" text-anchor="middle" fill="#1e293b" font-size="10.5">${idx + 1}. ${this.escapeXml(s.label.slice(0, 32))}</text>`;
    });

    return `
<svg xmlns="http://www.w3.org/2000/svg" data-renderer="offline-fallback" viewBox="0 0 ${width} ${height}" width="100%" height="100%" style="background-color: #f8fafc;">
  <defs>
    <marker id="seq-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#2563eb"/>
    </marker>
  </defs>
  <style>text { font-family: 'IBM Plex Sans', 'Segoe UI', system-ui, sans-serif; }</style>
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
    const gapX = 140;
    const gapY = 88;
    const padX = 56;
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

    const entityBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = entities.map((ent) => {
      const pos = coords.get(ent.name)!;
      return { x1: pos.x - 4, y1: pos.y - 4, x2: pos.x + boxW + 4, y2: pos.y + pos.h + 4 };
    });
    const placedLabels: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    let edgeLinesSvg = '';
    let edgeLabelsSvg = '';
    for (const rel of rels) {
      const a = coords.get(rel.from);
      const b = coords.get(rel.to);
      if (!a || !b) continue;
      const x1 = a.x + boxW / 2;
      const y1 = a.y + a.h / 2;
      const x2 = b.x + boxW / 2;
      const y2 = b.y + b.h / 2;
      const mx = (x1 + x2) / 2;
      const displayLabel = this.wrapText(rel.label, 20, 1)[0] ?? rel.label;
      const pillW = Math.min(126, Math.max(68, Math.round(displayLabel.length * 5.8 + 16)));
      const pillH = 18;
      const baseMy = (y1 + y2) / 2 - pillH / 2;
      const pos = this.resolveLabelPosition(mx, baseMy, pillW, pillH, placedLabels, entityBoxes);
      edgeLinesSvg += `
  <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#94a3b8" stroke-width="1.6" marker-end="url(#er-arrow)"/>`;
      edgeLabelsSvg += `
  <rect x="${pos.cx - pillW / 2}" y="${pos.y}" width="${pillW}" height="${pillH}" rx="4" fill="#ffffff" stroke="#cbd5e1" stroke-width="1"/>
  <text x="${pos.cx}" y="${pos.y + 12.5}" text-anchor="middle" fill="#475569" font-size="10">${this.escapeXml(displayLabel)}</text>`;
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
<svg xmlns="http://www.w3.org/2000/svg" data-renderer="offline-fallback" viewBox="0 0 ${width} ${height}" width="100%" height="100%" style="background-color: #f8fafc;">
  <defs>
    <marker id="er-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b"/>
    </marker>
  </defs>
  <style>text { font-family: 'IBM Plex Sans', 'Segoe UI', system-ui, sans-serif; }</style>
  <text x="32" y="40" fill="#0f172a" font-size="18" font-weight="700">${this.escapeXml(title)}</text>
  ${notice ? `<text x="32" y="62" fill="#d97706" font-size="12">${this.escapeXml(notice)}</text>` : ''}
  ${edgeLinesSvg}
  ${boxesSvg}
  ${edgeLabelsSvg}
</svg>`.trim();
  }

  private wrapText(text: string, maxChars: number, maxLines: number): string[] {
    const clean = text.trim().replace(/\s+/g, ' ');
    if (!clean) return [];
    const words = clean.split(' ');
    const lines: string[] = [];
    let current = '';

    for (const word of words) {
      if (!current) {
        current = word.length > maxChars ? word.slice(0, maxChars - 1) + '…' : word;
      } else if (current.length + 1 + word.length <= maxChars) {
        current = `${current} ${word}`;
      } else {
        if (lines.length === maxLines - 1) {
          lines.push(current.length > maxChars - 1 ? current.slice(0, maxChars - 1) + '…' : `${current}…`);
          return lines;
        }
        lines.push(current);
        current = word.length > maxChars ? word.slice(0, maxChars - 1) + '…' : word;
      }
    }

    if (current) {
      if (lines.length >= maxLines) {
        const last = lines[maxLines - 1]!;
        lines[maxLines - 1] = last.endsWith('…') ? last : `${last.slice(0, maxChars - 1)}…`;
      } else {
        lines.push(current);
      }
    }
    return lines.slice(0, maxLines);
  }

  private resolveLabelPosition(
    baseCx: number,
    baseY: number,
    width: number,
    height: number,
    placed: Array<{ x1: number; y1: number; x2: number; y2: number }>,
    obstacles: Array<{ x1: number; y1: number; x2: number; y2: number }> = [],
  ): { cx: number; y: number } {
    const yOffsets = [0, -24, 24, -48, 48, -72, 72, -96, 96, -120, 120, -144, 144];
    const xStep = Math.round(width / 2 + 24);
    const xOffsets = [0, xStep, -xStep, xStep * 2, -xStep * 2];

    const hitsAny = (x1: number, y1: number, x2: number, y2: number) =>
      placed.some((b) => x1 < b.x2 && x2 > b.x1 && y1 < b.y2 && y2 > b.y1) ||
      obstacles.some((b) => x1 < b.x2 && x2 > b.x1 && y1 < b.y2 && y2 > b.y1);

    for (const dx of xOffsets) {
      const cx = baseCx + dx;
      const x1 = cx - width / 2 - 4;
      const x2 = cx + width / 2 + 4;
      if (x1 < 8) continue;
      for (const dy of yOffsets) {
        const y = baseY + dy;
        const y1 = y - 2;
        const y2 = y + height + 2;
        if (y1 < 64) continue;
        if (!hitsAny(x1, y1, x2, y2)) {
          placed.push({ x1, y1, x2, y2 });
          return { cx, y };
        }
      }
    }

    // Final non-overlapping fallback avoiding previously placed labels
    let fallbackY = Math.max(70, baseY + 168);
    const x1 = baseCx - width / 2 - 4;
    const x2 = baseCx + width / 2 + 4;
    while (placed.some((b) => x1 < b.x2 && x2 > b.x1 && fallbackY < b.y2 && fallbackY + height > b.y1)) {
      fallbackY += 24;
    }
    placed.push({ x1, y1: fallbackY, x2, y2: fallbackY + height });
    return { cx: baseCx, y: fallbackY };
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
