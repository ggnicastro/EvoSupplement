const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../parse.js');
const { parse, read, format } = globalThis.EvoTable;

test('CSV preserves identifiers, escaped quotes, embedded separators, and newlines', () => {
  const text = '\uFEFFID,Note,Count\r\n001,"a, ""b""\nc",\r\n\r\n002,,0';
  assert.deepEqual(parse(text, 'csv'), {
    headers: ['ID', 'Note', 'Count'],
    rows: [['001', 'a, "b"\nc', ''], ['002', '', '0']]
  });
});

test('TSV preserves empty fields and distinguishes a quoted empty row from a blank line', () => {
  assert.deepEqual(parse('ID\tNote\n\t\nA\t"x\ty"', 'tsv').rows, [['', ''], ['A', 'x\ty']]);
  assert.deepEqual(parse('ID\n\n""\n', 'csv').rows, [['']]);
  assert.deepEqual(parse('ID,Count\n', 'csv').rows, []);
});

test('validation identifies uneven records, invalid headers, and invalid quoting', () => {
  assert.throws(() => parse('X,Y\n1\n', 'csv'), /Record 2 has 1 fields/);
  assert.throws(() => parse('X,\n1,2', 'csv'), /header/);
  assert.throws(() => parse('', 'csv'), /header/);
  assert.throws(() => parse('X\n"a', 'csv'), /Unclosed/);
  assert.throws(() => parse('X\n"a"z', 'csv'), /Unexpected/);
});

test('upload requires a supported file extension and UTF-8 input', async () => {
  assert.equal(format('Table S1.TSV'), 'tsv');
  assert.throws(() => format('data.xlsx'), /UTF-8/);
  await assert.rejects(read(new Blob([Uint8Array.of(0xff)]), 'csv'));
});
