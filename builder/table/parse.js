'use strict';

globalThis.EvoTable = (() => {
  function format(filename) {
    const extension = filename.split('.').pop().toLowerCase();
    if (extension === 'csv' || extension === 'tsv') return extension;
    throw new Error('Choose a UTF-8 .csv or .tsv file.');
  }

  function parse(text, extension) {
    const delimiter = extension === 'tsv' ? '\t' : ',';
    const records = [];
    let fields = [];
    let value = '';
    let quoted = false;
    let closed = false;
    let started = false;

    function endField() {
      fields.push(value);
      value = '';
      closed = false;
    }

    function endRecord() {
      if (started) {
        endField();
        const width = records[0]?.length;
        if (width !== undefined && fields.length !== width) {
          throw new Error(`Record ${records.length + 1} has ${fields.length} fields. The header has ${width}.`);
        }
        records.push(fields);
      }
      fields = [];
      started = false;
    }

    text = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch !== '"') value += ch;
        else if (text[i + 1] === '"') { value += '"'; i++; }
        else { quoted = false; closed = true; }
      } else if (ch === '\n' || ch === '\r') {
        endRecord();
        if (ch === '\r' && text[i + 1] === '\n') i++;
      } else {
        started = true;
        if (ch === delimiter) endField();
        else if (ch === '"' && value === '' && !closed) quoted = true;
        else if (closed || ch === '"') throw new Error(`Unexpected character in record ${records.length + 1}. Check field quoting.`);
        else value += ch;
      }
    }
    if (quoted) throw new Error(`Unclosed quoted field in record ${records.length + 1}.`);
    endRecord();
    const [headers, ...rows] = records;
    if (!headers || headers.some(name => !name.trim())) throw new Error('Give every column a header in the first record.');
    return { headers, rows };
  }

  async function read(file, extension) {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    return parse(text, extension);
  }

  return { format, parse, read };
})();
