'use strict';

(async () => {
  const source = document.querySelector('#source');
  const status = document.querySelector('#status');
  const query = document.querySelector('#query');
  const previous = document.querySelector('#previous');
  const next = document.querySelector('#next');
  const head = document.querySelector('thead tr');
  const body = document.querySelector('tbody');
  const pageSize = 50;
  try {
    const response = await fetch(source.href);
    if (!response.ok) throw new Error(`File request returned ${response.status}.`);
    const { headers, rows } = await EvoTable.read(response, EvoTable.format(source.href));
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const numericCell = value => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) && Number.isFinite(Number(value));
    const numeric = headers.map((_, i) => rows.every(row => !row[i].trim() || numericCell(row[i])));
    let column = -1;
    let ascending = true;
    let visible = rows;
    let page = 0;

    function renderPage() {
      const start = page * pageSize;
      const fragment = document.createDocumentFragment();
      for (const row of visible.slice(start, start + pageSize)) {
        const tr = document.createElement('tr');
        for (const value of row) tr.insertCell().textContent = value;
        fragment.append(tr);
      }
      body.replaceChildren(fragment);
      status.textContent = visible.length
        ? `Rows ${start + 1}–${Math.min(start + pageSize, visible.length)} of ${visible.length} (${rows.length} total).`
        : rows.length ? 'No matching rows.' : 'This table has no data rows.';
      previous.disabled = page === 0;
      next.disabled = start + pageSize >= visible.length;
    }

    function update() {
      const term = query.value.trim().toLowerCase();
      visible = rows.filter(row => !term || row.some(value => value.toLowerCase().includes(term)));
      if (column >= 0) {
        visible.sort((a, b) => {
          const x = a[column].trim(), y = b[column].trim();
          if (!x || !y) return Number(!x) - Number(!y);
          const order = numeric[column] ? Number(x) - Number(y) : collator.compare(x, y);
          return ascending ? order : -order;
        });
      }
      page = 0;
      renderPage();
    }

    headers.forEach((label, i) => {
      const th = document.createElement('th');
      th.scope = 'col';
      const button = document.createElement('button');
      button.textContent = label;
      button.addEventListener('click', () => {
        if (column >= 0) head.cells[column].removeAttribute('aria-sort');
        ascending = column !== i || !ascending;
        column = i;
        th.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');
        update();
      });
      th.append(button);
      head.append(th);
    });
    query.disabled = false;
    query.addEventListener('input', update);
    previous.addEventListener('click', () => { page--; renderPage(); });
    next.addEventListener('click', () => { page++; renderPage(); });
    renderPage();
  } catch (error) {
    status.textContent = `Could not open the table. ${error.message} You can download the original file above.`;
  }
})();
