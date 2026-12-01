(() => {
  'use strict';

  const STORAGE_KEY = 'evosupplement.neighborhood.metadata.v1';
  const GROUPS = ['searchFields', 'hoverFields'];
  const PROBE_LIMIT = 1024 * 1024;

  function normalizedFields(value) {
    return Array.isArray(value) ? [...new Set(value.filter(id => typeof id === 'string' && id))].sort() : null;
  }

  function readPreferences() {
    try {
      const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
      return { searchFields: normalizedFields(saved?.searchFields), hoverFields: normalizedFields(saved?.hoverFields) };
    } catch {
      return { searchFields: null, hoverFields: null };
    }
  }

  async function firstInputLine(file) {
    const limit = Math.min(PROBE_LIMIT, file.size);
    for (let bytes = Math.min(8192, limit); bytes > 0; bytes = Math.min(bytes * 2, limit)) {
      const lines = (await file.slice(0, bytes).text()).split(/\r\n?|\n/);
      if (bytes < file.size) lines.pop();
      const line = lines.find(value => value.trim());
      if (line) return line;
      if (bytes === limit) break;
    }
    throw new Error('No complete input line found.');
  }

  function create(viewer, elements) {
    const preferences = readPreferences();
    let schema = null;
    let file = null;
    let format = 'auto';
    let inspection = 0;
    let loaded = null;
    let busy = false;
    let applying = false;

    function current() {
      return Object.fromEntries(GROUPS.map(group => [group, preferences[group]?.slice() ?? null]));
    }

    function status(message) {
      if (!elements.metadataStatus) return;
      elements.metadataStatus.textContent = message;
      elements.metadataStatus.hidden = !message;
    }

    function updateApplyButton() {
      const isLoadedFile = loaded && loaded.file === file && loaded.format === format;
      elements.applyMetadata.hidden = !isLoadedFile;
      elements.applyMetadata.disabled = !isLoadedFile || busy || applying || JSON.stringify(current()) === JSON.stringify(loaded.metadata);
    }

    function selectedIds(group) {
      const selected = preferences[group];
      if (selected !== null) return new Set(selected);
      return new Set(group === 'searchFields' ? schema[group].map(field => field.id) : schema.defaultHoverFields);
    }

    function updateCount(group) {
      const selected = selectedIds(group);
      const count = schema[group].filter(field => selected.has(field.id)).length;
      elements[`${group}Count`].textContent = `(${count}/${schema[group].length})`;
    }

    function save(group, value) {
      preferences[group] = normalizedFields(value);
      try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences)); }
      catch { /* The selection still applies in this tab. */ }
      updateCount(group);
      updateApplyButton();
    }

    function renderGroup(group) {
      const list = elements[`${group}List`];
      list.replaceChildren();
      const selected = selectedIds(group);
      for (const field of schema[group]) {
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = selected.has(field.id);
        checkbox.addEventListener('change', () => {
          const ids = selectedIds(group);
          if (checkbox.checked) ids.add(field.id);
          else ids.delete(field.id);
          save(group, [...ids]);
        });
        const name = document.createElement('span');
        name.textContent = field.label;
        label.append(checkbox, name);
        list.appendChild(label);
      }
      if (!schema[group].length) list.textContent = 'No optional fields in this file.';
      updateCount(group);
    }

    async function inspect(nextFile, nextFormat) {
      file = nextFile;
      format = nextFormat;
      const revision = ++inspection;
      schema = null;
      elements.metadataControls.hidden = true;
      updateApplyButton();
      status(nextFile ? 'Reading available fields…' : '');
      if (!nextFile) return;
      try {
        const line = await firstInputLine(nextFile);
        if (revision !== inspection) return;
        schema = viewer.inspectInput(line, { format: nextFormat });
        GROUPS.forEach(renderGroup);
        elements.metadataControls.hidden = false;
        status('');
      } catch {
        if (revision === inspection) status('Could not list fields from the input. Load files to check the input format.');
      }
    }

    for (const group of GROUPS) {
      for (const [action, value] of [['Default', null], ['Clear', []]]) {
        elements[`${group}${action}`].addEventListener('click', () => {
          if (!schema) return;
          save(group, value);
          renderGroup(group);
        });
      }
    }

    elements.applyMetadata.addEventListener('click', async () => {
      if (elements.applyMetadata.disabled || elements.applyMetadata.hidden) return;
      const target = loaded;
      const metadata = current();
      applying = true;
      updateApplyButton();
      try {
        if (!await viewer.updateMetadata(metadata)) throw new Error('Reload the input to apply the selection.');
        target.metadata = metadata;
        if (target.file === file && target.format === format) status('Field selection applied.');
      } catch (error) {
        if (target.file === file && target.format === format) status(error?.message || 'Could not apply the selection.');
      } finally {
        applying = false;
        updateApplyButton();
      }
    });

    return {
      inspect,
      current,
      rememberLoaded(loadedFile, loadedFormat, metadata) {
        loaded = { file: loadedFile, format: loadedFormat, metadata };
        updateApplyButton();
      },
      setBusy(value) {
        busy = value;
        updateApplyButton();
      }
    };
  }

  window.NeighborhoodMetadataFields = { create };
})();
