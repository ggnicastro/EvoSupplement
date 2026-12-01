(() => {
  'use strict';

  const VIEWER_VERSION = '3.7.0';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const XLINK_NS = 'http://www.w3.org/1999/xlink';
  const FIELD_ALIASES = Object.freeze({
    domain: 'dom', dom: 'dom',
    pfam: 'pfam',
    profiledb: 'profiledb',
    organism: 'organism', org: 'organism',
    taxon: 'taxonomy', taxonomy: 'taxonomy',
    lineage: 'lineage', classification: 'classification',
    pid: 'pid', protein: 'pid',
    nucleotide: 'nucleotide', nucc: 'nucleotide', accession: 'nucleotide',
    product: 'product',
    assembly: 'assembly',
    block: 'block_id', block_id: 'block_id'
  });
  const WIDER_MARKER_NAMES = new Set(['tm', 'sig', 'sp', 'lipo', 'lp']);
  const REQUIRED_TSV_FIELDS = ['block_id', 'pid', 'nucleotide', 'start', 'end', 'strand', 'query', 'dom', 'domp'];
  const CORE_SEARCH_FIELDS = new Set(REQUIRED_TSV_FIELDS);
  const STRUCTURAL_TSV_FIELDS = [...REQUIRED_TSV_FIELDS, 'coordinate_source', 'blockp', 'feature_order'];
  const DEFAULT_HOVER_FIELDS = ['pid', 'pfam', 'profiledb', 'organism', '@taxonomy', 'product', '@region', '@domain-span'];
  const HOVER_LABELS = Object.freeze({
    pid: 'Protein', pfam: 'PFAM', profiledb: 'ProfileDB', organism: 'Organism', product: 'Product',
    '@taxonomy': 'Taxonomy', '@region': 'Region / orientation', '@domain-span': 'Domain span'
  });
  const COMPACT_METADATA_FIELDS = ['organism', 'arch', 'plen', 'feature_order', 'coordinate_source'];

  const DEFAULTS = Object.freeze({
    rowHeight: 92,
    rowBuffer: 7,
    labelWidth: 310,
    trackHeight: 48,
    arrowHeight: 28,
    arrowHeadPx: 12,
    minGenePx: 3,
    minTrackWidth: 900,
    trackPadding: 28,
    unknownDomainColor: '#d7dce2',
    geneBackgroundColor: '#f4f6f8',
    minMarkerPixelWidth: 0.75,
    fixedSidePadding: 12,
    maxDataBytes: 64 * 1024 * 1024
  });

  let svgSerial = 0;

  function clean(value) {
    return value == null ? '' : String(value).trim();
  }

  function finiteNumber(value, fallback = NaN) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function formatInt(value) {
    return Number.isFinite(value) ? Math.round(value).toLocaleString('en-US') : '—';
  }

  function isTruthy(value) {
    return ['1', 'true', 'yes', 'y'].includes(clean(value).toLowerCase());
  }

  function normalizeStrand(value) {
    const normalized = clean(value);
    return normalized === '-1' || normalized === '-' ? '-' : '+';
  }

  function normalizeMaxIntergenicDistance(value, fallback = 20) {
    if (value === null || value === '') return null;
    const distance = Number(value);
    return Number.isSafeInteger(distance) && distance >= 0 ? distance : fallback;
  }

  function normalizeConfig(raw = {}) {
    const zoom = Math.min(2.8, Math.max(0.7, finiteNumber(raw.defaultZoom, 1)));
    const defaultMarkers = {
      TM: { width: 4, color: '#f4cf3a', position: 'ordered' },
      SIG: { width: 5, color: '#d62828', position: 'start' }
    };
    const rawMarkers = raw.markerDomains && typeof raw.markerDomains === 'object' && !Array.isArray(raw.markerDomains)
      ? raw.markerDomains
      : defaultMarkers;
    const markerDomains = Object.create(null);

    for (const [name, rawSpec] of Object.entries(rawMarkers)) {
      const markerName = clean(name);
      if (!markerName || !rawSpec || typeof rawSpec !== 'object' || Array.isArray(rawSpec)) continue;
      const width = finiteNumber(rawSpec.width);
      if (!Number.isFinite(width) || width <= 0) continue;
      markerDomains[markerName] = {
        width: Math.min(32, Math.max(1, width)),
        color: clean(rawSpec.color) || '#111827',
        position: rawSpec.position === 'start' ? 'start' : 'ordered'
      };
    }

    const fixedDomainWidths = Object.create(null);
    if (raw.fixedDomainWidths && typeof raw.fixedDomainWidths === 'object' && !Array.isArray(raw.fixedDomainWidths)) {
      for (const [name, value] of Object.entries(raw.fixedDomainWidths)) {
        const width = finiteNumber(value);
        if (clean(name) && Number.isFinite(width) && width > 0) {
          fixedDomainWidths[clean(name)] = Math.min(300, Math.max(16, width));
        }
      }
    }

    const requestedScaleMode = clean(raw.defaultScaleMode).toLocaleLowerCase();
    // Backward compatibility: the former "anchor" mode is now represented by
    // Fit window + Align query. New configurations default to fixed widths.
    const defaultScaleMode = requestedScaleMode === 'fit' ? 'fit' : 'fixed';
    const defaultAlignQuery = raw.defaultAlignQuery === true || requestedScaleMode === 'anchor';

    return {
      title: clean(raw.title) || 'Gene Neighborhood Viewer',
      paperTitle: clean(raw.paperTitle),
      figureTitle: clean(raw.figureTitle),
      dataUrl: clean(raw.dataUrl) || './data/te.tsv',
      colorUrl: clean(raw.colorUrl) || './data/color_dic.yaml',
      renameUrl: clean(raw.renameUrl) || './data/domain_rename.yaml',
      includePlaceholder: clean(raw.includePlaceholder || raw.searchPlaceholder)
        || 'Pfam:Radical or ProfileDB:RADICAL-SAM, Taxonomy:Archaea',
      excludePlaceholder: clean(raw.excludePlaceholder)
        || 'Dom:"TM" or product:"hypothetical protein"',
      defaultScaleMode,
      defaultAlignQuery,
      defaultFlipNegativeQueries: raw.defaultFlipNegativeQueries !== false,
      defaultShowLabels: raw.defaultShowLabels !== false,
      defaultSameDirectionOnly: raw.defaultSameDirectionOnly === true,
      defaultMaxIntergenicDistance: normalizeMaxIntergenicDistance(raw.defaultMaxIntergenicDistance),
      defaultZoom: zoom,
      fixedDomainWidth: Math.min(300, Math.max(16, finiteNumber(raw.fixedDomainWidth, 64))),
      fixedDomainWidths,
      fixedGeneGap: Math.min(80, Math.max(0, finiteNumber(raw.fixedGeneGap, 10))),
      fixedMarkerOnlyGeneWidth: Math.min(300, Math.max(18, finiteNumber(raw.fixedMarkerOnlyGeneWidth, 34))),
      unknownDomainColor: clean(raw.unknownDomainColor) || DEFAULTS.unknownDomainColor,
      geneBackgroundColor: clean(raw.geneBackgroundColor) || DEFAULTS.geneBackgroundColor,
      markerDomains,
      maxDataBytes: Math.max(1024, finiteNumber(raw.maxDataBytes, DEFAULTS.maxDataBytes)),
      // Editor-only flag: when true, the viewer does not auto-load dataUrl/
      // colorUrl/renameUrl on startup and instead waits for
      // NeighborhoodViewer.loadFromSources() to be called (e.g. from a file
      // picker). Published figure pages leave this false (the default).
      manualLoad: raw.manualLoad === true,
      inputFormat: normalizeInputFormat(raw.inputFormat)
    };
  }

  function stripYamlComment(line) {
    let quote = null;
    for (let i = 0; i < line.length; i += 1) {
      const char = line[i];
      if ((char === '"' || char === "'") && (i === 0 || line[i - 1] !== '\\')) {
        if (quote === char) quote = null;
        else if (!quote) quote = char;
      } else if (char === '#' && !quote) {
        return line.slice(0, i);
      }
    }
    return line;
  }

  function findYamlColon(line) {
    let quote = null;
    for (let i = 0; i < line.length; i += 1) {
      const char = line[i];
      if ((char === '"' || char === "'") && (i === 0 || line[i - 1] !== '\\')) {
        if (quote === char) quote = null;
        else if (!quote) quote = char;
      } else if (char === ':' && !quote) {
        return i;
      }
    }
    return -1;
  }

  function unquoteYaml(value) {
    const text = clean(value);
    if (text.length >= 2) {
      const first = text[0];
      const last = text[text.length - 1];
      if (first === last && (first === '"' || first === "'")) {
        const inner = text.slice(1, -1);
        return first === '"'
          ? inner.replace(/\\"/g, '"').replace(/\\n/g, '\n').replace(/\\\\/g, '\\')
          : inner.replace(/''/g, "'");
      }
    }
    return text;
  }

  function parseFlatYaml(text, sourceName) {
    const result = Object.create(null);
    const lines = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
    lines.forEach((rawLine, index) => {
      const line = stripYamlComment(rawLine).trim();
      if (!line || line === '---' || line === '...') return;
      const colon = findYamlColon(line);
      if (colon < 1) {
        throw new Error(`${sourceName}: line ${index + 1} is not a key: value mapping.`);
      }
      const key = unquoteYaml(line.slice(0, colon));
      const value = unquoteYaml(line.slice(colon + 1));
      if (key) result[key] = value;
    });
    return result;
  }

  function makeCaseInsensitiveLookup(object) {
    const exact = new Map();
    const lower = new Map();
    for (const [key, value] of Object.entries(object)) {
      exact.set(key, value);
      lower.set(key.toLocaleLowerCase(), value);
    }
    return { exact, lower };
  }

  function lookupMapped(lookup, key) {
    return lookup.exact.get(key) ?? lookup.lower.get(key.toLocaleLowerCase());
  }

  function parseTsvLine(line, selectedColumns = null) {
    const values = [];
    let current = '';
    let quoted = false;
    let keep = !selectedColumns || selectedColumns[0];
    for (let i = 0; i < line.length; i += 1) {
      const char = line[i];
      if (char === '"') {
        if (quoted && line[i + 1] === '"') {
          if (keep) current += '"';
          i += 1;
        } else {
          quoted = !quoted;
        }
      } else if (char === '\t' && !quoted) {
        values.push(current);
        current = '';
        keep = !selectedColumns || selectedColumns[values.length];
      } else if (keep) {
        current += char;
      }
    }
    values.push(current);
    return values;
  }

  function parseBlockCoordinates(blockId) {
    const match = clean(blockId).match(/^(.*):(\d+)-(\d+)$/);
    if (!match) return null;
    const start = Number(match[2]);
    const end = Number(match[3]);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
    return { nucleotide: match[1], start: Math.min(start, end), end: Math.max(start, end) };
  }

  function domainDisplayName(rawName, renameLookup) {
    const raw = clean(rawName);
    if (!raw || raw === '-') return '?';
    return clean(lookupMapped(renameLookup, raw)) || raw;
  }

  function domainColor(displayName, rawName, colorLookup, unknownColor) {
    return clean(lookupMapped(colorLookup, displayName))
      || clean(lookupMapped(colorLookup, rawName))
      || unknownColor;
  }

  function domainMarker(displayName, rawName, markerLookup) {
    const spec = lookupMapped(markerLookup, displayName) ?? lookupMapped(markerLookup, rawName);
    if (!spec) return null;
    return {
      width: spec.width,
      color: spec.color,
      position: spec.position
    };
  }

  function cssClassToken(value) {
    return clean(value)
      .toLocaleLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'marker';
  }

  function firstNonEmpty(...values) {
    for (const value of values) {
      const text = clean(value);
      if (text) return text;
    }
    return '';
  }

  function normalizeInputFormat(value) {
    const format = clean(value).toLocaleLowerCase();
    return ['standard', 'compact'].includes(format) ? format : 'auto';
  }

  function firstInputLine(text) {
    return String(text).replace(/^\uFEFF/, '').match(/(?:^|[\r\n])([^\S\r\n]*\S[^\r\n]*)/)?.[1];
  }

  function detectNeighborhoodInputFormat(text) {
    const firstLine = firstInputLine(text);
    if (!firstLine) throw new Error('The neighborhood input is empty.');
    const values = parseTsvLine(firstLine);
    const lowerHeaders = new Set(values.map(value => clean(value).toLocaleLowerCase()));
    if (REQUIRED_TSV_FIELDS.every(name => lowerHeaders.has(name))) return 'standard';
    if (
      values.length >= 4
      && /(?:->|<-|\|\|)/.test(values[1] || '')
      && /__/.test(values[3] || '')
    ) return 'compact';
    return 'unknown';
  }

  function inspectInput(text, options = {}) {
    const requested = normalizeInputFormat(options.format);
    const format = requested === 'auto' ? detectNeighborhoodInputFormat(text) : requested;
    if (format === 'unknown') {
      throw new Error('Could not recognize the neighborhood input. Choose Standard TSV or Compact architecture explicitly.');
    }
    const firstLine = firstInputLine(text);
    if (!firstLine) throw new Error('The neighborhood input is empty.');
    const labels = new Map();
    const headers = format === 'standard' ? parseTsvLine(firstLine) : ['pid', ...COMPACT_METADATA_FIELDS];
    for (const header of headers) {
      const label = clean(header);
      if (label) labels.set(label.toLocaleLowerCase(), label);
    }
    const searchFields = [...labels].filter(([id]) => !CORE_SEARCH_FIELDS.has(id))
      .map(([id, label]) => ({ id, label }));
    const hoverIds = new Set(labels.keys());
    if (labels.has('classification') || labels.has('lineage')) hoverIds.add('@taxonomy');
    hoverIds.add('@region');
    if (format === 'compact' || (labels.has('domain_start') && labels.has('domain_end'))) hoverIds.add('@domain-span');
    const defaultHoverFields = DEFAULT_HOVER_FIELDS.filter(id => hoverIds.has(id));
    const hoverFields = [...new Set([...defaultHoverFields, ...hoverIds])]
      .map(id => ({ id, label: Object.hasOwn(HOVER_LABELS, id) ? HOVER_LABELS[id] : labels.get(id) }));
    return { format, searchFields, hoverFields, defaultHoverFields };
  }

  function normalizeMetadata(options = {}) {
    const selected = fields => Array.isArray(fields)
      ? [...new Set(fields.map(value => clean(value).toLocaleLowerCase()).filter(Boolean))] : null;
    return { searchFields: selected(options?.searchFields), hoverFields: selected(options?.hoverFields) };
  }

  function metadataProjection(metadata, schema) {
    const searchFields = metadata.searchFields === null ? null : new Set([...REQUIRED_TSV_FIELDS, ...metadata.searchFields]);
    const activeHover = metadata.hoverFields ?? DEFAULT_HOVER_FIELDS;
    const columnHover = activeHover.filter(id => !Object.hasOwn(HOVER_LABELS, id));
    const retainedFields = searchFields === null ? null : new Set([...STRUCTURAL_TSV_FIELDS, ...searchFields]);
    if (retainedFields) for (const field of activeHover) {
      if (field === '@taxonomy') ['lineage', 'classification'].forEach(id => retainedFields.add(id));
      else if (field === '@domain-span') ['domain_start', 'domain_end'].forEach(id => retainedFields.add(id));
      else retainedFields.add(field);
    }
    return {
      searchFields, retainedFields, columnHover,
      hoverLabels: Object.fromEntries(schema.hoverFields.map(({ id, label }) => [id, label]))
    };
  }

  function setOrientation(orientations, index, value, warnings, context) {
    if (index < 0 || index >= orientations.length || !value) return;
    if (orientations[index] && orientations[index] !== value) {
      warnings.push(`${context}: conflicting orientation markers around gene ${index + 1}; using ${orientations[index]}.`);
      return;
    }
    orientations[index] = value;
  }

  function splitCompactArchitecture(text, context, warnings) {
    const tokens = String(text || '').split(/(\|\||->|<-)/);
    const genes = [];
    const separators = [];
    let pending = [];
    let leading = [];

    for (const token of tokens) {
      if (!token) continue;
      if (token === '||' || token === '->' || token === '<-') {
        pending.push(token);
        continue;
      }
      const geneText = clean(token);
      if (!geneText) continue;
      if (!genes.length) leading = pending.slice();
      else separators.push(pending.slice());
      pending = [];
      const domainTokens = geneText.split('+').map(clean).filter(Boolean);
      const query = domainTokens.some(name => name.includes('*'));
      const domains = domainTokens.map(name => clean(name.replace(/\*/g, '')) || '?');
      genes.push({
        text: geneText,
        query,
        domains: domains.length ? domains : ['?'],
        strand: '+'
      });
    }

    const trailing = pending.slice();
    if (!genes.length) throw new Error(`${context}: the architecture field contains no genes.`);
    while (separators.length < genes.length - 1) separators.push([]);

    const orientations = new Array(genes.length).fill(null);
    if (leading.includes('<-')) setOrientation(orientations, 0, '-', warnings, context);
    else if (leading.includes('->')) setOrientation(orientations, 0, '+', warnings, context);

    const relations = [];
    separators.forEach((ops, index) => {
      const flipIndex = ops.indexOf('||');
      // Adjacent arrows point independently: the first is for the left gene.
      if (flipIndex < 0 && ops.length === 2 && ops[0] !== ops[1]) {
        relations[index] = 'opposite';
        setOrientation(orientations, index, ops[0] === '->' ? '+' : '-', warnings, context);
        setOrientation(orientations, index + 1, ops[1] === '->' ? '+' : '-', warnings, context);
        return;
      }
      const opposite = flipIndex >= 0;
      relations[index] = opposite ? 'opposite' : 'same';
      if (!opposite) {
        if (ops.includes('->')) {
          setOrientation(orientations, index, '+', warnings, context);
          setOrientation(orientations, index + 1, '+', warnings, context);
        } else if (ops.includes('<-')) {
          setOrientation(orientations, index, '-', warnings, context);
          setOrientation(orientations, index + 1, '-', warnings, context);
        }
        return;
      }
      const before = ops.slice(0, flipIndex);
      const after = ops.slice(flipIndex + 1);
      if (before.includes('->')) setOrientation(orientations, index, '+', warnings, context);
      else if (before.includes('<-')) setOrientation(orientations, index, '-', warnings, context);
      if (after.includes('<-')) setOrientation(orientations, index + 1, '-', warnings, context);
      else if (after.includes('->')) setOrientation(orientations, index + 1, '+', warnings, context);
    });

    if (trailing.includes('->')) setOrientation(orientations, genes.length - 1, '+', warnings, context);
    else if (trailing.includes('<-')) setOrientation(orientations, genes.length - 1, '-', warnings, context);

    let changed = true;
    while (changed) {
      changed = false;
      for (let index = 0; index < relations.length; index += 1) {
        const left = orientations[index];
        const right = orientations[index + 1];
        const opposite = relations[index] === 'opposite';
        if (left && !right) {
          orientations[index + 1] = opposite ? (left === '+' ? '-' : '+') : left;
          changed = true;
        } else if (!left && right) {
          orientations[index] = opposite ? (right === '+' ? '-' : '+') : right;
          changed = true;
        }
      }
    }
    if (!orientations.some(Boolean)) orientations[0] = '+';
    for (let index = 0; index < genes.length; index += 1) {
      if (!orientations[index]) {
        if (index > 0 && orientations[index - 1]) {
          const opposite = relations[index - 1] === 'opposite';
          orientations[index] = opposite
            ? (orientations[index - 1] === '+' ? '-' : '+')
            : orientations[index - 1];
        } else {
          orientations[index] = '+';
        }
      }
      genes[index].strand = orientations[index];
    }

    return { genes, leading, separators, trailing };
  }

  function parseCompactDetailGene(text, context, geneIndex, warnings) {
    const raw = clean(text);
    const separator = raw.indexOf('__');
    const rawPid = separator >= 0 ? clean(raw.slice(0, separator)) : raw;
    const annotationText = separator >= 0 ? clean(raw.slice(separator + 2)) : '';
    const pid = rawPid && rawPid !== '.' && rawPid !== '?' ? rawPid : '';
    const domains = [];

    if (annotationText && annotationText !== '?') {
      annotationText.split(',').map(clean).filter(Boolean).forEach((token, domainIndex) => {
        const ampersand = token.indexOf('&');
        const coordinateText = ampersand >= 0 ? clean(token.slice(0, ampersand)) : '';
        const rawNameWithMarker = ampersand >= 0 ? clean(token.slice(ampersand + 1)) : clean(token);
        const rawName = clean(rawNameWithMarker.replace(/\*/g, '')) || '?';
        const match = coordinateText.match(/^(\d+)\.\.(\d+)$/);
        const start = match ? Number(match[1]) : NaN;
        const end = match ? Number(match[2]) : NaN;
        if (coordinateText && !match) {
          warnings.push(`${context}: gene ${geneIndex + 1}, domain ${domainIndex + 1} has an unrecognized coordinate “${coordinateText}”.`);
        }
        domains.push({
          rawName,
          start: Number.isFinite(start) ? Math.min(start, end) : NaN,
          end: Number.isFinite(end) ? Math.max(start, end) : NaN
        });
      });
    }

    if (!domains.length) domains.push({ rawName: '?', start: NaN, end: NaN });
    const maxEnd = domains.reduce((maximum, domain) => Number.isFinite(domain.end) ? Math.max(maximum, domain.end) : maximum, 0);
    return { pid, domains, maxEnd, sourceText: raw };
  }

  function compactDomainSimilarity(architectureDomains, detailDomains) {
    const left = architectureDomains.map(name => clean(name).toLocaleLowerCase());
    const right = detailDomains.map(domain => clean(domain.rawName).toLocaleLowerCase());
    if (left.length === right.length && left.every((name, index) => name === right[index])) return 100 + left.length;
    const leftKnown = left.filter(name => name && name !== '?');
    const rightKnown = right.filter(name => name && name !== '?');
    if (!leftKnown.length || !rightKnown.length) return 1;
    const rightCounts = new Map();
    rightKnown.forEach(name => rightCounts.set(name, (rightCounts.get(name) || 0) + 1));
    let overlap = 0;
    leftKnown.forEach(name => {
      const count = rightCounts.get(name) || 0;
      if (count > 0) {
        overlap += 1;
        rightCounts.set(name, count - 1);
      }
    });
    return (overlap / Math.max(leftKnown.length, rightKnown.length)) * 20;
  }

  function chooseCompactDetailOrder(architectureGenes, detailGenes, queryPid, context, warnings) {
    const candidates = [
      { name: 'direct', genes: detailGenes.slice() },
      { name: 'reverse', genes: detailGenes.slice().reverse() }
    ];
    const queryIndex = architectureGenes.findIndex(gene => gene.query);
    for (const candidate of candidates) {
      candidate.score = architectureGenes.reduce((sum, gene, index) => {
        const detail = candidate.genes[index];
        if (!detail) return sum - 25;
        let score = compactDomainSimilarity(gene.domains, detail.domains);
        if (gene.query && detail.pid === queryPid) score += 1000;
        else if (gene.query && detail.pid) score -= 500;
        return sum + score;
      }, 0);
      candidate.queryIndex = candidate.genes.findIndex(gene => gene.pid === queryPid);
      if (candidate.queryIndex === queryIndex) candidate.score += 250;
    }
    candidates.sort((a, b) => b.score - a.score || (a.name === 'direct' ? -1 : 1));
    const chosen = candidates[0];
    if (chosen.queryIndex !== queryIndex) {
      warnings.push(`${context}: the detailed query PID could not be aligned to the starred architecture gene; architecture order was retained.`);
    }
    return chosen;
  }

  function matchCompactDomain(architectureName, detailDomains, used) {
    const target = clean(architectureName).toLocaleLowerCase();
    let index = detailDomains.findIndex((domain, candidateIndex) => !used.has(candidateIndex)
      && clean(domain.rawName).toLocaleLowerCase() === target);
    if (index < 0) index = detailDomains.findIndex((domain, candidateIndex) => !used.has(candidateIndex));
    if (index < 0) return null;
    used.add(index);
    return detailDomains[index];
  }

  // Keep values separate: a match must never span two cells or leak into a
  // different annotation source. List fields also index their individual items
  // so quoted domain/taxonomy terms match complete items, not substrings.
  function buildSearchFields(entry, searchFields = null) {
    const fields = Object.create(null);
    const add = (field, rawValue) => {
      if (searchFields && !searchFields.has(field)) return;
      const value = clean(rawValue).toLocaleLowerCase();
      if (!value) return;
      const values = fields[field] || (fields[field] = new Set());
      values.add(value);
      const separator = ['dom', 'arch', 'pfam', 'profiledb'].includes(field) ? /\+/
        : ['lineage', 'classification'].includes(field) ? /[>;]/ : null;
      if (separator) value.split(separator).map(clean).filter(Boolean).forEach(item => values.add(item));
    };
    for (const gene of entry.genes) {
      if (gene.filterValues) {
        for (const [field, values] of Object.entries(gene.filterValues)) {
          values.forEach(value => add(field, value));
        }
      } else {
        // Compact input has reconstructed genes rather than original TSV rows.
        const values = {
          block_id: entry.id, nucleotide: entry.nucleotide,
          pid: gene.pid, start: gene.start, end: gene.end, strand: gene.strand,
          query: gene.query ? 1 : 0, plen: Number.isFinite(gene.plen) ? gene.plen : '',
          organism: gene.organism, taxid: gene.taxid, lineage: gene.lineage,
          classification: gene.classification, assembly: gene.assembly,
          locus: gene.locus, gene: gene.geneName, type: gene.type,
          seq_type: gene.seqType, product: gene.product, feature_order: gene.featureOrder,
          internal_id: gene.internalId, replaced: gene.replaced, c80e3: gene.c80e3,
          arch: gene.arch, profiledb: gene.profiledb, pfam: gene.pfam,
          coordinate_source: entry.coordinateSource
        };
        for (const [field, value] of Object.entries(values)) add(field, value);
      }
      for (const domain of gene.domains) {
        add('dom', domain.rawName);
        add('dom', domain.name);
      }
    }
    const taxonomy = new Set(fields.taxonomy || []);
    for (const field of ['organism', 'taxid', 'single_tax_name', 'single_tax_taxid', 'lineage', 'classification']) {
      for (const value of fields[field] || []) taxonomy.add(value);
    }
    fields.taxonomy = taxonomy;
    const all = new Set();
    entry.searchFields = Object.create(null);
    for (const [field, values] of Object.entries(fields)) {
      entry.searchFields[field] = Array.from(values);
      values.forEach(value => all.add(value));
    }
    entry.searchFields.all = Array.from(all);
  }

  function finalizeNeighborhoodEntry(entry, searchFields) {
    entry.queryGenes = entry.genes.filter(gene => gene.query);
    const anchors = entry.queryGenes.length ? entry.queryGenes : [entry.genes[Math.floor(entry.genes.length / 2)]];
    entry.anchorCenter = anchors.reduce((sum, gene) => sum + (gene.start + gene.end) / 2, 0) / Math.max(1, anchors.length);
    const strandScore = anchors.reduce((sum, gene) => sum + (gene.strand === '-' ? -1 : 1), 0);
    entry.anchorStrand = strandScore < 0 ? '-' : anchors[0].strand;
    entry.queryPids = entry.queryGenes.map(gene => gene.pid);
    entry.regionStart = Math.min(...entry.genes.map(gene => gene.start));
    entry.regionEnd = Math.max(...entry.genes.map(gene => gene.end));

    buildSearchFields(entry, searchFields);
    return entry;
  }

  function parseCompactNeighborhoodInput(text, renameObject, colorObject, config, projection) {
    const renameLookup = makeCaseInsensitiveLookup(renameObject);
    const colorLookup = makeCaseInsensitiveLookup(colorObject);
    const markerLookup = makeCaseInsensitiveLookup(config.markerDomains);
    const lines = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
    const entries = [];
    const warnings = [];
    let totalGenes = 0;
    let totalDomains = 0;
    let totalMarkers = 0;
    let validRows = 0;

    for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
      const rawLine = lines[lineIndex];
      if (!rawLine || !rawLine.trim()) continue;
      const values = parseTsvLine(rawLine);
      if (values.length < 4) throw new Error(`Compact line ${lineIndex + 1}: expected four tab-separated fields.`);
      const queryPid = clean(values[0]);
      const architectureText = clean(values[1]);
      const organism = !projection.retainedFields || projection.retainedFields.has('organism') ? clean(values[2]) : '';
      const detailText = values.slice(3).join('\t').trim();
      if (!queryPid || !architectureText || !detailText) {
        throw new Error(`Compact line ${lineIndex + 1}: query PID, architecture, and detailed gene list are required.`);
      }
      if (lineIndex === 0 && queryPid.toLocaleLowerCase() === 'pid' && architectureText.toLocaleLowerCase().includes('architecture')) continue;
      const context = `Compact line ${lineIndex + 1} (${queryPid})`;
      const architecture = splitCompactArchitecture(architectureText, context, warnings);
      const detailGenes = detailText.split(';').map(clean).filter(Boolean)
        .map((geneText, geneIndex) => parseCompactDetailGene(geneText, context, geneIndex, warnings));
      if (detailGenes.length !== architecture.genes.length) {
        warnings.push(`${context}: architecture has ${architecture.genes.length} genes but the detailed field has ${detailGenes.length}; unmatched genes will use placeholders.`);
      }
      const chosenOrder = chooseCompactDetailOrder(architecture.genes, detailGenes, queryPid, context, warnings);
      const orderedDetails = chosenOrder.genes;
      let cursor = 1;
      const genes = [];

      architecture.genes.forEach((geneSpec, geneIndex) => {
        const detail = orderedDetails[geneIndex] || { pid: '', domains: [{ rawName: '?', start: NaN, end: NaN }], maxEnd: 0 };
        const query = Boolean(geneSpec.query);
        const pid = detail.pid || `unknown_${queryPid}_${geneIndex + 1}`;
        const estimatedAa = Math.max(detail.maxEnd || 0, geneSpec.domains.length * 45, 60);
        const span = Math.max(120, Math.round(estimatedAa * 3));
        const start = cursor;
        const end = cursor + span - 1;
        cursor = end + 61;
        const usedDetailDomains = new Set();
        const domains = geneSpec.domains.map((rawDomainName, domainIndex) => {
          const rawName = clean(rawDomainName) || '?';
          const displayName = domainDisplayName(rawName, renameLookup);
          const marker = domainMarker(displayName, rawName, markerLookup);
          const matched = matchCompactDomain(rawName, detail.domains, usedDetailDomains);
          return {
            rawName,
            name: displayName,
            order: domainIndex,
            blockOrder: geneIndex,
            color: marker?.color || domainColor(displayName, rawName, colorLookup, config.unknownDomainColor),
            marker,
            proteinStart: matched?.start,
            proteinEnd: matched?.end
          };
        });
        const gene = {
          pid,
          start,
          end,
          strand: geneSpec.strand,
          query,
          plen: detail.maxEnd || NaN,
          locus: '',
          geneName: '',
          type: '',
          seqType: '',
          assembly: '',
          product: '',
          taxid: '',
          organism,
          lineage: '',
          classification: '',
          featureOrder: geneIndex,
          internalId: '',
          replaced: '',
          c80e3: '',
          arch: geneSpec.domains.join('+'),
          profiledb: '',
          pfam: '',
          domains
        };
        genes.push(gene);
      });

      const queryGene = genes.find(gene => gene.query);
      if (!queryGene) throw new Error(`${context}: no starred query domain was found in the architecture.`);
      if (queryGene.pid !== queryPid) {
        const matchingIndex = genes.findIndex(gene => gene.pid === queryPid);
        if (matchingIndex >= 0) {
          warnings.push(`${context}: detailed gene order disagreed with the starred query position; the starred architecture position remains authoritative.`);
        } else {
          warnings.push(`${context}: query PID ${queryPid} was not found in the detailed field; the starred gene was retained with its matched PID.`);
        }
      }

      const entry = finalizeNeighborhoodEntry({
        id: `compact:${String(validRows + 1).padStart(5, '0')}:${queryPid}`,
        nucleotide: '',
        assembly: '',
        taxid: '',
        organism,
        lineage: '',
        classification: '',
        sourceOrder: validRows,
        sourceArchitecture: architectureText,
        compactDetailOrder: chosenOrder.name,
        inputFormat: 'compact',
        coordinateSource: 'synthetic',
        genes
      }, projection.searchFields);
      entries.push(entry);
      validRows += 1;
      totalGenes += genes.length;
      for (const gene of genes) {
        for (const domain of gene.domains) {
          if (domain.marker) totalMarkers += 1;
          else totalDomains += 1;
        }
      }
    }

    if (!entries.length) throw new Error('No valid compact neighborhoods were found.');
    return {
      entries,
      stats: { neighborhoods: entries.length, genes: totalGenes, domains: totalDomains, markers: totalMarkers, rows: validRows },
      warnings
    };
  }

  function tsvCell(value) {
    const text = value == null ? '' : String(value);
    return /[\t\r\n"]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }

  function serializeNormalizedNeighborhoodTsv(entries) {
    const headers = [
      'block_id', 'pid', 'nucleotide', 'start', 'end', 'strand', 'query', 'plen',
      'dom', 'domp', 'domain_start', 'domain_end', 'blockp', 'feature_order', 'organism', 'taxid', 'lineage',
      'classification', 'assembly', 'product', 'locus', 'arch', 'profiledb', 'pfam', 'coordinate_source'
    ];
    const lines = [headers.join('\t')];
    for (const entry of entries) {
      entry.genes.forEach((gene, geneIndex) => {
        const domains = gene.domains.length ? gene.domains : [{ rawName: '?', order: 0, blockOrder: geneIndex }];
        domains.forEach((domain, domainIndex) => {
          const row = {
            block_id: entry.id,
            pid: gene.pid,
            nucleotide: entry.nucleotide,
            start: gene.start,
            end: gene.end,
            strand: gene.strand,
            query: gene.query ? 1 : 0,
            plen: Number.isFinite(gene.plen) ? gene.plen : '',
            dom: domain.rawName,
            domp: Number.isFinite(domain.order) ? domain.order : domainIndex,
            domain_start: Number.isFinite(domain.proteinStart) ? domain.proteinStart : '',
            domain_end: Number.isFinite(domain.proteinEnd) ? domain.proteinEnd : '',
            blockp: Number.isFinite(domain.blockOrder) ? domain.blockOrder : geneIndex,
            feature_order: Number.isFinite(gene.featureOrder) ? gene.featureOrder : geneIndex,
            organism: gene.organism || entry.organism,
            taxid: gene.taxid || entry.taxid,
            lineage: gene.lineage || entry.lineage,
            classification: gene.classification || entry.classification,
            assembly: gene.assembly || entry.assembly,
            product: gene.product,
            locus: gene.locus,
            arch: gene.arch,
            profiledb: gene.profiledb,
            pfam: gene.pfam,
            coordinate_source: hasGenomicCoordinates(entry) ? 'genomic' : 'synthetic'
          };
          lines.push(headers.map(header => tsvCell(row[header])).join('\t'));
        });
      });
    }
    return `${lines.join('\n')}\n`;
  }

  function parseNeighborhoodInput(text, renameObject, colorObject, config, requestedFormat = 'auto', metadata) {
    const schema = inspectInput(text, { format: requestedFormat || config.inputFormat });
    const projection = metadataProjection(normalizeMetadata(metadata), schema);
    const parsed = schema.format === 'compact'
      ? parseCompactNeighborhoodInput(text, renameObject, colorObject, config, projection)
      : parseNeighborhoodTsv(text, renameObject, colorObject, config, projection);
    parsed.inputFormat = schema.format;
    parsed.hoverLabels = projection.hoverLabels;
    parsed.warnings = Array.isArray(parsed.warnings) ? parsed.warnings : [];
    parsed.normalizedTsv = serializeNormalizedNeighborhoodTsv(parsed.entries);
    return parsed;
  }

  function parseNeighborhoodTsv(text, renameObject, colorObject, config, projection) {
    const renameLookup = makeCaseInsensitiveLookup(renameObject);
    const colorLookup = makeCaseInsensitiveLookup(colorObject);
    const markerLookup = makeCaseInsensitiveLookup(config.markerDomains);
    const lines = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
    if (lines.length < 2) throw new Error('The TSV is empty or contains no data rows.');

    const headerIndex = lines.findIndex(line => line.trim());
    const headers = parseTsvLine(lines[headerIndex]).map(value => clean(value).toLocaleLowerCase());
    const column = Object.create(null);
    const selectedColumns = projection.retainedFields && headers.map(name => projection.retainedFields.has(name));
    headers.forEach((name, index) => {
      if (!selectedColumns || selectedColumns[index]) column[name] = index;
    });
    const missing = REQUIRED_TSV_FIELDS.filter(name => column[name] == null);
    if (missing.length) throw new Error(`Required TSV columns are missing: ${missing.join(', ')}`);
    const indexedColumns = headers.flatMap((field, index) => field
      && (!projection.searchFields || projection.searchFields.has(field)) ? [[field, index]] : []);
    const hoverColumns = projection.columnHover.filter(field => column[field] != null);

    const valueAt = (values, name) => {
      const index = column[name];
      return index == null ? '' : values[index] ?? '';
    };

    const entriesById = new Map();
    let validRows = 0;

    for (let lineIndex = headerIndex + 1; lineIndex < lines.length; lineIndex += 1) {
      if (!lines[lineIndex]?.trim()) continue;
      const values = parseTsvLine(lines[lineIndex], selectedColumns);
      const blockId = clean(valueAt(values, 'block_id'));
      const pid = clean(valueAt(values, 'pid'));
      const start = finiteNumber(valueAt(values, 'start'));
      const end = finiteNumber(valueAt(values, 'end'));
      if (!blockId && !pid && !Number.isFinite(start) && !Number.isFinite(end)) continue;
      if (!blockId || !pid || !Number.isFinite(start) || !Number.isFinite(end)) {
        throw new Error(`TSV line ${lineIndex + 1}: block_id, pid, start, and end are required.`);
      }
      validRows += 1;

      const coordinateSource = clean(valueAt(values, 'coordinate_source')).toLowerCase();
      if (coordinateSource && !['genomic', 'synthetic'].includes(coordinateSource)) {
        throw new Error(`TSV line ${lineIndex + 1}: coordinate_source must be genomic or synthetic.`);
      }

      let entry = entriesById.get(blockId);
      if (!entry) {
        entry = {
          id: blockId,
          nucleotide: clean(valueAt(values, 'nucleotide')),
          assembly: clean(valueAt(values, 'assembly')),
          taxid: clean(valueAt(values, 'taxid')),
          organism: clean(valueAt(values, 'organism')),
          lineage: clean(valueAt(values, 'lineage')),
          classification: clean(valueAt(values, 'classification')),
          // Older normalized compact files predate coordinate_source.
          coordinateSource: coordinateSource || (blockId.startsWith('compact:') && !clean(valueAt(values, 'nucleotide')) ? 'synthetic' : 'genomic'),
          geneMap: new Map(),
          sourceOrder: entriesById.size
        };
        entriesById.set(blockId, entry);
      } else {
        entry.nucleotide = firstNonEmpty(entry.nucleotide, valueAt(values, 'nucleotide'));
        entry.assembly = firstNonEmpty(entry.assembly, valueAt(values, 'assembly'));
        entry.taxid = firstNonEmpty(entry.taxid, valueAt(values, 'taxid'));
        entry.organism = firstNonEmpty(entry.organism, valueAt(values, 'organism'));
        entry.lineage = firstNonEmpty(entry.lineage, valueAt(values, 'lineage'));
        entry.classification = firstNonEmpty(entry.classification, valueAt(values, 'classification'));
        if (coordinateSource === 'synthetic') entry.coordinateSource = 'synthetic';
      }

      const lo = Math.min(start, end);
      const hi = Math.max(start, end);
      const geneKey = `${pid}\u0000${lo}\u0000${hi}`;
      let gene = entry.geneMap.get(geneKey);
      if (!gene) {
        gene = {
          pid,
          start: lo,
          end: hi,
          strand: normalizeStrand(valueAt(values, 'strand')),
          query: isTruthy(valueAt(values, 'query')),
          plen: finiteNumber(valueAt(values, 'plen')),
          locus: clean(valueAt(values, 'locus')),
          geneName: clean(valueAt(values, 'gene')),
          type: clean(valueAt(values, 'type')),
          seqType: clean(valueAt(values, 'seq_type')),
          assembly: clean(valueAt(values, 'assembly')),
          product: clean(valueAt(values, 'product')),
          taxid: clean(valueAt(values, 'taxid')),
          organism: clean(valueAt(values, 'organism')),
          lineage: clean(valueAt(values, 'lineage')),
          classification: clean(valueAt(values, 'classification')),
          featureOrder: finiteNumber(valueAt(values, 'feature_order')),
          internalId: clean(valueAt(values, 'internal_id')),
          replaced: clean(valueAt(values, 'replaced')),
          c80e3: clean(valueAt(values, 'c80e3')),
          arch: clean(valueAt(values, 'arch')),
          profiledb: clean(valueAt(values, 'profiledb')),
          pfam: clean(valueAt(values, 'pfam')),
          domains: []
        };
        entry.geneMap.set(geneKey, gene);
      } else {
        gene.query = gene.query || isTruthy(valueAt(values, 'query'));
      }

      // Index selected fields on each gene so continuity filtering can drop
      // searchable annotations on genes removed from the displayed segment.
      if (!gene.filterValues) gene.filterValues = Object.create(null);
      for (const [header, index] of indexedColumns) {
        const value = clean(values[index]);
        if (!value) continue;
        const fieldValues = gene.filterValues[header] || (gene.filterValues[header] = []);
        if (!fieldValues.includes(value)) fieldValues.push(value);
      }

      const rawName = clean(valueAt(values, 'dom')) || '?';
      const displayName = domainDisplayName(rawName, renameLookup);
      const marker = domainMarker(displayName, rawName, markerLookup);
      const domain = {
        rawName,
        name: displayName,
        order: finiteNumber(valueAt(values, 'domp'), gene.domains.length),
        blockOrder: finiteNumber(valueAt(values, 'blockp'), Number.POSITIVE_INFINITY),
        color: marker?.color || domainColor(displayName, rawName, colorLookup, config.unknownDomainColor),
        marker,
        proteinStart: clean(valueAt(values, 'domain_start')) ? finiteNumber(valueAt(values, 'domain_start')) : NaN,
        proteinEnd: clean(valueAt(values, 'domain_end')) ? finiteNumber(valueAt(values, 'domain_end')) : NaN
      };
      // A gene can have multiple domain rows with different metadata values.
      for (const field of hoverColumns) {
        const value = clean(valueAt(values, field));
        if (!value) continue;
        if (!domain.hoverValues) domain.hoverValues = Object.create(null);
        domain.hoverValues[field] = value;
      }
      gene.domains.push(domain);
    }

    if (!validRows || !entriesById.size) throw new Error('No valid neighborhoods were found in the TSV.');

    let totalGenes = 0;
    let totalDomains = 0;
    let totalMarkers = 0;
    const entries = [];

    for (const entry of entriesById.values()) {
      const genes = Array.from(entry.geneMap.values());
      genes.forEach(gene => {
        gene.domains.sort((a, b) => (a.order - b.order) || (a.blockOrder - b.blockOrder));
        if (!gene.domains.length) {
          gene.domains.push({ rawName: '?', name: '?', order: 0, blockOrder: 0, color: config.unknownDomainColor, marker: null });
        }
      });
      genes.sort((a, b) => (a.start - b.start) || (a.end - b.end) || (a.featureOrder - b.featureOrder));
      entry.genes = genes;
      delete entry.geneMap;

      const parsedBlock = parseBlockCoordinates(entry.id);
      entry.nucleotide = firstNonEmpty(entry.nucleotide, parsedBlock?.nucleotide);
      entry.regionStart = parsedBlock?.start ?? Math.min(...genes.map(gene => gene.start));
      entry.regionEnd = parsedBlock?.end ?? Math.max(...genes.map(gene => gene.end));

      entry.queryGenes = genes.filter(gene => gene.query);
      const anchors = entry.queryGenes.length ? entry.queryGenes : [genes[Math.floor(genes.length / 2)]];
      entry.anchorCenter = anchors.reduce((sum, gene) => sum + (gene.start + gene.end) / 2, 0) / anchors.length;
      const strandScore = anchors.reduce((sum, gene) => sum + (gene.strand === '-' ? -1 : 1), 0);
      entry.anchorStrand = strandScore < 0 ? '-' : anchors[0].strand;
      entry.queryPids = entry.queryGenes.map(gene => gene.pid);

      buildSearchFields(entry, projection.searchFields);

      totalGenes += genes.length;
      for (const gene of genes) {
        for (const domain of gene.domains) {
          if (domain.marker) totalMarkers += 1;
          else totalDomains += 1;
        }
      }
      entries.push(entry);
    }

    return { entries, stats: { neighborhoods: entries.length, genes: totalGenes, domains: totalDomains, markers: totalMarkers, rows: validRows } };
  }

  function hasGenomicCoordinates(entry) {
    if (entry.coordinateSource) return entry.coordinateSource === 'genomic';
    return entry.inputFormat !== 'compact' && !(entry.id.startsWith('compact:') && !entry.nucleotide);
  }

  // An edge connects consecutive genes only when every enabled rule passes.
  // Query-containing components are exactly the union of walks from each query,
  // stopping at the first failed edge on each side. This is linear in gene count.
  function buildContinuitySegments(entries, { sameDirectionOnly = false, maxIntergenicDistance = 20, searchFields = null } = {}) {
    const maximum = normalizeMaxIntergenicDistance(maxIntergenicDistance);
    const result = [];
    for (const entry of entries) {
      const distance = hasGenomicCoordinates(entry) ? maximum : null;
      if ((!sameDirectionOnly && distance === null) || !entry.genes.some(gene => gene.query)) {
        result.push(entry);
        continue;
      }
      // Parsers already establish genomic (or compact schematic) order.
      const genes = entry.genes;
      const components = [];
      let first = 0;
      let containsQuery = Boolean(genes[0]?.query);
      for (let index = 1; index <= genes.length; index += 1) {
        const previous = genes[index - 1];
        const next = genes[index];
        const gap = next ? Math.max(0, next.start - previous.end - 1) : 0;
        const boundary = !next || (sameDirectionOnly && previous.strand !== next.strand) ||
          (distance !== null && gap > distance);
        if (boundary) {
          if (containsQuery) components.push(genes.slice(first, index));
          first = index;
          containsQuery = Boolean(next?.query);
        } else if (next.query) containsQuery = true;
      }
      if (components.length === 1 && components[0].length === genes.length) {
        result.push(entry);
        continue;
      }
      components.forEach((component, index) => {
        result.push(finalizeNeighborhoodEntry({
          ...entry,
          // Keep the original block ID for searching, labels and provenance.
          // Rendering/layout maps are keyed by each distinct entry object.
          sourceId: entry.sourceId || entry.id,
          sourceRegionStart: entry.regionStart,
          sourceRegionEnd: entry.regionEnd,
          segmentIndex: index + 1,
          segmentCount: components.length,
          genes: component
        }, searchFields));
      });
    }
    return result;
  }

  function tokenizeFilter(input) {
    const tokens = [];
    let current = '';
    let quoted = false;
    const text = clean(input);
    const pushValue = () => {
      if (!clean(current)) throw new Error('Enter a value on each side of a comma or OR.');
      tokens.push({ value: clean(current) });
      current = '';
    };
    for (let i = 0; i < text.length; i += 1) {
      const char = text[i];
      if (quoted && char === '\\' && ['"', '\\'].includes(text[i + 1])) {
        current += char + text[++i];
      } else if (char === '"') {
        quoted = !quoted;
        current += char;
      } else if (!quoted && char === ',') {
        pushValue();
        tokens.push({ operator: 'and' });
      } else if (!quoted && text.slice(i, i + 2).toLowerCase() === 'or'
        && (i === 0 || /[\s,]/.test(text[i - 1]))
        && (i + 2 === text.length || /[\s,]/.test(text[i + 2]))) {
        pushValue();
        tokens.push({ operator: 'or' });
        i += 1;
      } else {
        current += char;
      }
    }
    if (quoted) throw new Error('Close the double quote to finish the exact value.');
    if (text) pushValue();
    return tokens;
  }

  // A comma starts another required group; OR joins alternatives inside a
  // group. Thus A or B, C always means (A OR B) AND C in either filter box.
  function compileFilter(input) {
    const groups = [];
    let alternatives = [];
    for (const part of tokenizeFilter(input)) {
      if (part.operator) {
        if (part.operator === 'and') {
          groups.push(alternatives);
          alternatives = [];
        }
        continue;
      }
      let token = part.value;
      let negate = false;
      if (token.startsWith('-') && token.length > 1) {
        negate = true;
        token = clean(token.slice(1));
      }
      let field = 'all';
      const colon = token.indexOf(':');
      const quote = token.indexOf('"');
      if (colon >= 0 && (quote < 0 || colon < quote)) {
        const candidate = clean(token.slice(0, colon)).toLocaleLowerCase();
        if (!candidate) throw new Error('Enter a column name before the colon.');
        field = Object.hasOwn(FIELD_ALIASES, candidate) ? FIELD_ALIASES[candidate] : candidate;
        token = clean(token.slice(colon + 1));
      }
      const exact = token.startsWith('"');
      if (exact) {
        if (!/^"(?:[^"\\]|\\.)*"$/.test(token)) {
          throw new Error('Double quotes must surround the entire value, for example Pfam:"MTase".');
        }
        token = token.slice(1, -1).replace(/\\(["\\])/g, '$1');
      } else if (token.includes('"')) {
        throw new Error('Put double quotes around the entire value, for example Pfam:"MTase".');
      }
      if (!clean(token)) throw new Error('Enter a non-empty search value after the field name.');
      alternatives.push({ field, value: clean(token).toLocaleLowerCase(), exact, negate });
    }
    if (alternatives.length) groups.push(alternatives);
    return groups;
  }

  function entryMatches(entry, groups) {
    return groups.every(alternatives => alternatives.some(term => {
      const values = entry.searchFields[term.field] || [];
      const matched = values.some(value => term.exact ? value === term.value : value.includes(term.value));
      return term.negate ? !matched : matched;
    }));
  }

  // --- Source loading: URLs (fetch) or local Files (FileReader) ------------
  // readSource() accepts either a URL string (config-driven, published pages)
  // or a File object (editor file picker) and resolves to the same {text}
  // shape either way, so the parsing/rendering code below never needs to
  // know which one was used.

  function readFileAsText(file, maxBytes) {
    if (file.size > maxBytes) {
      return Promise.reject(new Error(`${file.name} exceeds the configured ${(maxBytes / 1048576).toFixed(0)} MB limit.`));
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(reader.error || new Error(`Could not read ${file.name}.`));
      reader.readAsText(file);
    });
  }

  async function fetchTextFromUrl(url, label, maxBytes) {
    let response;
    try {
      response = await fetch(url, { cache: 'no-store' });
    } catch (error) {
      const localHint = location.protocol === 'file:'
        ? '\n\nServe this directory over HTTP, for example: python -m http.server 8000'
        : '';
      throw new Error(`Could not load ${label} (${url}).${localHint}`);
    }
    if (!response.ok) throw new Error(`${label}: HTTP ${response.status} while loading ${url}.`);
    const contentLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      throw new Error(`${label} exceeds the configured ${(maxBytes / 1048576).toFixed(0)} MB limit.`);
    }
    const blob = await response.blob();
    if (blob.size > maxBytes) throw new Error(`${label} exceeds the configured ${(maxBytes / 1048576).toFixed(0)} MB limit.`);
    return blob.text();
  }

  function readSource(source, label, maxBytes) {
    if (source instanceof File || (typeof Blob !== 'undefined' && source instanceof Blob)) {
      return readFileAsText(source, maxBytes);
    }
    if (typeof source === 'string' && source) {
      return fetchTextFromUrl(source, label, maxBytes);
    }
    return Promise.reject(new Error(`${label} was not provided.`));
  }


  function readOptionalSource(source, label, maxBytes) {
    if (source == null || source === '') return Promise.resolve('');
    return readSource(source, label, maxBytes);
  }
  // --- end source loading ----------------------------------------------------

  function createSvgElement(name, attributes = {}) {
    const element = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) {
      if (value != null) element.setAttribute(key, String(value));
    }
    return element;
  }

  function arrowPoints(x1, x2, y1, y2, strand, arrowHeadPx) {
    const width = Math.max(0, x2 - x1);
    const midY = (y1 + y2) / 2;
    const tip = Math.min(arrowHeadPx, Math.max(3, width * 0.4));
    if (width <= tip + 0.5) {
      return strand === '+'
        ? `${x1},${y1} ${x2},${midY} ${x1},${y2}`
        : `${x2},${y1} ${x1},${midY} ${x2},${y2}`;
    }
    if (strand === '+') {
      const bodyEnd = x2 - tip;
      return `${x1},${y1} ${bodyEnd},${y1} ${x2},${midY} ${bodyEnd},${y2} ${x1},${y2}`;
    }
    const bodyStart = x1 + tip;
    return `${x2},${y1} ${bodyStart},${y1} ${x1},${midY} ${bodyStart},${y2} ${x2},${y2}`;
  }

  function shouldFlip(entry, flipNegative) {
    return Boolean(flipNegative && entry.anchorStrand === '-');
  }

  function orientedGene(entry, gene, flipNegative) {
    const flipped = shouldFlip(entry, flipNegative);
    if (!flipped) {
      return {
        start: gene.start - entry.anchorCenter,
        end: gene.end - entry.anchorCenter,
        strand: gene.strand,
        domains: gene.domains
      };
    }
    return {
      start: entry.anchorCenter - gene.end,
      end: entry.anchorCenter - gene.start,
      strand: gene.strand === '+' ? '-' : '+',
      domains: [...gene.domains].reverse()
    };
  }

  function computeGlobalExtent(entries, flipNegative) {
    let min = 0;
    let max = 0;
    for (const entry of entries) {
      for (const gene of entry.genes) {
        const oriented = orientedGene(entry, gene, flipNegative);
        min = Math.min(min, oriented.start);
        max = Math.max(max, oriented.end);
      }
    }
    const span = Math.max(1, max - min);
    const margin = span * 0.025;
    return { min: min - margin, max: max + margin };
  }

  function rowExtent(entry, flipNegative) {
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const gene of entry.genes) {
      const oriented = orientedGene(entry, gene, flipNegative);
      min = Math.min(min, oriented.start);
      max = Math.max(max, oriented.end);
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return { min: -1, max: 1 };
    const span = Math.max(1, max - min);
    const margin = span * 0.03;
    return { min: min - margin, max: max + margin };
  }

  function mapToTrack(value, extent, width) {
    return ((value - extent.min) / Math.max(1e-9, extent.max - extent.min)) * width;
  }

  function visibleGeneBounds(x1, x2, trackWidth) {
    let left = Math.min(x1, x2);
    let right = Math.max(x1, x2);
    const width = right - left;
    if (width < DEFAULTS.minGenePx) {
      const center = (left + right) / 2;
      left = center - DEFAULTS.minGenePx / 2;
      right = center + DEFAULTS.minGenePx / 2;
    }
    if (right - left > 4) {
      left += 0.65;
      right -= 0.65;
    }
    return {
      x1: Math.max(-2, left),
      x2: Math.min(trackWidth + 2, right)
    };
  }

  function parseCssColor(color) {
    const hex = clean(color).match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (!hex) return null;
    let value = hex[1];
    if (value.length === 3) value = value.split('').map(char => char + char).join('');
    return {
      r: parseInt(value.slice(0, 2), 16),
      g: parseInt(value.slice(2, 4), 16),
      b: parseInt(value.slice(4, 6), 16)
    };
  }

  function textColorFor(background) {
    const rgb = parseCssColor(background);
    if (!rgb) return '#111827';
    const luminance = (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
    return luminance < 0.48 ? '#ffffff' : '#111827';
  }

  function displayMarkerWidth(domain, widerMarkers) {
    if (widerMarkers && (WIDER_MARKER_NAMES.has(clean(domain.rawName).toLowerCase())
      || WIDER_MARKER_NAMES.has(clean(domain.name).toLowerCase()))) return 6;
    return domain.marker?.width ?? 0;
  }

  function layoutOrderedDomains(domains, x1, x2, widerMarkers) {
    if (!domains.length || x2 <= x1) return [];
    const totalWidth = Math.max(0.1, x2 - x1);
    const minWidth = DEFAULTS.minMarkerPixelWidth;
    const specs = domains.map(domain => {
      const targetWidth = displayMarkerWidth(domain, widerMarkers);
      return { domain, isMarker: targetWidth > 0, targetWidth };
    });
    const markerSpecs = specs.filter(spec => spec.isMarker);
    const regularCount = specs.length - markerSpecs.length;

    if (!markerSpecs.length) {
      const width = totalWidth / specs.length;
      return specs.map((spec, index) => ({ ...spec, x: x1 + index * width, width, contiguous: true }));
    }

    // A gene made only of TM-like markers gets a neutral body with the bars
    // distributed across it. This shows the number of helices without turning
    // each TM into a full-size domain block.
    if (!regularCount) {
      const requested = markerSpecs.reduce((sum, spec) => sum + spec.targetWidth, 0);
      const scale = requested > totalWidth ? totalWidth / requested : 1;
      const used = requested * scale;
      const gap = Math.max(0, (totalWidth - used) / (specs.length + 1));
      let cursor = x1 + gap;
      return specs.map(spec => {
        const width = spec.targetWidth * scale;
        const segment = { ...spec, x: cursor, width, contiguous: gap < 0.01 };
        cursor += width + gap;
        return segment;
      });
    }

    if (totalWidth <= minWidth * specs.length) {
      const width = totalWidth / specs.length;
      return specs.map((spec, index) => ({ ...spec, x: x1 + index * width, width, contiguous: true }));
    }

    const requestedMarkers = markerSpecs.reduce((sum, spec) => sum + spec.targetWidth, 0);
    const availableForMarkers = Math.max(
      markerSpecs.length * minWidth,
      totalWidth - regularCount * minWidth
    );
    const markerScale = requestedMarkers > availableForMarkers
      ? availableForMarkers / requestedMarkers
      : 1;
    const widths = specs.map(spec => spec.isMarker
      ? Math.max(minWidth, spec.targetWidth * markerScale)
      : 0
    );
    const markerTotal = widths.reduce((sum, width) => sum + width, 0);
    const regularWidth = Math.max(minWidth, (totalWidth - markerTotal) / regularCount);
    specs.forEach((spec, index) => {
      if (!spec.isMarker) widths[index] = regularWidth;
    });

    const widthSum = widths.reduce((sum, width) => sum + width, 0);
    if (Math.abs(widthSum - totalWidth) > 0.001) {
      const regularIndexes = specs
        .map((spec, index) => spec.isMarker ? -1 : index)
        .filter(index => index >= 0);
      const correction = (totalWidth - widthSum) / regularIndexes.length;
      regularIndexes.forEach(index => {
        widths[index] = Math.max(0.1, widths[index] + correction);
      });
    }

    let cursor = x1;
    return specs.map((spec, index) => {
      const width = widths[index];
      const segment = { ...spec, x: cursor, width, contiguous: true };
      cursor += width;
      return segment;
    });
  }

  function fixedWidthForDomain(domain, state) {
    const configured = lookupMapped(state.fixedDomainWidthLookup, domain.name)
      ?? lookupMapped(state.fixedDomainWidthLookup, domain.rawName);
    const baseWidth = Number.isFinite(Number(configured))
      ? Number(configured)
      : state.config.fixedDomainWidth;
    return Math.max(16, baseWidth) * state.zoom;
  }

  function layoutFixedOrderedDomains(domains, x1, x2, state) {
    if (!domains.length || x2 <= x1) return [];
    const markerWidths = domains.map(domain => displayMarkerWidth(domain, state.widerMarkers));

    // Preserve the special marker-only treatment: a neutral gene body with
    // narrow TM bars distributed through it.
    if (markerWidths.every(Boolean)) return layoutOrderedDomains(domains, x1, x2, state.widerMarkers);

    const requestedWidths = domains.map((domain, index) => markerWidths[index] || fixedWidthForDomain(domain, state));
    const requestedTotal = requestedWidths.reduce((sum, width) => sum + width, 0);
    const available = Math.max(0.1, x2 - x1);
    const scale = requestedTotal > available ? available / requestedTotal : 1;
    let cursor = x1;

    return domains.map((domain, index) => {
      const width = requestedWidths[index] * scale;
      const segment = {
        domain,
        isMarker: markerWidths[index] > 0,
        x: cursor,
        width,
        contiguous: true
      };
      cursor += width;
      return segment;
    });
  }

  function fixedGeneDisplayWidth(domains, state) {
    let startWidth = 0;
    let orderedMarkerWidth = 0;
    let regularWidth = 0;
    for (const domain of domains) {
      const markerWidth = displayMarkerWidth(domain, state.widerMarkers);
      if (domain.marker?.position === 'start') startWidth += markerWidth;
      else if (markerWidth) orderedMarkerWidth += markerWidth;
      else regularWidth += fixedWidthForDomain(domain, state);
    }

    const bodyWidth = regularWidth
      ? orderedMarkerWidth + regularWidth
      : Math.max(
        state.config.fixedMarkerOnlyGeneWidth * state.zoom,
        orderedMarkerWidth + 12 * state.zoom
      );

    return Math.max(DEFAULTS.minGenePx, startWidth + bodyWidth);
  }

  function computeFixedRowLayout(entry, state) {
    const orientedGenes = entry.genes.map(gene => ({
      gene,
      ...orientedGene(entry, gene, state.flipNegative)
    })).sort((a, b) => (a.start - b.start) || (a.end - b.end));

    const placements = new Map();
    const orderedPlacements = [];
    let cursor = 0;
    let previous = null;

    for (const oriented of orientedGenes) {
      if (previous) {
        const overlaps = oriented.start < previous.end;
        const baseGap = overlaps
          ? Math.max(2, state.config.fixedGeneGap * 0.25)
          : state.config.fixedGeneGap;
        cursor += baseGap * state.zoom;
      }

      const width = fixedGeneDisplayWidth(oriented.domains, state);
      const placement = {
        ...oriented,
        x1: cursor,
        x2: cursor + width
      };
      orderedPlacements.push(placement);
      placements.set(oriented.gene, placement);
      cursor += width;
      previous = oriented;
    }

    const anchorPlacements = orderedPlacements.filter(placement => placement.gene.query);
    const anchors = anchorPlacements.length
      ? anchorPlacements
      : [orderedPlacements[Math.floor(orderedPlacements.length / 2)]];
    const anchorCenter = anchors.reduce((sum, placement) => sum + (placement.x1 + placement.x2) / 2, 0)
      / Math.max(1, anchors.length);
    const min = orderedPlacements.length ? orderedPlacements[0].x1 : 0;
    const max = orderedPlacements.length ? orderedPlacements[orderedPlacements.length - 1].x2 : 0;

    return {
      placements,
      orderedPlacements,
      min,
      max,
      width: Math.max(0, max - min),
      anchorCenter,
      alignedMin: min - anchorCenter,
      alignedMax: max - anchorCenter
    };
  }

  function computeFixedLayouts(entries, state) {
    const rows = new Map();
    let alignedMin = 0;
    let alignedMax = 0;
    let maxWidth = 0;
    for (const entry of entries) {
      const row = computeFixedRowLayout(entry, state);
      rows.set(entry, row);
      alignedMin = Math.min(alignedMin, row.alignedMin);
      alignedMax = Math.max(alignedMax, row.alignedMax);
      maxWidth = Math.max(maxWidth, row.width);
    }
    return { rows, extent: { min: alignedMin, max: alignedMax }, maxWidth };
  }

  function layoutStartMarkers(domains, x1, x2, strand, reserveBody, widerMarkers) {
    const markers = domains.filter(domain => domain.marker?.position === 'start');
    if (!markers.length) return { markers: [], bodyX1: x1, bodyX2: x2 };

    const totalWidth = Math.max(0.1, x2 - x1);
    const requested = markers.reduce((sum, domain) => sum + displayMarkerWidth(domain, widerMarkers), 0);
    const bodyReserve = reserveBody ? Math.min(1, totalWidth * 0.15) : 0;
    const available = Math.max(0.1, totalWidth - bodyReserve);
    const scale = requested > available ? available / requested : 1;
    const result = [];
    let used = 0;

    for (const domain of markers) {
      const width = displayMarkerWidth(domain, widerMarkers) * scale;
      const x = strand === '+' ? x1 + used : x2 - used - width;
      result.push({ domain, x, width, isMarker: true, contiguous: true });
      used += width;
    }

    return {
      markers: result,
      bodyX1: strand === '+' ? x1 + used : x1,
      bodyX2: strand === '-' ? x2 - used : x2
    };
  }

  function fitDomainLabel(name, widthPx) {
    if (widthPx < 24) return '';
    const availableChars = Math.floor((widthPx - 7) / 6.25);
    if (availableChars < 2) return '';
    if (name.length <= availableChars) return name;
    if (availableChars <= 3) return '';
    return `${name.slice(0, availableChars - 1)}…`;
  }

  function ncbiUrl(nucleotide, start, end, strand = '+') {
    const accession = clean(nucleotide);
    if (!accession || !Number.isFinite(start) || !Number.isFinite(end)) return '';
    const url = new URL(`https://www.ncbi.nlm.nih.gov/nuccore/${encodeURIComponent(accession)}`);
    url.searchParams.set('from', String(Math.round(Math.min(start, end))));
    url.searchParams.set('to', String(Math.round(Math.max(start, end))));
    if (strand === '-') url.searchParams.set('strand', '2');
    return url.toString();
  }

  function ncbiProteinUrl(pid) {
    const accession = clean(pid);
    if (!accession || accession.startsWith('unknown_')) return '';
    return `https://www.ncbi.nlm.nih.gov/protein/${encodeURIComponent(accession)}`;
  }

  function createTooltip(host, state) {
    const element = document.createElement('div');
    element.className = 'nbh-tooltip';
    element.hidden = true;
    host.appendChild(element);
    let lastEvent = null;
    let moveFrame = 0;

    function addField(list, label, value) {
      const text = clean(value);
      if (!text || text === '-') return;
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      dd.textContent = text;
      list.append(dt, dd);
    }

    function render({ domain, gene, entry }) {
      element.replaceChildren();
      const head = document.createElement('div');
      head.className = 'nbh-tooltip-head';
      const title = document.createElement('div');
      title.className = 'nbh-tooltip-title';
      title.textContent = domain?.name || gene.arch || gene.pid;
      head.appendChild(title);
      if (gene.query) {
        const badge = document.createElement('span');
        badge.className = 'nbh-tooltip-badge';
        badge.textContent = 'QUERY';
        head.appendChild(badge);
      }
      element.appendChild(head);

      const list = document.createElement('dl');
      list.className = 'nbh-tooltip-grid';
      const builtIn = {
        pid: gene.pid, pfam: gene.pfam, profiledb: gene.profiledb, organism: gene.organism || entry.organism,
        product: gene.product, '@taxonomy': gene.classification || entry.classification || gene.lineage || entry.lineage
      };
      const compactValues = entry.inputFormat === 'compact' ? {
        arch: gene.arch, plen: Number.isFinite(gene.plen) ? gene.plen : '',
        feature_order: gene.featureOrder, coordinate_source: entry.coordinateSource
      } : null;
      for (const field of state.metadata.hoverFields ?? DEFAULT_HOVER_FIELDS) {
        if (field === '@region') {
          if (entry.nucleotide && hasGenomicCoordinates(entry)) {
            addField(list, 'Region', `${entry.nucleotide}:${formatInt(gene.start)}–${formatInt(gene.end)} (${gene.strand})`);
          } else {
            addField(list, 'Orientation', gene.strand === '-' ? 'Reverse' : 'Forward');
          }
        } else if (field === '@domain-span') {
          if (domain && Number.isFinite(domain.proteinStart) && Number.isFinite(domain.proteinEnd)) {
            addField(list, 'Domain span', `${formatInt(domain.proteinStart)}–${formatInt(domain.proteinEnd)} aa`);
          }
        } else if (Object.hasOwn(builtIn, field)) {
          addField(list, HOVER_LABELS[field], builtIn[field]);
        } else if (Object.hasOwn(state.hoverLabels, field)) {
          const values = domain ? domain.hoverValues : gene.domains.find(item => item.hoverValues?.[field])?.hoverValues;
          addField(list, state.hoverLabels[field], values?.[field] ?? (compactValues && Object.hasOwn(compactValues, field) ? compactValues[field] : ''));
        }
      }
      if (list.children.length) element.appendChild(list);

      const foot = document.createElement('div');
      foot.className = 'nbh-tooltip-foot';
      foot.textContent = entry.nucleotide && hasGenomicCoordinates(entry)
        ? 'Click the arrow to open this region at NCBI ↗'
        : (ncbiProteinUrl(gene.pid) ? 'Click the arrow to open this protein at NCBI ↗' : 'Schematic gene; no external accession is available.');
      element.appendChild(foot);
    }

    function position(event) {
      lastEvent = event;
      if (moveFrame) return;
      moveFrame = requestAnimationFrame(() => {
        moveFrame = 0;
        if (!lastEvent || element.hidden) return;
        const gap = 14;
        const bounds = element.getBoundingClientRect();
        let left = lastEvent.clientX + gap;
        let top = lastEvent.clientY + gap;
        if (left + bounds.width > window.innerWidth - 8) left = lastEvent.clientX - bounds.width - gap;
        if (top + bounds.height > window.innerHeight - 8) top = lastEvent.clientY - bounds.height - gap;
        element.style.left = `${Math.max(8, left)}px`;
        element.style.top = `${Math.max(8, top)}px`;
      });
    }

    return {
      show(event, payload) {
        render(payload);
        element.hidden = false;
        position(event);
      },
      move: position,
      hide() {
        element.hidden = true;
        lastEvent = null;
      }
    };
  }

  function buildTrackSvg(entry, state, layout, tooltip) {
    const trackWidth = layout.trackWidth;
    const trackHeight = DEFAULTS.trackHeight;
    const arrowY1 = (trackHeight - DEFAULTS.arrowHeight) / 2;
    const arrowY2 = arrowY1 + DEFAULTS.arrowHeight;
    const isFixed = state.scaleMode === 'fixed';
    const fixedRow = isFixed ? state.fixedLayouts.get(entry) : null;
    const extent = isFixed
      ? null
      : (state.alignQuery ? state.globalExtent : rowExtent(entry, state.flipNegative));
    const svgId = ++svgSerial;

    const svg = createSvgElement('svg', {
      viewBox: `0 0 ${trackWidth} ${trackHeight}`,
      width: trackWidth,
      height: trackHeight,
      class: 'nbh-track-svg',
      role: 'img',
      'data-layout': state.scaleMode,
      'aria-label': `Gene neighborhood ${entry.id}`
    });
    const defs = createSvgElement('defs');
    svg.appendChild(defs);

    svg.appendChild(createSvgElement('line', {
      x1: 0, x2: trackWidth,
      y1: trackHeight / 2, y2: trackHeight / 2,
      class: 'nbh-track-line'
    }));

    const anchorX = state.alignQuery
      ? (isFixed ? layout.fixedAnchorX : mapToTrack(0, extent, trackWidth))
      : null;
    if (anchorX != null && anchorX >= 0 && anchorX <= trackWidth) {
      svg.appendChild(createSvgElement('line', {
        x1: anchorX, x2: anchorX,
        y1: 2, y2: trackHeight - 2,
        class: 'nbh-anchor-line'
      }));
    }

    entry.genes.forEach((gene, geneIndex) => {
      let oriented;
      let bounds;

      if (isFixed) {
        const placement = fixedRow?.placements.get(gene);
        if (!placement) return;
        oriented = placement;
        const rowOffset = state.alignQuery
          ? layout.fixedAnchorX - fixedRow.anchorCenter
          : layout.fixedLeftX;
        bounds = {
          x1: rowOffset + placement.x1,
          x2: rowOffset + placement.x2
        };
      } else {
        oriented = orientedGene(entry, gene, state.flipNegative);
        const mappedStart = mapToTrack(oriented.start, extent, trackWidth);
        const mappedEnd = mapToTrack(oriented.end, extent, trackWidth);
        bounds = visibleGeneBounds(mappedStart, mappedEnd, trackWidth);
      }

      if (bounds.x2 < 0 || bounds.x1 > trackWidth || bounds.x2 <= bounds.x1) return;

      const points = arrowPoints(bounds.x1, bounds.x2, arrowY1, arrowY2, oriented.strand, DEFAULTS.arrowHeadPx);
      const clipId = `gnv-clip-${svgId}-${geneIndex}`;
      const clipPath = createSvgElement('clipPath', { id: clipId });
      clipPath.appendChild(createSvgElement('polygon', { points }));
      defs.appendChild(clipPath);

      const href = entry.nucleotide && hasGenomicCoordinates(entry)
        ? ncbiUrl(entry.nucleotide, gene.start, gene.end, gene.strand)
        : ncbiProteinUrl(gene.pid);
      const link = createSvgElement('a', {
        class: 'nbh-gene-link',
        target: '_blank',
        rel: 'noopener noreferrer',
        'aria-label': href
          ? `${gene.pid}; open at NCBI`
          : `${gene.pid}; schematic gene`
      });
      if (href) {
        link.setAttribute('href', href);
        link.setAttributeNS(XLINK_NS, 'xlink:href', href);
      }

      // The gene fill covers the inward half of the query strokes.
      if (gene.query) {
        link.appendChild(createSvgElement('polygon', { points, class: 'nbh-query-halo' }));
        link.appendChild(createSvgElement('polygon', { points, class: 'nbh-query-outline' }));
      }

      const clipped = createSvgElement('g', { 'clip-path': `url(#${clipId})` });
      const domains = oriented.domains.length
        ? oriented.domains
        : [{ name: '?', rawName: '?', color: state.config.unknownDomainColor, marker: null }];
      const tmWithoutDomains = domains.every(domain => domain.marker)
        && domains.some(domain => [domain.rawName, domain.name].some(name => clean(name).toLowerCase() === 'tm'));
      const orderedDomains = domains.filter(domain => domain.marker?.position !== 'start');
      const startLayout = layoutStartMarkers(
        domains,
        bounds.x1,
        bounds.x2,
        oriented.strand,
        orderedDomains.length > 0,
        state.widerMarkers
      );
      const segments = isFixed
        ? layoutFixedOrderedDomains(orderedDomains, startLayout.bodyX1, startLayout.bodyX2, state)
        : layoutOrderedDomains(orderedDomains, startLayout.bodyX1, startLayout.bodyX2, state.widerMarkers);

      clipped.appendChild(createSvgElement('rect', {
        x: bounds.x1,
        y: arrowY1,
        width: Math.max(0.1, bounds.x2 - bounds.x1),
        height: DEFAULTS.arrowHeight,
        fill: tmWithoutDomains ? state.config.unknownDomainColor : state.config.geneBackgroundColor,
        class: 'nbh-gene-background'
      }));

      const selectionOutlines = [];
      function appendDomainRect(segment, extraClass = '') {
        const domain = segment.domain;
        const markerClass = domain.marker ? ` nbh-domain-marker nbh-domain-marker-${cssClassToken(domain.name || domain.rawName)}` : '';
        const rect = createSvgElement('rect', {
          x: segment.x,
          y: arrowY1,
          width: Math.max(0.1, segment.width + (segment.contiguous && !segment.isMarker && !isFixed ? 0.35 : 0)),
          height: DEFAULTS.arrowHeight,
          fill: domain.color,
          class: `nbh-domain${markerClass}${extraClass}`,
          'data-domain': domain.name,
          'data-domain-id': domain.rawName,
          'data-marker': domain.marker ? domain.marker.position : null
        });
        rect.addEventListener('pointerenter', event => tooltip.show(event, { domain, gene, entry }));
        rect.addEventListener('pointermove', event => tooltip.move(event));
        rect.addEventListener('pointerleave', () => tooltip.hide());
        rect.addEventListener('click', event => {
          if (!state.domainEditMode || !state.domainSelectHandlers.size) return;
          event.preventDefault();
          event.stopPropagation();
          for (const handler of state.domainSelectHandlers) {
            try { handler({ rawName: domain.rawName, displayName: domain.name, marker: Boolean(domain.marker), gene, entry }); }
            catch (error) { console.error(error); }
          }
        });
        clipped.appendChild(rect);

        if (state.highlightedDomain && clean(domain.rawName).toLocaleLowerCase() === state.highlightedDomain.toLocaleLowerCase()) {
          // Inset by half the stroke so the outline stops at the segment edges.
          const strokeWidth = Math.min(1.5, segment.width / 6);
          const inset = strokeWidth / 2;
          selectionOutlines.push(createSvgElement('rect', {
            x: segment.x + inset,
            y: arrowY1 + inset,
            width: segment.width - strokeWidth,
            height: DEFAULTS.arrowHeight - strokeWidth,
            fill: 'none',
            'stroke-width': strokeWidth,
            class: 'nbh-domain-selected'
          }));
        }
      }

      segments.forEach((segment, domainIndex) => {
        appendDomainRect(segment);
        const previous = segments[domainIndex - 1];
        const touchesPrevious = previous && Math.abs(segment.x - (previous.x + previous.width)) < 0.75;
        if (touchesPrevious && !segment.isMarker && !previous.isMarker) {
          clipped.appendChild(createSvgElement('line', {
            x1: segment.x, x2: segment.x,
            y1: arrowY1, y2: arrowY2,
            class: 'nbh-domain-separator'
          }));
        }
      });

      // SIG-like markers are always drawn at the protein/gene start (the tail
      // of the oriented arrow), independently of their domp position.
      startLayout.markers.forEach(segment => appendDomainRect(segment, ' nbh-domain-marker-start'));
      selectionOutlines.forEach(outline => clipped.appendChild(outline));
      link.appendChild(clipped);

      if (!gene.query) {
        link.appendChild(createSvgElement('polygon', { points, class: 'nbh-gene-outline' }));
      }

      if (state.showLabels) {
        const labels = createSvgElement('g', { 'clip-path': `url(#${clipId})` });
        segments.forEach(segment => {
          const domain = segment.domain;
          if (domain.marker) return;
          const label = fitDomainLabel(domain.name, segment.width);
          if (!label) return;
          const text = createSvgElement('text', {
            x: segment.x + segment.width / 2,
            y: trackHeight / 2 + 0.5,
            'text-anchor': 'middle',
            fill: textColorFor(domain.color),
            class: 'nbh-domain-label'
          });
          text.textContent = label;
          labels.appendChild(text);
        });
        link.appendChild(labels);
      }

      link.addEventListener('focus', () => {
        const rect = link.getBoundingClientRect();
        tooltip.show({ clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2 }, { domain: null, gene, entry });
      });
      link.addEventListener('blur', () => tooltip.hide());
      svg.appendChild(link);
    });

    return svg;
  }

  function createRowLabel(entry) {
    const label = document.createElement('div');
    label.className = 'nbh-row-label';
    label.title = `${entry.sourceId || entry.id}\n${entry.classification || entry.lineage || entry.organism || ''}`;

    const primary = document.createElement('strong');
    primary.textContent = entry.queryPids.length ? entry.queryPids.join(', ') : entry.id;
    if (entry.queryPids.length > 1) {
      const count = document.createElement('span');
      count.className = 'query-count';
      count.textContent = `${entry.queryPids.length} queries`;
      primary.appendChild(count);
    }
    if (entry.segmentCount > 1) {
      const segment = document.createElement('span');
      segment.className = 'query-count';
      segment.textContent = `segment ${entry.segmentIndex}/${entry.segmentCount}`;
      segment.title = `Original neighborhood: ${entry.sourceId}`;
      primary.appendChild(segment);
    }

    const genomic = hasGenomicCoordinates(entry);
    const region = document.createElement(entry.nucleotide && genomic ? 'a' : 'span');
    region.className = 'nbh-region-label';
    if (entry.nucleotide && genomic) {
      region.textContent = `${entry.nucleotide}:${formatInt(entry.regionStart)}–${formatInt(entry.regionEnd)} ↗`;
      region.href = ncbiUrl(entry.nucleotide, entry.regionStart, entry.regionEnd);
      region.target = '_blank';
      region.rel = 'noopener noreferrer';
      region.title = 'Open the neighborhood at NCBI';
    } else if (!genomic) {
      region.textContent = `${numberText(entry.genes.length)} genes · schematic`;
      region.title = 'Schematic neighborhood reconstructed from compact architecture input';
    } else {
      region.textContent = `${formatInt(entry.regionStart)}–${formatInt(entry.regionEnd)} · ${numberText(entry.genes.length)} genes`;
      region.title = 'Genomic coordinates; nucleotide accession not provided';
    }

    const organism = document.createElement('em');
    organism.textContent = entry.organism || 'Organism not provided';

    label.append(primary, region, organism);
    return label;
  }

  function createVirtualList({ viewport, spacer, rowLayer, tooltip, state, layout }) {
    let items = [];
    const rendered = new Map();
    let updateFrame = 0;

    function renderRow(entry, index) {
      const row = document.createElement('div');
      row.className = index % 2 ? 'nbh-row is-alt' : 'nbh-row';
      row.dataset.blockId = entry.sourceId || entry.id;
      row.style.top = `${index * DEFAULTS.rowHeight}px`;
      row.style.width = `${layout.rowWidth}px`;
      row.appendChild(createRowLabel(entry));

      const track = document.createElement('div');
      track.className = 'nbh-row-track';
      track.style.width = `${layout.trackWidth + DEFAULTS.trackPadding}px`;
      track.appendChild(buildTrackSvg(entry, state, layout, tooltip));
      row.appendChild(track);
      return row;
    }

    function clearRendered() {
      for (const element of rendered.values()) element.remove();
      rendered.clear();
    }

    function updateNow() {
      if (!items.length) {
        clearRendered();
        return;
      }
      const first = Math.max(0, Math.floor(viewport.scrollTop / DEFAULTS.rowHeight) - DEFAULTS.rowBuffer);
      const last = Math.min(
        items.length - 1,
        Math.ceil((viewport.scrollTop + viewport.clientHeight) / DEFAULTS.rowHeight) + DEFAULTS.rowBuffer
      );

      for (const [index, element] of rendered) {
        if (index < first || index > last) {
          element.remove();
          rendered.delete(index);
        }
      }
      for (let index = first; index <= last; index += 1) {
        if (rendered.has(index)) continue;
        const row = renderRow(items[index], index);
        rowLayer.appendChild(row);
        rendered.set(index, row);
      }
    }

    function scheduleUpdate() {
      if (updateFrame) return;
      updateFrame = requestAnimationFrame(() => {
        updateFrame = 0;
        updateNow();
      });
    }

    viewport.addEventListener('scroll', scheduleUpdate, { passive: true });

    return {
      setItems(nextItems, resetScroll = true) {
        items = nextItems;
        clearRendered();
        spacer.style.height = `${Math.max(viewport.clientHeight, items.length * DEFAULTS.rowHeight)}px`;
        spacer.style.minWidth = `${layout.rowWidth}px`;
        if (resetScroll) viewport.scrollTop = 0;
        updateNow();
      },
      refresh() {
        clearRendered();
        spacer.style.height = `${Math.max(viewport.clientHeight, items.length * DEFAULTS.rowHeight)}px`;
        spacer.style.minWidth = `${layout.rowWidth}px`;
        updateNow();
      },
      scheduleUpdate
    };
  }

  function numberText(value) {
    return Number(value).toLocaleString('en-US');
  }

  async function init(elementIds) {
    const elements = {};
    for (const [key, id] of Object.entries(elementIds)) elements[key] = document.getElementById(id);
    const config = normalizeConfig(window.NEIGHBORHOOD_VIEWER_CONFIG || {});

    document.title = config.title;
    if (elements.appTitle) elements.appTitle.textContent = config.title;
    if (elements.includeInput) elements.includeInput.placeholder = config.includePlaceholder;
    if (elements.excludeInput) elements.excludeInput.placeholder = config.excludePlaceholder;
    document.documentElement.style.setProperty('--row-height', `${DEFAULTS.rowHeight}px`);
    document.documentElement.style.setProperty('--label-width', `${DEFAULTS.labelWidth}px`);

    if (elements.paperHeader) {
      const hasPaper = Boolean(config.paperTitle);
      const hasFigure = Boolean(config.figureTitle);
      if (elements.paperTitleEl) {
        elements.paperTitleEl.textContent = config.paperTitle;
        elements.paperTitleEl.hidden = !hasPaper;
      }
      if (elements.figureTitleEl) {
        elements.figureTitleEl.textContent = config.figureTitle;
        elements.figureTitleEl.hidden = !hasFigure;
      }
      elements.paperHeader.hidden = !hasPaper && !hasFigure;
    }

    const state = {
      config,
      scaleMode: config.defaultScaleMode,
      alignQuery: config.defaultAlignQuery,
      flipNegative: config.defaultFlipNegativeQueries,
      showLabels: config.defaultShowLabels,
      widerMarkers: false,
      zoom: config.defaultZoom,
      sameDirectionOnly: config.defaultSameDirectionOnly,
      maxIntergenicDistance: config.defaultMaxIntergenicDistance,
      distanceError: '',
      globalExtent: { min: -1, max: 1 },
      fixedExtent: { min: 0, max: 0 },
      fixedMaxWidth: 0,
      fixedLayouts: new Map(),
      fixedDomainWidthLookup: makeCaseInsensitiveLookup(config.fixedDomainWidths),
      allEntries: [],
      continuityEntries: [],
      continuityDirty: true,
      baseFilteredEntries: [],
      filteredEntries: [],
      analysisRevision: 0,
      analysisFilterSignature: '',
      datasetSequence: 0,
      datasetId: '',
      sourceIdentity: null,
      analysisFocus: null,
      visibleStats: { neighborhoods: 0, rows: 0, genes: 0, domains: 0, markers: 0 },
      stats: { neighborhoods: 0, genes: 0, domains: 0, markers: 0, rows: 0 },
      rawTsvText: '',
      inputFormat: '',
      metadata: normalizeMetadata(),
      hoverLabels: Object.create(null),
      normalizedTsv: '',
      parseWarnings: [],
      renameMap: Object.create(null),
      colorMap: Object.create(null),
      domainEditMode: false,
      highlightedDomain: '',
      domainSelectHandlers: new Set(),
      visibleChangeHandlers: new Set(),
      dataChangeHandlers: new Set(),
      analysisChangeHandlers: new Set()
    };
    const layout = {
      trackWidth: DEFAULTS.minTrackWidth,
      rowWidth: DEFAULTS.labelWidth + DEFAULTS.minTrackWidth + DEFAULTS.trackPadding,
      fixedLeftX: DEFAULTS.fixedSidePadding,
      fixedAnchorX: DEFAULTS.minTrackWidth / 2
    };

    if (elements.scaleMode) elements.scaleMode.value = state.scaleMode;
    if (elements.alignQueryCheckbox) elements.alignQueryCheckbox.checked = state.alignQuery;
    if (elements.flipCheckbox) elements.flipCheckbox.checked = state.flipNegative;
    if (elements.labelsCheckbox) elements.labelsCheckbox.checked = state.showLabels;
    if (elements.widerMarkersCheckbox) elements.widerMarkersCheckbox.checked = state.widerMarkers;
    if (elements.zoomInput) elements.zoomInput.value = String(state.zoom);
    if (elements.zoomValue) elements.zoomValue.textContent = `${Math.round(state.zoom * 100)}%`;
    if (elements.sameDirectionCheckbox) elements.sameDirectionCheckbox.checked = state.sameDirectionOnly;
    if (elements.maxIntergenicDistanceInput) elements.maxIntergenicDistanceInput.value = state.maxIntergenicDistance === null ? '' : String(state.maxIntergenicDistance);

    const tooltip = createTooltip(elements.tooltipHost || document.body, state);
    const virtualList = createVirtualList({
      viewport: elements.viewport,
      spacer: elements.spacer,
      rowLayer: elements.rowLayer,
      tooltip,
      state,
      layout
    });

    function copyFlatObject(value) {
      const result = Object.create(null);
      if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
      for (const [key, mapped] of Object.entries(value)) {
        const normalizedKey = clean(key);
        if (normalizedKey) result[normalizedKey] = clean(mapped);
      }
      return result;
    }

    function notifyHandlers(handlers, payload) {
      for (const handler of handlers) {
        try { handler(payload); }
        catch (error) { console.error(error); }
      }
    }

    function collectDomainStats(entries) {
      const stats = new Map();
      const seenByNeighborhood = new Map();
      for (const entry of entries) {
        const sourceId = entry.sourceId || entry.id;
        if (!seenByNeighborhood.has(sourceId)) seenByNeighborhood.set(sourceId, new Set());
        const neighborhoodSeen = seenByNeighborhood.get(sourceId);
        for (const gene of entry.genes) {
          const geneSeen = new Set();
          for (const domain of gene.domains) {
            const rawName = clean(domain.rawName);
            if (!rawName || rawName === '?' || rawName === '-') continue;
            let record = stats.get(rawName);
            if (!record) {
              record = {
                rawName,
                displayName: clean(domain.name) || rawName,
                color: clean(domain.color) || state.config.unknownDomainColor,
                marker: Boolean(domain.marker),
                occurrences: 0,
                genes: 0,
                neighborhoods: 0
              };
              stats.set(rawName, record);
            }
            record.displayName = clean(domain.name) || record.displayName;
            record.color = clean(domain.color) || record.color;
            record.marker = record.marker || Boolean(domain.marker);
            record.occurrences += 1;
            if (!geneSeen.has(rawName)) {
              geneSeen.add(rawName);
              record.genes += 1;
            }
            if (!neighborhoodSeen.has(rawName)) {
              neighborhoodSeen.add(rawName);
              record.neighborhoods += 1;
            }
          }
        }
      }
      return Array.from(stats.values()).sort((a, b) => a.rawName.localeCompare(b.rawName));
    }

    function getDomainStats(options = {}) {
      const scope = clean(options.scope).toLocaleLowerCase() === 'visible' ? 'visible' : 'all';
      const entries = scope === 'visible' ? state.filteredEntries : state.allEntries;
      return collectDomainStats(entries).map(record => ({ ...record }));
    }

    function getDictionaries() {
      return {
        renames: { ...state.renameMap },
        colors: { ...state.colorMap }
      };
    }

    function analysisFilters() {
      return {
        include: elements.includeInput ? elements.includeInput.value : '',
        exclude: elements.excludeInput ? elements.excludeInput.value : '',
        sameDirectionOnly: state.sameDirectionOnly,
        maxIntergenicDistance: state.maxIntergenicDistance
      };
    }

    // Source block IDs are deliberately shared by continuity segments in the
    // renderer. Analysis needs a separate, dataset-scoped key for each segment.
    function analysisEntryId(entry) {
      const first = entry.genes[0];
      const last = entry.genes[entry.genes.length - 1];
      return JSON.stringify([state.datasetId, entry.sourceId || entry.id,
        entry.segmentIndex || 0, first?.pid, first?.start, first?.end,
        last?.pid, last?.start, last?.end]);
    }

    function cloneAnalysisValue(value, seen = new WeakMap()) {
      if (!value || typeof value !== 'object') return value;
      if (seen.has(value)) return seen.get(value);
      const clone = Array.isArray(value) ? [] : {};
      seen.set(value, clone);
      for (const key of Object.keys(value)) {
        Object.defineProperty(clone, key, {
          value: cloneAnalysisValue(value[key], seen),
          writable: true, enumerable: true, configurable: true
        });
      }
      return clone;
    }

    function flushAnalysisFilters() {
      if (state.continuityDirty || state.analysisFilterSignature !== JSON.stringify(analysisFilters())) {
        window.clearTimeout(filterTimer);
        filterTimer = 0;
        applyFilter(false);
      }
    }

    function getAnalysisSnapshot(options = {}) {
      flushAnalysisFilters();
      const scope = clean(options.scope).toLowerCase() === 'all' ? 'all' : 'visible';
      // Ignore the transient analysis focus so selecting a result never changes
      // the scientific input of a subsequent calculation.
      const entries = scope === 'all' ? state.continuityEntries : state.baseFilteredEntries;
      return {
        version: 1,
        viewerVersion: VIEWER_VERSION,
        revision: state.analysisRevision,
        datasetId: state.datasetId,
        source: cloneAnalysisValue(state.sourceIdentity),
        scope,
        filters: analysisFilters(),
        dictionaries: getDictionaries(),
        warnings: state.parseWarnings.slice(),
        entries: entries.map(entry => {
          const clone = cloneAnalysisValue(entry);
          clone.originalId = entry.id;
          clone.sourceId = entry.sourceId || entry.id;
          clone.id = analysisEntryId(entry);
          clone.analysisId = clone.id;
          return clone;
        })
      };
    }

    function getAnalysisFocus() {
      const focus = state.analysisFocus;
      return {
        active: Boolean(focus),
        label: focus?.label || '',
        entryIds: focus ? Array.from(focus.entryIds) : [],
        sourceIds: focus ? Array.from(focus.sourceIds) : [],
        revision: state.analysisRevision,
        matchedRows: state.filteredEntries.length,
        availableRows: state.baseFilteredEntries.length
      };
    }

    function setAnalysisFocus(options = {}) {
      flushAnalysisFilters();
      if (options.revision != null && options.revision !== state.analysisRevision) {
        throw new Error('The neighborhoods changed. Run the analysis again before selecting its results.');
      }
      const list = value => Array.isArray(value) ? value.filter(item => typeof item === 'string') : [];
      const entryIds = new Set(list(options.entryIds));
      const sourceIds = new Set(list(options.sourceIds));
      const availableIds = new Set(state.continuityEntries.map(analysisEntryId));
      const availableSources = new Set(state.continuityEntries.map(entry => entry.sourceId || entry.id));
      if ([...entryIds].some(id => !availableIds.has(id)) || [...sourceIds].some(id => !availableSources.has(id))) {
        throw new Error('This selection belongs to different neighborhoods. Run the analysis again.');
      }
      state.analysisFocus = entryIds.size || sourceIds.size
        ? { entryIds, sourceIds, label: clean(options.label) }
        : null;
      applyFilter(true, 'analysis-focus');
      return getAnalysisFocus();
    }

    function clearAnalysisFocus() {
      if (state.analysisFocus) {
        state.analysisFocus = null;
        applyFilter(false, 'analysis-focus');
      }
      return getAnalysisFocus();
    }

    function setHighlightedDomain(rawName) {
      state.highlightedDomain = clean(rawName);
      virtualList.refresh();
    }

    function recomputeFixedLayouts() {
      const computed = computeFixedLayouts(state.filteredEntries, state);
      state.fixedLayouts = computed.rows;
      state.fixedExtent = computed.extent;
      state.fixedMaxWidth = computed.maxWidth;
    }

    function setDefaultHorizontalPosition() {
      if (state.scaleMode !== 'fixed' || !state.alignQuery) {
        elements.viewport.scrollLeft = 0;
        return;
      }
      const visibleTrackWidth = Math.max(1, elements.viewport.clientWidth - DEFAULTS.labelWidth);
      const desiredScreenX = DEFAULTS.labelWidth + visibleTrackWidth / 2;
      const anchorAbsoluteX = DEFAULTS.labelWidth + DEFAULTS.trackPadding / 2 + layout.fixedAnchorX;
      elements.viewport.scrollLeft = Math.max(0, anchorAbsoluteX - desiredScreenX);
    }

    function updateLayout(preserve = true, refresh = true) {
      const available = Math.max(0, elements.viewport.clientWidth - DEFAULTS.labelWidth - DEFAULTS.trackPadding);
      const baseWidth = Math.max(DEFAULTS.minTrackWidth, available);

      if (state.scaleMode === 'fixed') {
        if (state.alignQuery) {
          const span = Math.max(1, state.fixedExtent.max - state.fixedExtent.min);
          const contentWidth = span + DEFAULTS.fixedSidePadding * 2;
          layout.trackWidth = Math.max(300, Math.ceil(Math.max(baseWidth, contentWidth)));
          const extra = Math.max(0, layout.trackWidth - contentWidth);
          layout.fixedAnchorX = DEFAULTS.fixedSidePadding + extra / 2 - state.fixedExtent.min;
          layout.fixedLeftX = DEFAULTS.fixedSidePadding;
        } else {
          const contentWidth = state.fixedMaxWidth + DEFAULTS.fixedSidePadding * 2;
          layout.trackWidth = Math.max(300, Math.ceil(Math.max(baseWidth, contentWidth)));
          layout.fixedLeftX = DEFAULTS.fixedSidePadding;
          layout.fixedAnchorX = DEFAULTS.fixedSidePadding;
        }
      } else {
        layout.trackWidth = Math.max(300, Math.round(baseWidth * state.zoom));
        layout.fixedLeftX = DEFAULTS.fixedSidePadding;
        layout.fixedAnchorX = layout.trackWidth / 2;
      }

      layout.rowWidth = DEFAULTS.labelWidth + layout.trackWidth + DEFAULTS.trackPadding;
      if (elements.zoomValue) elements.zoomValue.textContent = `${Math.round(state.zoom * 100)}%`;
      if (refresh) virtualList.refresh();
      if (!preserve) setDefaultHorizontalPosition();
    }

    function computeVisibleStats(entries) {
      const counts = { neighborhoods: new Set(entries.map(entry => entry.sourceId || entry.id)).size, rows: entries.length, genes: 0, domains: 0, markers: 0 };
      for (const entry of entries) {
        counts.genes += entry.genes.length;
        for (const gene of entry.genes) for (const domain of gene.domains) {
          if (domain.marker) counts.markers += 1;
          else counts.domains += 1;
        }
      }
      return counts;
    }

    function updateContinuityHelp() {
      const synthetic = state.allEntries.filter(entry => !hasGenomicCoordinates(entry)).length;
      const noQuery = state.allEntries.filter(entry => !entry.queryGenes.length).length;
      const notes = [];
      if (state.distanceError) notes.push(state.distanceError);
      if (synthetic) notes.push(`${numberText(synthetic)} schematic neighborhood${synthetic === 1 ? '' : 's'}: genomic distances are unavailable, so the distance limit is ignored for these rows. The direction filter remains available.`);
      if (noQuery && (state.sameDirectionOnly || state.maxIntergenicDistance !== null)) {
        notes.push(`${numberText(noQuery)} neighborhood${noQuery === 1 ? '' : 's'} without a marked query ${noQuery === 1 ? 'is' : 'are'} shown unchanged.`);
      }
      if (elements.maxIntergenicDistanceInput) {
        elements.maxIntergenicDistanceInput.disabled = state.allEntries.length > 0 && synthetic === state.allEntries.length;
      }
      if (elements.continuityHelp) elements.continuityHelp.textContent = notes.join(' ');
    }

    function updateStatus() {
      if (!elements.statusText) return;
      const filtered = state.visibleStats.neighborhoods;
      const total = state.allEntries.length;
      const neighborhoodWord = total === 1 ? 'neighborhood' : 'neighborhoods';
      const percentage = total ? (filtered / total) * 100 : 0;
      const percentageText = percentage.toFixed(1).replace(/\.0$/, '');
      const prefix = filtered === total
        ? `${numberText(total)} ${neighborhoodWord}`
        : `${numberText(filtered)} of ${numberText(total)} ${neighborhoodWord}`;
      elements.statusText.textContent = `${prefix} (${percentageText}%) · ${numberText(state.visibleStats.rows)} rows · ${numberText(state.visibleStats.genes)} genes · ${numberText(state.visibleStats.domains)} domains`;
    }

    function applyFilter(resetScroll = true, reason = 'filter') {
      const filters = analysisFilters();
      const signature = JSON.stringify(filters);
      const changed = state.analysisFilterSignature !== signature || ['load', 'dictionary-update', 'metadata-update'].includes(reason);
      if (changed) {
        state.analysisFilterSignature = signature;
        state.analysisRevision += 1;
        state.analysisFocus = null;
      }
      if (state.continuityDirty) {
        const searchFields = state.metadata.searchFields === null ? null : new Set([...REQUIRED_TSV_FIELDS, ...state.metadata.searchFields]);
        state.continuityEntries = buildContinuitySegments(state.allEntries, {
          sameDirectionOnly: state.sameDirectionOnly, maxIntergenicDistance: state.maxIntergenicDistance, searchFields
        });
        state.continuityDirty = false;
      }
      const includeQuery = elements.includeInput ? elements.includeInput.value : '';
      const excludeQuery = elements.excludeInput ? elements.excludeInput.value : '';
      const readFilter = (query, input, errorElement) => {
        let groups = null;
        let message = '';
        try { groups = compileFilter(query); }
        catch (error) { message = `${error.message} No rows are shown until this is corrected.`; }
        if (input) {
          input.setCustomValidity(message);
          input.setAttribute('aria-invalid', message ? 'true' : 'false');
        }
        if (errorElement) {
          errorElement.textContent = message;
          errorElement.hidden = !message;
        }
        return groups;
      };
      const include = readFilter(includeQuery, elements.includeInput, elements.includeError);
      const exclude = readFilter(excludeQuery, elements.excludeInput, elements.excludeError);
      // Exclude negates its entire expression, not each individual condition.
      state.baseFilteredEntries = include === null || exclude === null ? []
        : state.continuityEntries.filter(entry => entryMatches(entry, include)
          && (!exclude.length || !entryMatches(entry, exclude)));
      const focus = state.analysisFocus;
      state.filteredEntries = focus
        ? state.baseFilteredEntries.filter(entry => focus.entryIds.has(analysisEntryId(entry)) || focus.sourceIds.has(entry.sourceId || entry.id))
        : state.baseFilteredEntries;
      state.visibleStats = computeVisibleStats(state.filteredEntries);
      state.globalExtent = computeGlobalExtent(state.filteredEntries, state.flipNegative);
      recomputeFixedLayouts();
      updateLayout(!resetScroll, false);
      if (elements.includeClearButton) elements.includeClearButton.hidden = !includeQuery;
      if (elements.excludeClearButton) elements.excludeClearButton.hidden = !excludeQuery;
      virtualList.setItems(state.filteredEntries, resetScroll);
      tooltip.hide();
      updateContinuityHelp();
      updateStatus();
      notifyHandlers(state.visibleChangeHandlers, {
        reason,
        visibleNeighborhoods: state.visibleStats.neighborhoods,
        visibleRows: state.visibleStats.rows,
        visibleGenes: state.visibleStats.genes,
        visibleDomains: state.visibleStats.domains,
        totalNeighborhoods: state.allEntries.length,
        domainStats: getDomainStats({ scope: 'visible' })
      });
      if (changed) notifyHandlers(state.analysisChangeHandlers, {
        reason,
        revision: state.analysisRevision,
        datasetId: state.datasetId,
        filters: analysisFilters(),
        visibleRows: state.baseFilteredEntries.length,
        totalRows: state.continuityEntries.length
      });
    }

    let filterTimer = 0;
    function scheduleFilter() {
      window.clearTimeout(filterTimer);
      filterTimer = window.setTimeout(() => applyFilter(true), 110);
    }

    if (elements.includeInput) elements.includeInput.addEventListener('input', scheduleFilter);
    if (elements.excludeInput) elements.excludeInput.addEventListener('input', scheduleFilter);
    if (elements.sameDirectionCheckbox) {
      elements.sameDirectionCheckbox.addEventListener('change', event => {
        state.sameDirectionOnly = event.target.checked;
        state.continuityDirty = true;
        applyFilter(true);
      });
    }
    if (elements.maxIntergenicDistanceInput) {
      elements.maxIntergenicDistanceInput.addEventListener('input', event => {
        const input = event.target;
        const value = input.value.trim();
        const distance = value === '' ? null : Number(value);
        const valid = !input.validity.badInput && (distance === null || (Number.isSafeInteger(distance) && distance >= 0));
        state.distanceError = valid ? '' : 'Enter a whole number of zero or more, or clear the field to disable the distance limit. The previous valid limit remains active.';
        input.setCustomValidity(state.distanceError);
        input.setAttribute('aria-invalid', String(!valid));
        if (!valid) { updateContinuityHelp(); return; }
        state.maxIntergenicDistance = distance;
        state.continuityDirty = true;
        scheduleFilter();
      });
    }

    if (elements.includeClearButton) {
      elements.includeClearButton.addEventListener('click', () => {
        elements.includeInput.value = '';
        elements.includeInput.focus();
        applyFilter(true);
      });
    }
    if (elements.excludeClearButton) {
      elements.excludeClearButton.addEventListener('click', () => {
        elements.excludeInput.value = '';
        elements.excludeInput.focus();
        applyFilter(true);
      });
    }

    if (elements.scaleMode) {
      elements.scaleMode.addEventListener('change', event => {
        const requested = clean(event.target.value).toLocaleLowerCase();
        state.scaleMode = ['fit', 'fixed'].includes(requested) ? requested : 'fixed';
        updateLayout(false);
      });
    }
    if (elements.alignQueryCheckbox) {
      elements.alignQueryCheckbox.addEventListener('change', event => {
        state.alignQuery = event.target.checked;
        updateLayout(false);
      });
    }
    if (elements.flipCheckbox) {
      elements.flipCheckbox.addEventListener('change', event => {
        state.flipNegative = event.target.checked;
        state.globalExtent = computeGlobalExtent(state.filteredEntries, state.flipNegative);
        recomputeFixedLayouts();
        updateLayout(!(state.scaleMode === 'fixed' && state.alignQuery));
      });
    }
    if (elements.labelsCheckbox) {
      elements.labelsCheckbox.addEventListener('change', event => {
        state.showLabels = event.target.checked;
        virtualList.refresh();
      });
    }
    if (elements.widerMarkersCheckbox) {
      elements.widerMarkersCheckbox.addEventListener('change', event => {
        state.widerMarkers = event.target.checked;
        recomputeFixedLayouts();
        updateLayout(true);
        tooltip.hide();
      });
    }
    if (elements.zoomInput) {
      elements.zoomInput.addEventListener('input', event => {
        state.zoom = Math.min(2.8, Math.max(0.7, finiteNumber(event.target.value, 1)));
        if (state.scaleMode === 'fixed') recomputeFixedLayouts();
        updateLayout(!(state.scaleMode === 'fixed' && state.alignQuery));
      });
    }

    let resizeTimer = 0;
    const onResize = () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => updateLayout(true), 90);
    };
    if ('ResizeObserver' in window) {
      const observer = new ResizeObserver(onResize);
      observer.observe(elements.viewport);
    } else {
      window.addEventListener('resize', onResize);
    }

    // --- Data loading (shared by auto-load and the editor file picker) -------
    // Input and dictionaries accept a URL or File; format and metadata are optional.
    function applyParsedData(parsed, options = {}) {
      const resetFilters = options.resetFilters !== false;
      const resetScroll = options.resetScroll !== false;
      state.allEntries = parsed.entries;
      state.continuityDirty = true;
      state.stats = parsed.stats;
      state.hoverLabels = parsed.hoverLabels;
      if (resetFilters) {
        if (elements.includeInput) elements.includeInput.value = '';
        if (elements.excludeInput) elements.excludeInput.value = '';
        state.sameDirectionOnly = config.defaultSameDirectionOnly;
        state.maxIntergenicDistance = config.defaultMaxIntergenicDistance;
        state.distanceError = '';
        if (elements.sameDirectionCheckbox) elements.sameDirectionCheckbox.checked = state.sameDirectionOnly;
        if (elements.maxIntergenicDistanceInput) {
          elements.maxIntergenicDistanceInput.value = state.maxIntergenicDistance === null ? '' : String(state.maxIntergenicDistance);
          elements.maxIntergenicDistanceInput.setCustomValidity('');
          elements.maxIntergenicDistanceInput.setAttribute('aria-invalid', 'false');
        }
      }
      state.analysisFocus = null;
      applyFilter(resetScroll, options.reason || 'load');
      notifyHandlers(state.dataChangeHandlers, {
        reason: options.reason || 'load',
        stats: { ...state.stats },
        domainStats: getDomainStats({ scope: 'all' }),
        dictionaries: getDictionaries(),
        inputFormat: state.inputFormat,
        warnings: state.parseWarnings.slice()
      });
    }

    async function loadFromSources(sources) {
      if (elements.errorBox) elements.errorBox.hidden = true;
      if (elements.statusText) elements.statusText.textContent = 'Loading…';
      try {
        const [tsvText, colorText, renameText] = await Promise.all([
          readSource(sources.tsv, 'neighborhood input', config.maxDataBytes),
          readOptionalSource(sources.color, 'color dictionary', config.maxDataBytes),
          readOptionalSource(sources.rename, 'rename dictionary', config.maxDataBytes)
        ]);
        const colors = parseFlatYaml(colorText, 'color_dic.yaml');
        const renames = parseFlatYaml(renameText, 'domain_rename.yaml');
        const metadata = normalizeMetadata(sources.metadata);
        const parsed = parseNeighborhoodInput(tsvText, renames, colors, config, sources.format || config.inputFormat, metadata);
        state.rawTsvText = tsvText;
        state.metadata = metadata;
        state.inputFormat = parsed.inputFormat;
        state.normalizedTsv = parsed.normalizedTsv;
        state.parseWarnings = parsed.warnings.slice();
        state.colorMap = copyFlatObject(colors);
        state.renameMap = copyFlatObject(renames);
        state.highlightedDomain = '';
        state.datasetSequence += 1;
        state.datasetId = `neighborhood-${state.datasetSequence}`;
        state.sourceIdentity = {
          id: state.datasetId,
          name: typeof sources.tsv === 'string' ? sources.tsv : clean(sources.tsv?.name) || 'Neighborhood input',
          format: parsed.inputFormat,
          sizeBytes: new Blob([tsvText]).size
        };
        applyParsedData(parsed, { resetFilters: true, resetScroll: true, reason: 'load' });
        return true;
      } catch (error) {
        console.error(error);
        if (elements.statusText) elements.statusText.textContent = 'Load error';
        if (elements.errorBox) {
          elements.errorBox.hidden = false;
          elements.errorBox.textContent = error?.message || 'Could not load the data.';
        }
        return false;
      }
    }

    function updateDictionaries(next = {}) {
      if (!state.rawTsvText) throw new Error('Load a neighborhood input before editing domain dictionaries.');
      const renames = next.renames == null ? state.renameMap : copyFlatObject(next.renames);
      const colors = next.colors == null ? state.colorMap : copyFlatObject(next.colors);
      const parsed = parseNeighborhoodInput(state.rawTsvText, renames, colors, config, state.inputFormat, state.metadata);
      state.normalizedTsv = parsed.normalizedTsv;
      state.parseWarnings = parsed.warnings.slice();
      state.renameMap = renames;
      state.colorMap = colors;
      applyParsedData(parsed, { resetFilters: false, resetScroll: false, reason: 'dictionary-update' });
      return true;
    }

    function updateMetadata(options) {
      if (!state.rawTsvText) throw new Error('Load a neighborhood input before applying metadata fields.');
      const metadata = normalizeMetadata(options);
      if (JSON.stringify(metadata) === JSON.stringify(state.metadata)) return true;
      const parsed = parseNeighborhoodInput(state.rawTsvText, state.renameMap, state.colorMap, config, state.inputFormat, metadata);
      state.metadata = metadata;
      state.normalizedTsv = parsed.normalizedTsv;
      state.parseWarnings = parsed.warnings.slice();
      applyParsedData(parsed, { resetFilters: false, resetScroll: false, reason: 'metadata-update' });
      return true;
    }

    function addHandler(set, handler) {
      if (typeof handler !== 'function') return () => {};
      set.add(handler);
      return () => set.delete(handler);
    }

    Object.assign(window.NeighborhoodViewer, {
      loadFromSources,
      updateDictionaries,
      updateMetadata,
      getDictionaries,
      getDomainStats,
      getSummary: () => ({
        stats: { ...state.stats },
        visibleNeighborhoods: state.visibleStats.neighborhoods,
        visibleRows: state.visibleStats.rows,
        visibleGenes: state.visibleStats.genes,
        visibleDomains: state.visibleStats.domains,
        totalNeighborhoods: state.allEntries.length,
        inputFormat: state.inputFormat,
        warnings: state.parseWarnings.slice()
      }),
      getInputFormat: () => state.inputFormat,
      getWarnings: () => state.parseWarnings.slice(),
      getNormalizedTsv: () => state.normalizedTsv,
      setDomainEditMode: value => { state.domainEditMode = Boolean(value); },
      setHighlightedDomain,
      onDomainSelect: handler => addHandler(state.domainSelectHandlers, handler),
      onVisibleChange: handler => addHandler(state.visibleChangeHandlers, handler),
      onDataChange: handler => addHandler(state.dataChangeHandlers, handler)
    });
    // The publication reader keeps its existing interface. Analysis is an
    // authoring operation and is exposed only in the manual-load editor.
    if (config.manualLoad) Object.assign(window.NeighborhoodViewer, {
      getAnalysisSnapshot,
      setAnalysisFocus,
      clearAnalysisFocus,
      getAnalysisFocus,
      onAnalysisChange: handler => addHandler(state.analysisChangeHandlers, handler)
    });
    // --- end data loading -------------------------------------------------------

    if (!config.manualLoad) {
      await loadFromSources({ tsv: config.dataUrl, color: config.colorUrl, rename: config.renameUrl });
    } else if (elements.statusText) {
      elements.statusText.textContent = 'Choose a neighborhood input, then optionally add rename and color YAML files.';
    }
  }

  // Not frozen because init() attaches the editor-facing API at runtime.
  window.NeighborhoodViewer = {
    version: VIEWER_VERSION,
    init,
    detectInputFormat: detectNeighborhoodInputFormat,
    inspectInput,
    parseInput(text, options = {}) {
      const config = normalizeConfig(options.config || {});
      return parseNeighborhoodInput(
        text,
        options.renames || Object.create(null),
        options.colors || Object.create(null),
        config,
        options.format || config.inputFormat,
        options.metadata
      );
    }
  };
})();
