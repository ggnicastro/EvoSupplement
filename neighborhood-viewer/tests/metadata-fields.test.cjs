const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const viewerSource = readFileSync(join(__dirname, '../shared/neighborhood-viewer.js'), 'utf8');
const tsv = [
  'block_id pid nucleotide start end strand query dom domp coordinate_source blockp feature_order Pfam Product Search_only Hover_note Omit_me'.split(' '),
  ['block-a', 'protein-a', 'AC0001', 100, 300, '+', 1, 'HelixA', 1, 'synthetic', 2, 8, 'PF00001', 'Alpha enzyme', 'alpha-indexed', 'alpha-hover', 'alpha-discarded'],
  ['block-a', 'protein-a', 'AC0001', 100, 300, '+', 1, 'HelixB', 1, 'synthetic', 1, 8, 'PF00002', 'Alpha enzyme', 'second-indexed', '"second-hover\tquoted-tab"', 'second-discarded'],
  ['block-b', 'protein-b', 'AC0002', 400, 600, '-', 1, 'HelixC', 1, 'genomic', 1, 3, 'PF00003', 'Beta enzyme', 'beta-indexed', 'beta-hover', 'beta-discarded']
].map(row => row.join('\t')).join('\n');
const compact = 'q\tA*-><-B\tExample species\tq__1..20&A*;b__1..20&B';
const limits = { searchFields: ['search_only'], hoverFields: ['hover_note'] };

function loadApi(context = {}) {
  const window = { ...context.window };
  runInNewContext(viewerSource, { ...context, window });
  return window.NeighborhoodViewer;
}

test('inspects standard headers and fields available in Compact input', () => {
  const api = loadApi();
  const standard = api.inspectInput(`\uFEFF\n${tsv.split('\n')[0]}\n`, { format: 'auto' });
  assert.equal(standard.format, 'standard');
  assert.ok(standard.searchFields.some(field => field.id === 'pfam'));
  assert.ok(standard.searchFields.some(field => field.id === 'search_only'));
  assert.ok(standard.hoverFields.some(field => field.id === 'hover_note'));
  assert.ok(!standard.defaultHoverFields.includes('hover_note'));

  const schematic = api.inspectInput(compact, { format: 'auto' });
  assert.equal(schematic.format, 'compact');
  assert.ok(schematic.hoverFields.some(field => field.id === 'organism'));
  assert.ok(!schematic.hoverFields.some(field => field.id === 'hover_note'));
});

test('retains selected metadata and excludes hover-only values from both searches', () => {
  const api = loadApi();
  const all = api.parseInput(tsv).entries[0];
  const entry = api.parseInput(tsv, { metadata: limits }).entries[0];

  assert.ok(all.searchFields.omit_me.includes('alpha-discarded'));
  assert.ok(all.searchFields.hover_note.includes('alpha-hover'));
  assert.ok(entry.searchFields.search_only.includes('alpha-indexed'));
  assert.ok(entry.searchFields.search_only.includes('second-indexed'));
  assert.ok(entry.searchFields.all.includes('alpha-indexed'));
  assert.ok(entry.searchFields.pid.includes('protein-a'));
  assert.ok(entry.searchFields.dom.includes('helixa'));
  assert.ok(!entry.searchFields.hover_note);
  assert.ok(!entry.searchFields.omit_me);
  assert.ok(!entry.searchFields.all.includes('alpha-hover'));
  assert.ok(!entry.searchFields.all.includes('alpha-discarded'));
  assert.match(JSON.stringify(entry), /alpha-hover/);
  assert.doesNotMatch(JSON.stringify(entry), /discarded|Alpha enzyme|PF00001/);
});

test('empty optional selections preserve geometry, domain ordering and query identity', () => {
  const api = loadApi();
  const metadata = { searchFields: [], hoverFields: [] };
  const { entries } = api.parseInput(tsv, { metadata });
  const [query] = entries[0].genes;

  assert.equal(entries[0].coordinateSource, 'synthetic');
  assert.equal(entries[1].coordinateSource, 'genomic');
  assert.equal(query.featureOrder, 8);
  assert.equal(query.pid, 'protein-a');
  assert.equal(query.start, 100);
  assert.equal(query.end, 300);
  assert.ok(query.query);
  assert.equal(query.domains.map(domain => domain.rawName).join(','), 'HelixB,HelixA');
  assert.ok(entries[0].searchFields.pid.includes('protein-a'));
  assert.ok(!entries[0].searchFields.product);

  const compactEntry = api.parseInput(compact, { metadata }).entries[0];
  assert.equal(compactEntry.coordinateSource, 'synthetic');
  assert.equal(compactEntry.genes.map(gene => gene.strand).join(''), '+-');
  assert.equal(compactEntry.genes.map(gene => gene.pid).join(','), 'q,b');
  assert.ok(compactEntry.genes[0].query);
});

// This DOM harness exercises the public loading, input, and tooltip paths.
class Element {
  constructor() {
    this.attrs = {};
    this.dataset = {};
    this.children = [];
    this.handlers = {};
    this.style = { setProperty() {} };
    this.clientWidth = 1300;
    this.clientHeight = 650;
    this.scrollTop = this.scrollLeft = 0;
    this.value = '';
    this.textContent = '';
  }

