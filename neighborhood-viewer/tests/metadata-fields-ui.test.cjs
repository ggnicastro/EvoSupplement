const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '../editor/metadata-fields.js'), 'utf8');
const schema = fields => ({
  searchFields: fields.map(id => ({ id, label: id })),
  hoverFields: fields.map(id => ({ id, label: id })),
  defaultHoverFields: ['product']
});

class Element {
  constructor() { this.children = []; this.handlers = {}; }
  addEventListener(event, callback) { this.handlers[event] = callback; }
  replaceChildren() { this.children = []; }
  appendChild(child) { this.children.push(child); }
  append(...children) { this.children.push(...children); }
}

function setup(storage = new Map()) {
  const elements = Object.fromEntries([
    'applyMetadata', 'metadataStatus', 'metadataControls',
    'searchFieldsList', 'searchFieldsCount', 'searchFieldsDefault', 'searchFieldsClear',
    'hoverFieldsList', 'hoverFieldsCount', 'hoverFieldsDefault', 'hoverFieldsClear'
  ].map(key => [key, new Element()]));
  const window = { localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) } };
  vm.runInNewContext(source, { window, document: { createElement: () => new Element() } });
  const applied = [];
  const inspected = [];
  const fields = window.NeighborhoodMetadataFields.create({
    inspectInput(line, { format }) { inspected.push({ line, format }); return schema(line.split('\t')); },
    updateMetadata(metadata) { applied.push(JSON.parse(JSON.stringify(metadata))); return true; }
  }, elements);
  const current = () => JSON.parse(JSON.stringify(fields.current()));
  const checkbox = (group, id) => elements[`${group}FieldsList`].children.find(label => label.children[1].textContent === id)?.children[0];
  const select = (group, id, checked) => {
    const input = checkbox(group, id);
    input.checked = checked;
    input.handlers.change();
  };
  return { fields, elements, current, checkbox, select, applied, inspected, storage };
}

test('search and hover selections are independent, saved and applied only to the loaded file', async () => {
  const editor = setup();
  const full = new Blob(['product\tpfam\tcustom\n']);
  const subset = new Blob(['product\tpfam\n']);
  await editor.fields.inspect(full, 'standard');
  assert.equal(editor.checkbox('search', 'custom').checked, true);
  assert.equal(editor.checkbox('hover', 'custom').checked, false);
  editor.fields.rememberLoaded(full, 'standard', editor.current());
  editor.select('search', 'custom', false);
  editor.select('hover', 'custom', true);
  assert.deepEqual(editor.current(), { searchFields: ['pfam', 'product'], hoverFields: ['custom', 'product'] });
  assert.equal(editor.elements.applyMetadata.disabled, false);
  await editor.elements.applyMetadata.handlers.click();
  assert.deepEqual(editor.applied, [editor.current()]);
  assert.equal(editor.elements.applyMetadata.disabled, true);

  await editor.fields.inspect(subset, 'standard');
  assert.equal(editor.elements.applyMetadata.hidden, true);
  editor.select('hover', 'pfam', true);
  const reopened = setup(editor.storage);
  await reopened.fields.inspect(full, 'auto');
  assert.equal(reopened.checkbox('search', 'custom').checked, false);
  assert.equal(reopened.checkbox('hover', 'custom').checked, true);
  assert.equal(reopened.checkbox('hover', 'pfam').checked, true);
  reopened.elements.searchFieldsClear.handlers.click();
  assert.deepEqual(reopened.current().searchFields, []);
  reopened.elements.searchFieldsDefault.handlers.click();
  assert.equal(reopened.current().searchFields, null);
  assert.equal(reopened.checkbox('search', 'custom').checked, true);
});

test('field inspection reads the first complete line and ignores results from a previous file', async () => {
  const editor = setup();
  const header = '\r\nproduct\tpfam\r\n';
  const input = new Blob([header, 'many rows\n'.repeat(6000)]);
  let requested = 0;
  const tracked = { size: input.size, slice(start, end) { requested += end - start; return input.slice(start, end); } };
  await editor.fields.inspect(tracked, 'auto');
  assert.ok(requested < input.size);
  assert.deepEqual(editor.inspected, [{ line: 'product\tpfam', format: 'auto' }]);

  let resolveOld;
  const delayed = { size: 3, slice: () => ({ text: () => new Promise(resolve => { resolveOld = resolve; }) }) };
  const obsolete = editor.fields.inspect(delayed, 'standard');
  await editor.fields.inspect(new Blob(['product\tlineage']), 'compact');
  resolveOld('old');
  await obsolete;
  assert.deepEqual(editor.inspected.at(-1), { line: 'product\tlineage', format: 'compact' });
  assert.equal(editor.checkbox('search', 'lineage').checked, true);
  await editor.fields.inspect(null, 'auto');
  assert.equal(editor.elements.metadataControls.hidden, true);
});
