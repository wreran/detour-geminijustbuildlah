const maxUploadBytes = 6 * 1024 * 1024;
const maxFileBytes = 3 * 1024 * 1024;
const maxSessionBytes = 24 * 1024 * 1024;
const types = { ticket: 'Ticket', booking: 'Booking confirmation', other: 'Other document', unreadable: 'AI could not read this file' };

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(new Error('Could not read the selected file. Choose it again.'));
    reader.readAsDataURL(file);
  });
}

export function createDocuments({ getTrip, getDate, post, escape, refresh, demo }) {
  const documents = new Map();
  let loading = false;
  let message = '';
  let skipped = [];

  function openLink(document, label) {
    return `<a class="button-link secondary" href="${escape(document.url)}" target="_blank" rel="noopener noreferrer"
      aria-label="${escape(label + ' · ' + document.name)}">${label}</a>`;
  }

  function forStop(stopId) {
    const files = [...documents.values()].filter(file => file.stopId === stopId);
    return files.map(file => openLink(file, file.kind === 'ticket' ? 'Open ticket'
      : file.kind === 'booking' ? 'Open confirmation' : 'Open document')).join('');
  }

  function suggestedId(file) {
    return file.suggestedRevision === getTrip().revision ? file.suggestion : undefined;
  }

  function item(file, stops, linked) {
    const stop = stops.find(candidate => candidate.id === file.stopId);
    const selected = file.choice ?? suggestedId(file);
    const details = [types[file.kind] || 'Type unconfirmed', file.date, file.time].filter(Boolean).join(' · ');
    return `<article class="document-item stack">
      <div><strong>${escape(file.title || file.name)}</strong>
        ${file.title ? '<p class="hint">' + escape(file.name) + '</p>' : ''}
        <p class="hint">${escape(details)}</p></div>
      ${linked ? '<p>Linked to ' + escape(stop.title + ' · ' + stop.date) + '</p>'
        : `<label>Link to activity<select name="${file.id}">
          <option value="">Keep unlinked</option>
          ${stops.map(activity => `<option value="${escape(activity.id)}" ${selected === activity.id ? 'selected' : ''}>
            ${escape([activity.date, activity.start, activity.title].filter(Boolean).join(' · '))}</option>`).join('')}
        </select></label>`}
      <div class="actions">
        ${openLink(file, 'Open original')}
        ${linked ? `<button type="button" class="plain" data-document-action="unlink" data-document-id="${file.id}">Unlink</button>` : ''}
        <button type="button" class="plain" data-document-action="remove" data-document-id="${file.id}">Remove</button>
      </div>
    </article>`;
  }

  function page() {
    const stops = getTrip().activities;
    const ids = new Set(stops.map(stop => stop.id));
    const all = [...documents.values()];
    const linked = all.filter(file => ids.has(file.stopId));
    const pending = all.filter(file => !ids.has(file.stopId));
    const suggested = pending.filter(file => ids.has(suggestedId(file)));
    const review = pending.filter(file => !ids.has(suggestedId(file)) && file.kind !== 'other');
    const other = pending.filter(file => file.kind === 'other');
    const group = (title, files) => files.length ? `<section class="card stack"><h2>${title}</h2>
      ${files.map(file => item(file, stops, files === linked)).join('')}</section>` : '';
    return `<div class="stack">
      <section class="card stack">
        <h2>Import documents</h2>
        <p class="hint">Choose up to 6 PDF, JPG, or PNG files, or upload one ZIP. Limit 6 MB per upload and 3 MB per document.</p>
        <p class="hint">Detour sends supported files to Gemini to suggest matches. Originals stay available in this tab until you reload or close it. Use sample files in the public demo.</p>
        <form class="stack" id="document-import">
          <label>Ticket files<input name="files" type="file" multiple accept=".zip,.pdf,.jpg,.jpeg,.png,application/zip,application/pdf,image/jpeg,image/png" ${loading ? 'disabled' : ''}></label>
          <div class="actions"><button type="submit" class="primary" ${loading ? 'disabled' : ''}>Organise documents</button>
          ${demo ? `<button type="submit" class="secondary" value="sample" ${loading ? 'disabled' : ''}>Try sample ZIP</button>` : ''}</div>
        </form>
        <p class="hint" role="status">${escape(message)}</p>
        ${skipped.length ? '<details><summary>Skipped files · ' + skipped.length + '</summary><ul>'
          + skipped.map(file => '<li>' + escape(file.name + ' · ' + file.reason) + '</li>').join('') + '</ul></details>' : ''}
      </section>
      ${pending.length ? `<form class="stack" id="document-links">
        ${group('Suggested matches', suggested)}
        ${group('Needs review', review)}
        ${group('Other documents', other)}
        ${stops.length ? '<div><button type="submit" class="primary">Confirm selected links</button></div>' : ''}
      </form>` : ''}
      ${group('Linked documents', linked)}
    </div>`;
  }

  async function importFiles(form, sample) {
    if (loading) return;
    const files = Array.from(form.elements.files.files);
    const archive = files.find(file => /\.zip$/i.test(file.name));
    if (!sample) {
      if (archive && files.length !== 1) {
        message = 'Choose either one ZIP or individual files for each import.';
      } else if (!archive && (!files.length || files.length > 6 || files.some(file => !/\.(pdf|jpe?g|png)$/i.test(file.name)))) {
        message = 'Choose up to 6 PDF, JPG, or PNG files, or one ZIP.';
      } else if (files.reduce((size, file) => size + file.size, 0) > maxUploadBytes) {
        message = 'Choose files up to 6 MB total.';
      } else if (!archive && files.some(file => file.size > maxFileBytes)) {
        message = 'Choose documents up to 3 MB each.';
      } else {
        message = '';
      }
      if (message) {
        refresh();
        return;
      }
    }
    const trip = getTrip();
    const date = getDate();
    const stops = trip.activities.filter(stop => stop.date === date);
    loading = true;
    skipped = [];
    message = sample || archive ? 'Opening the ZIP and checking documents with Gemini…' : 'Checking documents with Gemini…';
    refresh();
    try {
      let upload;
      if (sample) {
        const response = await fetch('/sample-documents.zip');
        if (!response.ok) throw new Error('The sample ZIP is unavailable.');
        upload = { archive: await readFile(await response.blob()) };
      } else if (archive) {
        upload = { archive: await readFile(archive) };
      } else {
        upload = { files: await Promise.all(files.map(async file => ({ name: file.name, data: await readFile(file) }))) };
      }
      const result = await post('/api/documents/import', {
        ...upload,
        stops: stops.map(({ title, place, date, start }) => ({ title, place, date, start })),
      });
      const suggestionsAreCurrent = getTrip().revision === trip.revision;
      skipped = result.skipped;
      let accepted = 0;
      let duplicates = 0;
      let totalSize = [...documents.values()].reduce((size, document) => size + document.size, 0);
      for (const { data, suggestedStop, ...file } of result.files) {
        const previous = documents.get(file.id);
        if (!previous && (documents.size >= 18 || totalSize + file.size > maxSessionBytes)) {
          skipped.push({ name: file.name, reason: 'This tab has reached its document limit' });
          continue;
        }
        const suggestion = suggestionsAreCurrent ? stops[suggestedStop - 1]?.id : undefined;
        const suggestedRevision = trip.revision;
        if (previous) {
          if (!result.analysisUnavailable && file.kind !== 'unreadable') {
            Object.assign(previous, { kind: file.kind, title: file.title, date: file.date, time: file.time, suggestion, suggestedRevision });
          }
          duplicates++;
          continue;
        }
        const bytes = Uint8Array.from(atob(data), char => char.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: file.mimeType }));
        documents.set(file.id, { ...file, url, suggestion, suggestedRevision });
        totalSize += file.size;
        accepted++;
      }
      message = [
        accepted ? `Added ${accepted} ${accepted === 1 ? 'document' : 'documents'}.` : 'No new documents added.',
        duplicates ? `${duplicates} already in this tab.` : '',
        result.analysisUnavailable ? 'Gemini could not analyse these documents. You can link the originals manually or retry the import.'
          : !suggestionsAreCurrent ? 'Plans changed during import. Choose the matching stops manually.' : '',
        skipped.length ? 'See skipped files below.' : '',
      ].filter(Boolean).join(' ');
    } catch (error) {
      message = error.message || 'Could not import these documents. Try again.';
    } finally {
      loading = false;
      refresh();
    }
  }

  function confirm(form) {
    const ids = new Set(getTrip().activities.map(stop => stop.id));
    let count = 0;
    for (const [id, stopId] of new FormData(form)) {
      const file = documents.get(id);
      if (!file || !ids.has(stopId)) continue;
      file.stopId = stopId;
      file.suggestion = undefined;
      file.choice = undefined;
      count++;
    }
    message = count ? `Linked ${count} ${count === 1 ? 'document' : 'documents'}.` : 'Choose an activity for each document you want to link.';
    refresh();
  }

  function action(button) {
    const file = documents.get(button.dataset.documentId);
    if (!file) return;
    if (button.dataset.documentAction === 'remove') {
      URL.revokeObjectURL(file.url);
      documents.delete(file.id);
      message = 'Document removed from this tab.';
    } else {
      file.stopId = undefined;
      message = 'Document unlinked. The original stays in Documents.';
    }
    refresh();
  }

  function choose(select) {
    const file = documents.get(select.name);
    if (file) file.choice = select.value;
  }

  return { page, forStop, importFiles, confirm, action, choose };
}