  setAttribute(key, value) { this.attrs[key] = String(value); }
  setAttributeNS(_, key, value) { this.setAttribute(key, value); }
  setCustomValidity() {}
  addEventListener(type, handler) { (this.handlers[type] ??= []).push(handler); }
  dispatch(type) { for (const handler of this.handlers[type] || []) handler({ target: this, clientX: 0, clientY: 0 }); }
  appendChild(element) { this.children.push(element); element.parent = this; return element; }
  append(...elements) { elements.forEach(element => this.appendChild(element)); }
  remove() { this.parent.children = this.parent.children.filter(child => child !== this); }
  replaceChildren() { this.children = []; }
  getBoundingClientRect() { return { width: 0, height: 0 }; }
}

function descendants(element) {
  return [element, ...element.children.flatMap(descendants)];
}

async function mount(input = tsv) {
  const ids = Object.fromEntries(['viewport', 'spacer', 'rowLayer', 'tooltipHost', 'includeInput', 'excludeInput'].map(id => [id, id]));
  const elements = Object.fromEntries(Object.keys(ids).map(id => [id, new Element()]));
  const document = {
    documentElement: new Element(), body: new Element(),
    getElementById: id => elements[id], createElement: () => new Element(), createElementNS: () => new Element()
  };
  const timers = new Map();
  let sequence = 0;
  const window = {
    NEIGHBORHOOD_VIEWER_CONFIG: { manualLoad: true, defaultMaxIntergenicDistance: null },
    addEventListener() {}, clearTimeout: id => timers.delete(id),
    setTimeout(callback) { timers.set(++sequence, callback); return sequence; }
  };
  const api = loadApi({
    window, document, Blob, File, URL, console,
    fetch: async url => new Response(url === 'sample.tsv' ? input : 'HelixA: "#5133aa"\n'),
    requestAnimationFrame: () => 1, cancelAnimationFrame() {}
  });
  await api.init(ids);

  function filter(input, value) {
    elements[input].value = value;
    elements[input].dispatch('input');
    for (const [id, callback] of timers) {
      timers.delete(id);
      callback();
    }
    return api.getSummary().visibleNeighborhoods;
  }

  function hover(domainId) {
    const domain = descendants(elements.rowLayer).find(element => element.attrs['data-domain-id'] === domainId);
    assert.ok(domain, `No visible domain ${domainId}`);
    domain.dispatch('pointerenter');
    return descendants(elements.tooltipHost).map(element => element.textContent).join(' ');
  }

  return { api, elements, filter, hover };
}

test('Include/Exclude and hover use independent selections on a loaded TSV', async () => {
  const { api, elements, filter, hover } = await mount();
  assert.equal(await api.loadFromSources({ tsv: 'sample.tsv', color: 'colors.yaml', metadata: limits }), true);
  assert.equal(filter('includeInput', 'Search_only:"alpha-indexed"'), 1);
  assert.equal(filter('excludeInput', 'Hover_note:"alpha-hover"'), 1);
  assert.match(hover('HelixA'), /alpha-hover/);
  assert.doesNotMatch(hover('HelixA'), /alpha-indexed|alpha-discarded|Alpha enzyme|second-hover/);
  assert.match(hover('HelixB'), /second-hover\tquoted-tab/);
  assert.doesNotMatch(hover('HelixB'), /alpha-hover/);
  assert.equal(filter('includeInput', 'alpha-hover'), 0);

  assert.equal(await api.updateMetadata({ searchFields: ['hover_note'], hoverFields: ['search_only'] }), true);
  assert.equal(elements.includeInput.value, 'alpha-hover');
  assert.equal(elements.excludeInput.value, 'Hover_note:"alpha-hover"');
  assert.equal(api.getSummary().visibleNeighborhoods, 0);
  assert.equal(filter('excludeInput', ''), 1);
  assert.match(hover('HelixA'), /alpha-indexed/);
  assert.doesNotMatch(hover('HelixA'), /alpha-hover/);
  assert.equal(api.getDictionaries().colors.HelixA, '#5133aa');
});

test('a direct TSV load keeps the legacy search and tooltip defaults', async () => {
  const { api, filter, hover } = await mount();
  assert.equal(await api.loadFromSources({ tsv: 'sample.tsv' }), true);
  assert.equal(filter('includeInput', 'Omit_me:"alpha-discarded"'), 1);
  const text = hover('HelixA');
  assert.match(text, /PF00001/);
  assert.match(text, /Alpha enzyme/);
  assert.doesNotMatch(text, /alpha-discarded|alpha-hover/);
});

test('Compact hover can expose orientation and domain span selectively', async () => {
  const { api, hover } = await mount(compact);
  const metadata = { searchFields: [], hoverFields: ['@region', '@domain-span'] };
  assert.equal(await api.loadFromSources({ tsv: 'sample.tsv', metadata }), true);
  const text = hover('B');
  assert.match(text, /Orientation Reverse/);
  assert.match(text, /Domain span 1–20 aa/);
  assert.doesNotMatch(text, /Example species|Protein b/);
});
