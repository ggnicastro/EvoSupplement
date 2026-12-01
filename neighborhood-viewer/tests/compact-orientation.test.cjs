const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const window = {};
runInNewContext(readFileSync(join(__dirname, '../shared/neighborhood-viewer.js'), 'utf8'), { window });

const details = 'q__1..20&A*;b__1..20&B;c__1..20&C';
for (const [architecture, strands] of [
  ['A*-><-B<-C', '+--'],
  ['A*<-->B->C', '-++'],
  ['A*->||<-B<-C', '+--'],
  ['A*->B->C->', '+++']
]) {
  test(`compact orientation for ${architecture}`, () => {
    const parsed = window.NeighborhoodViewer.parseInput(`q\t${architecture}\tExample\t${details}`);
    assert.equal(parsed.warnings.length, 0);
    const genes = parsed.entries[0].genes;
    assert.equal(genes.map(gene => gene.pid).join(','), 'q,b,c');
    assert.equal(genes.map(gene => gene.strand).join(''), strands);
    assert.equal(genes.find(gene => gene.query).pid, 'q');
  });
}
