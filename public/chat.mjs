import { chatRoutesFit, prepareChatPlan } from './chat-plan.mjs';
import { distanceMetres } from './location.mjs';
import { todayActivities } from './trip.mjs';
import { protectedStop } from './replan.mjs';
import { companionSlot, icon, mascot, placeArt } from './ui.mjs';

async function readEvents(response, onEvent) {
  if (!response.ok) throw new Error((await response.json()).error);
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) if (line) onEvent(JSON.parse(line));
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

const maxAudioBytes = 4 * 1024 * 1024;
const voiceStorageKey = 'detour-voice-enabled';
const extensionMime = {
  wav: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/m4a', mp4: 'audio/m4a',
  ogg: 'audio/ogg', opus: 'audio/opus', webm: 'audio/webm', flac: 'audio/flac',
  aac: 'audio/aac', aif: 'audio/aiff', aiff: 'audio/aiff',
};

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read the audio clip.'));
    reader.readAsDataURL(blob);
  });
}

function formatDuration(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return mins + ':' + String(secs).padStart(2, '0');
}

function audioMimeFor(file) {
  const raw = String(file?.type || '').split(';')[0].trim().toLowerCase();
  if (raw.startsWith('audio/')) return raw;
  const ext = String(file?.name || '').split('.').pop()?.toLowerCase();
  return extensionMime[ext] || '';
}

function speechSummary(result) {
  const base = String(result?.message || '').trim();
  if (!base) return '';
  if (result?.proposal?.changes?.length && !/apply|review|plan below/i.test(base)) {
    return (base + ' You can review and apply the updated plan below.').slice(0, 560);
  }
  return base.slice(0, 560);
}

export function createChat({ getTrip, getPosition, getRisk, escape, post, apply, openPlans, demo, retryLocation, onActivityChange }) {
  const turns = [];
  let requesting;
  let verifying;
  let draft = '';
  let renderedContext;
  let voiceEnabled = true;
  try {
    const saved = sessionStorage.getItem(voiceStorageKey);
    if (saved === 'false') voiceEnabled = false;
  } catch { /* Voice preference stays in memory. */ }
  let audioFeedback = '';
  let recorder = null;
  let recordStream = null;
  let recordChunks = [];
  let recordSeconds = 0;
  let recordTimer = null;
  let recordCancelled = false;
  let activeAudio = null;
  let speakingTurn = null;
  let ttsController = null;
  const source = '<span class="maps-source" translate="no">Google Maps</span>';

  function context() {
    const trip = getTrip();
    const { current, next, local } = todayActivities(trip);
    const position = trip.date === local.date ? getPosition() : null;
    const risk = trip.date === local.date ? getRisk(local) : null;
    return `<div class="between"><strong>${escape(trip.city)} · ${trip.date}</strong>${trip.date === local.date ? '<time>' + local.time + '</time>' : ''}</div>
      <p class="hint">${position ? 'Browser location available' : 'Browser location unavailable'}${demo ? ' · Demo context' : ''}</p>
      ${position || trip.date !== local.date ? '' : '<button class="secondary" type="button" data-chat-action="location">Use my location</button>'}
      ${current ? '<p>Now · ' + escape(current.title) + '</p>' : ''}
      ${next ? '<p>Next · ' + escape(next.title) + ' · ' + next.start + '</p>' : ''}
      ${risk ? '<div class="between"><p>' + escape(risk.anchor.title) + ' may be at risk.</p>'
      + '<button type="button" class="secondary" data-action="today">Review on Today</button></div>' : ''}`;
  }

  function mapsLink(place) {
    const url = new URL('https://www.google.com/maps/search/');
    url.search = new URLSearchParams({ api: '1', query: place.name || place.address, query_place_id: place.id });
    return escape(url.href);
  }

  function attribution(item) {
    let uri;
    try { uri = new URL(item.uri); } catch { /* Provider names can be shown without a link. */ }
    const label = escape(item.provider);
    return uri?.protocol === 'https:' ? `<a href="${escape(uri.href)}" target="_blank" rel="noopener noreferrer">${label}</a>` : label;
  }

  function sources(turn) {
    const places = turn.result?.sources ?? [];
    const legs = turn.evidence ?? turn.result?.evidence ?? [];
    if (!places.length && !legs.length) return '';
    return `<details class="chat-evidence card"><summary>Places and walking evidence</summary>
      ${places.length ? '<ul>' + places.map(place => `<li><a href="${mapsLink(place)}" target="_blank" rel="noopener noreferrer">${escape(place.name)}</a>
        ${place.address ? ' · ' + escape(place.address) : ''}
        ${place.attributions?.length ? '<small>' + place.attributions.map(attribution).join(', ') + '</small>' : ''}</li>`).join('') + '</ul>' : ''}
      ${legs.length ? '<ul>' + legs.map(leg => '<li>' + escape(leg.label) + ' · ' + (leg.source === 'google-maps'
    ? Math.ceil(leg.seconds / 60) + ' min walking + 10 min buffer' : leg.source === 'same-place' ? 'Same location' : 'Unavailable') + '</li>').join('') + '</ul>' : ''}
      ${source}</details>`;
  }

  function proposalCard(turn, index) {
    const proposal = turn.result?.proposal;
    if (!proposal) return '';
    const stale = proposal.baseRevision !== getTrip().revision;
    const state = stale && !turn.closed ? 'Plans changed. Ask Detour for an updated proposal.' : turn.status;
    if (turn.applied) return `<section class="card stack chat-applied" aria-label="Applied itinerary change">
      <span class="success-icon">${icon('check')}</span>
      <h3>Plan updated!</h3><p role="status">${escape(state)}</p>
      <button type="button" class="secondary" data-chat-action="plans" data-turn="${index}">View updated plan</button>
    </section>`;
    return `<section class="card stack chat-proposal" aria-label="Suggested itinerary changes">
      <h3>Proposed changes</h3><p class="hint">${turn.date}</p>
      ${proposal.changes.map(change => {
        const original = turn.original.get(change.id);
        return `<div class="chat-change">
          ${icon('check')}
          <div>
          <p><strong>${change.kind === 'add' ? 'Add ' : 'Move '}${escape(original?.title ?? change.title)}</strong></p>
          <p>${original ? escape(original.start + '–' + original.end) + ' → ' : ''}${escape(change.start + '–' + change.end)}</p>
          <p class="hint">${escape(change.reason)}</p>
          </div>
        </div>`;
      }).join('')}
      ${proposal.tradeOff ? '<p class="hint">Trade-off · ' + escape(proposal.tradeOff) + '</p>' : ''}
      ${turn.protected.length ? `<p class="hint with-icon">${icon('lock')} <span>Protected · ${turn.protected.map(stop => escape(stop.title + (stop.start ? ' ' + stop.start : ''))).join(', ')}</span></p>` : ''}
      ${state ? '<p role="status">' + escape(state) + '</p>' : ''}
      ${!turn.closed ? `<div class="actions">
        ${stale ? '' : `<button type="button" class="primary" data-chat-action="accept" data-turn="${index}" ${verifying ? 'disabled' : ''}>Apply to my plan</button>`}
        <button type="button" class="secondary" data-chat-action="dismiss" data-turn="${index}" ${verifying === turn ? 'disabled' : ''}>Keep my plan</button>
      </div>` : ''}
    </section>`;
  }

  function recommendations(turn) {
    return (turn.result?.sources ?? []).map(place => `<div class="card recommendation">
      ${placeArt(place.name, getTrip().city, place.photoName)}
      <div><a href="${mapsLink(place)}" target="_blank" rel="noopener noreferrer">${escape(place.name)}</a>
      ${place.address ? '<p class="hint">' + escape(place.address) + '</p>' : ''}
      ${place.attributions?.length ? '<small>' + place.attributions.map(attribution).join(', ') + '</small>' : ''}
      <p class="hint">${source}</p></div>
    </div>`).join('');
  }

  function userBubble(turn) {
    if (!turn.audioInput) {
      return `<p class="chat-message user-message">${escape(turn.question)}</p>`;
    }
    const heard = turn.heard;
    if (!heard) {
      return `<div class="chat-message user-message audio-turn-bubble">
        <span class="audio-chip">${icon('mic')} Talk to DT</span>
        <p>${escape(turn.audioInput.label || 'Listening to audio…')}</p>
      </div>`;
    }
    const isAnnouncement = heard.kind === 'announcement';
    const isUnclear = heard.kind === 'unclear';
    const badge = isUnclear ? 'Audio unclear'
      : isAnnouncement ? `Announcement${heard.language && heard.language !== 'Unknown' ? ' · ' + heard.language : ''}`
      : `Voice${heard.language && heard.language !== 'Unknown' ? ' · ' + heard.language : ''}`;
    const primary = heard.transcript || heard.summary || 'Audio clip';
    const secondary = heard.translation && heard.translation.toLowerCase() !== primary.toLowerCase()
      ? heard.translation
      : (isAnnouncement && heard.summary && heard.summary.toLowerCase() !== primary.toLowerCase() ? heard.summary : '');
    return `<div class="chat-message user-message audio-turn-bubble">
      <span class="audio-chip">${icon(isAnnouncement ? 'volume' : 'mic')} ${escape(badge)}</span>
      <p>${escape(primary)}</p>
      ${secondary ? `<p class="audio-translation">${escape(secondary)}</p>` : ''}
    </div>`;
  }

  function voiceBar(turn, index) {
    if (!turn.result?.message) return '';
    const isPlaying = speakingTurn === turn;
    const isLoading = turn.ttsLoading;
    return `<div class="voice-controls">
      ${isLoading ? '<span class="hint with-icon"><span class="spinner" aria-hidden="true"></span> Preparing DT voice…</span>'
        : isPlaying ? `<button type="button" class="secondary voice-pill" data-chat-action="stop-audio" data-turn="${index}">${icon('stop')} Stop speaking</button>`
        : `<button type="button" class="plain voice-pill" data-chat-action="play-audio" data-turn="${index}">${icon('volume')} ${turn.ttsUrl ? 'Replay DT' : 'Listen'}</button>`}
      ${turn.ttsStatus ? `<span class="hint">${escape(turn.ttsStatus)}</span>` : ''}
    </div>`;
  }

  function messages() {
    return turns.map((turn, index) => `<section class="stack chat-turn">
      ${userBubble(turn)}
      ${turn.tasks.size ? `<section class="card tool-card" aria-label="Agent activity">
        <ul class="chat-tasks">${[...turn.tasks.values()].map(task => `<li>
          ${icon(/walk|route/i.test(task.label) ? 'route' : /listen|audio/i.test(task.label) ? 'mic' : 'search')}
          <span>${escape(task.label)}</span>
          <small class="tool-state ${task.status === 'done' ? 'done' : ''}">
            ${task.status === 'running' ? '<span class="spinner" aria-hidden="true"></span>' : task.status === 'done' ? icon('check') : ''}
            ${({ running: 'In progress', done: 'Done', unavailable: 'Unavailable' }[task.status] || 'Stopped')}
          </small>
        </li>`).join('')}</ul>
      </section>` : ''}
      ${turn.result?.message ? `<div class="assistant-reply">
        <p class="chat-message assistant-message">${escape(turn.result.message)}</p>
        ${voiceBar(turn, index)}
      </div>` : ''}
      ${turn.error ? '<p class="chat-message error" role="alert">' + escape(turn.error) + '</p>' : ''}
      ${recommendations(turn)}
      ${proposalCard(turn, index)}
      ${sources(turn)}
    </section>`).join('');
  }

  function recordingBanner() {
    if (!recorder && !audioFeedback) return '';
    if (recorder) {
      return `<div class="recording-bar" role="status" aria-live="polite">
        <span class="recording-dot" aria-hidden="true"></span>
        <span>Recording ${formatDuration(recordSeconds)} · Speak or capture an announcement</span>
        <button type="button" class="plain" data-chat-action="cancel-record">Cancel</button>
      </div>`;
    }
    return `<p class="audio-feedback hint" role="status">${escape(audioFeedback)}</p>`;
  }

  function refresh() {
    onActivityChange?.();
    const list = document.querySelector('#chat-turns');
    if (!list) return;
    const nearEnd = document.documentElement.scrollHeight - window.scrollY - window.innerHeight < 160;
    list.innerHTML = messages();
    document.querySelector('.chat-welcome').hidden = turns.length > 0;
    const voiceToggle = document.querySelector('[data-chat-action="toggle-voice"]');
    if (voiceToggle) {
      voiceToggle.setAttribute('aria-pressed', String(voiceEnabled));
      voiceToggle.innerHTML = `${icon(voiceEnabled ? 'volume' : 'mute')} <span>${voiceEnabled ? 'Voice on' : 'Voice off'}</span>`;
    }
    const globalStop = document.querySelector('[data-chat-action="stop-audio-global"]');
    if (globalStop) globalStop.hidden = !speakingTurn;
    const banner = document.querySelector('#chat-audio-banner');
    if (banner) banner.innerHTML = recordingBanner();
    const send = document.querySelector('#chat-form button[type="submit"]');
    if (send) {
      send.disabled = Boolean(requesting || recorder);
      send.setAttribute('aria-label', requesting ? 'Checking your request' : 'Send message');
      send.innerHTML = requesting ? '<span class="spinner" aria-hidden="true"></span>' : icon('send');
    }
    const mic = document.querySelector('[data-chat-action="record"]');
    if (mic) {
      mic.disabled = Boolean(requesting);
      mic.classList.toggle('recording', Boolean(recorder));
      mic.setAttribute('aria-pressed', String(Boolean(recorder)));
      mic.setAttribute('aria-label', recorder ? 'Stop recording and send to DT' : 'Talk to DT with microphone');
      mic.innerHTML = recorder ? icon('stop') : icon('mic');
    }
    const upload = document.querySelector('[data-chat-action="upload-audio"]');
    if (upload) upload.disabled = Boolean(requesting || recorder);
    if (nearEnd && turns.length) document.querySelector('#chat-end').scrollIntoView({ block: 'end' });
  }

  function refreshContext() {
    const element = document.querySelector('#chat-context');
    if (!element) return;
    const content = context();
    if (renderedContext !== content) {
      renderedContext = content;
      element.innerHTML = content;
    }
  }

  function page() {
    renderedContext = context();
    return `<section class="intro assistant-label chat-heading">
        ${companionSlot}
        <div class="chat-heading-copy"><h1>Detour AI</h1><p>Planning for ${getTrip().date}</p></div>
        <div class="voice-header-actions">
          <button type="button" class="secondary voice-toggle" data-chat-action="stop-audio-global" ${speakingTurn ? '' : 'hidden'}>${icon('stop')} <span>Stop</span></button>
          <button type="button" class="secondary voice-toggle" data-chat-action="toggle-voice" aria-pressed="${voiceEnabled}">
            ${icon(voiceEnabled ? 'volume' : 'mute')} <span>${voiceEnabled ? 'Voice on' : 'Voice off'}</span>
          </button>
        </div>
      </section>
      <div class="stack chat-layout">
        <details class="card chat-context" ${getRisk(todayActivities(getTrip()).local) ? 'open' : ''}>
          <summary>Trip context and preferences</summary>
          <section id="chat-context" class="stack" aria-label="Current trip context">${renderedContext}</section>
          <details class="chat-preferences">
          <summary>Trip preferences</summary>
          <form id="chat-preferences" class="stack">
            <label>Preferences for this trip<textarea name="preferences" rows="2" maxlength="500">${escape(getTrip().preferences)}</textarea></label>
            <div><button type="submit" class="secondary">Save preferences</button></div>
          </form>
          </details>
        </details>
        <section class="chat-welcome" ${turns.length ? 'hidden' : ''}>
          ${mascot()}<h2>Talk to DT!</h2>
          <p>Type a message, tap the mic to speak to DT, or upload a real-world announcement in any language.</p>
        </section>
        <div class="stack" id="chat-turns" aria-live="polite">${messages()}</div>
        <div id="chat-end"></div>
        <div id="chat-composer-wrap">
          <div id="chat-audio-banner">${recordingBanner()}</div>
          <form id="chat-form">
            <input type="file" id="chat-audio-file" class="sr-only" accept="audio/*,.wav,.mp3,.m4a,.ogg,.webm,.flac,.aac" aria-label="Upload audio clip">
            <button type="button" class="secondary icon-button ${recorder ? 'recording' : ''}" data-chat-action="record"
              aria-pressed="${Boolean(recorder)}" aria-label="${recorder ? 'Stop recording and send to DT' : 'Talk to DT with microphone'}" ${requesting ? 'disabled' : ''}>
              ${recorder ? icon('stop') : icon('mic')}
            </button>
            <button type="button" class="secondary icon-button" data-chat-action="upload-audio"
              aria-label="Upload audio recording or announcement" ${requesting || recorder ? 'disabled' : ''}>
              ${icon('upload')}
            </button>
            <label><span class="sr-only">Ask Detour</span><textarea name="message" maxlength="1000" rows="1" required placeholder="Ask or talk to DT…">${escape(draft)}</textarea></label>
            <button type="submit" class="primary icon-button" aria-label="${requesting ? 'Checking your request' : 'Send message'}" ${requesting || recorder ? 'disabled' : ''}>
              ${requesting ? '<span class="spinner" aria-hidden="true"></span>' : icon('send')}</button>
          </form>
        </div>
      </div>`;
  }

  function payload(trip = getTrip()) {
    const { local } = todayActivities(trip);
    const position = trip.date === local.date ? getPosition() : null;
    return { trip, local, position: position
      ? { latitude: position.latitude, longitude: position.longitude } : null };
  }

  function recentHistory(date) {
    return turns.filter(turn => turn.date === date).flatMap(turn => {
      const userText = turn.heard?.translation || turn.heard?.transcript || turn.heard?.summary || turn.question;
      return [
        ...(userText ? [{ speaker: 'traveller', text: userText }] : []),
        ...(turn.result?.message ? [{ speaker: 'assistant', text: turn.result.message }] : []),
      ];
    }).slice(-6);
  }

  function stopPlayback() {
    ttsController?.abort();
    ttsController = null;
    if (activeAudio) {
      activeAudio.pause();
      activeAudio.currentTime = 0;
      activeAudio = null;
    }
    if (speakingTurn) {
      speakingTurn = null;
      refresh();
    }
  }

  async function playUrl(turn, url) {
    stopPlayback();
    const audio = new Audio(url);
    activeAudio = audio;
    speakingTurn = turn;
    turn.ttsStatus = '';
    refresh();
    audio.onended = () => {
      if (activeAudio === audio) {
        activeAudio = null;
        speakingTurn = null;
        refresh();
      }
    };
    audio.onerror = () => {
      if (activeAudio === audio) {
        activeAudio = null;
        speakingTurn = null;
        turn.ttsStatus = 'Could not play audio.';
        refresh();
      }
    };
    try {
      await audio.play();
    } catch {
      if (activeAudio === audio) {
        activeAudio = null;
        speakingTurn = null;
        turn.ttsStatus = 'Tap Replay DT to hear the voice response.';
        refresh();
      }
    }
  }

  async function speakTurn(turn) {
    const text = speechSummary(turn.result);
    if (!text) return;
    if (turn.ttsUrl) {
      await playUrl(turn, turn.ttsUrl);
      return;
    }
    stopPlayback();
    const controller = new AbortController();
    ttsController = controller;
    turn.ttsLoading = true;
    turn.ttsStatus = '';
    refresh();
    try {
      const result = await post('/api/tts', { text }, controller.signal);
      if (controller.signal.aborted) return;
      const bytes = Uint8Array.from(atob(result.data), char => char.charCodeAt(0));
      const blob = new Blob([bytes], { type: result.mimeType || 'audio/wav' });
      turn.ttsUrl = URL.createObjectURL(blob);
      turn.ttsLoading = false;
      await playUrl(turn, turn.ttsUrl);
    } catch (error) {
      turn.ttsLoading = false;
      if (error.name !== 'AbortError') turn.ttsStatus = 'Voice reply unavailable.';
      refresh();
    } finally {
      if (ttsController === controller) ttsController = null;
    }
  }

  function cleanupRecorder() {
    clearInterval(recordTimer);
    recordTimer = null;
    recordStream?.getTracks().forEach(track => track.stop());
    recordStream = null;
    recorder = null;
    recordChunks = [];
    recordSeconds = 0;
  }

  async function startRecording() {
    if (requesting || recorder) return;
    audioFeedback = '';
    stopPlayback();
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      audioFeedback = 'Microphone recording is unavailable in this browser. Upload an audio clip instead.';
      refresh();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']
        .find(type => MediaRecorder.isTypeSupported?.(type));
      const mediaRecorder = preferred ? new MediaRecorder(stream, { mimeType: preferred }) : new MediaRecorder(stream);
      recordStream = stream;
      recorder = mediaRecorder;
      recordChunks = [];
      recordSeconds = 0;
      recordCancelled = false;
      mediaRecorder.ondataavailable = event => {
        if (event.data?.size) recordChunks.push(event.data);
      };
      mediaRecorder.onstop = () => {
        const cancelled = recordCancelled;
        const chunks = recordChunks.slice();
        const mimeType = mediaRecorder.mimeType || preferred || 'audio/webm';
        cleanupRecorder();
        refresh();
        if (cancelled) return;
        const blob = new Blob(chunks, { type: mimeType });
        if (!blob.size) {
          audioFeedback = 'No audio was captured. Try speaking again or upload an audio clip.';
          refresh();
          return;
        }
        void submitAudio(blob, 'Voice recording');
      };
      mediaRecorder.start();
      recordTimer = setInterval(() => {
        recordSeconds++;
        if (recordSeconds >= 90) mediaRecorder.stop();
        else refresh();
      }, 1000);
      refresh();
    } catch {
      cleanupRecorder();
      audioFeedback = 'Microphone permission was denied or unavailable. You can upload an audio clip instead.';
      refresh();
    }
  }

  function stopRecording(cancel = false) {
    if (!recorder) return;
    recordCancelled = cancel;
    if (recorder.state !== 'inactive') recorder.stop();
    else { cleanupRecorder(); refresh(); }
  }

  async function submitAudio(blob, label) {
    if (requesting) return;
    audioFeedback = '';
    if (blob.size > maxAudioBytes) {
      audioFeedback = 'Choose an audio clip under 4 MB.';
      refresh();
      return;
    }
    const mimeType = audioMimeFor(blob);
    if (!mimeType) {
      audioFeedback = 'Unsupported audio format. Try WebM, WAV, MP3, M4A, OGG, FLAC or AAC.';
      refresh();
      return;
    }
    stopPlayback();
    const trip = getTrip();
    const history = recentHistory(trip.date);
    const turn = {
      question: label || 'Audio clip',
      audioInput: { label: label || 'Audio clip' },
      date: trip.date,
      tasks: new Map(),
      original: new Map(trip.activities.map(stop => [stop.id, stop])),
      protected: trip.activities.filter(stop => !stop.done && protectedStop(stop)),
    };
    if (turns.length === 12) {
      const removed = turns.shift();
      if (removed?.ttsUrl) URL.revokeObjectURL(removed.ttsUrl);
    }
    turns.push(turn);
    const controller = new AbortController();
    requesting = controller;
    refresh();
    try {
      const data = await blobToBase64(blob);
      const response = await fetch('/api/chat/audio', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ ...payload(trip), audio: { mimeType, data }, history }),
      });
      await readEvents(response, event => {
        if (event.type === 'progress') turn.tasks.set(event.id, event);
        if (event.type === 'audio') turn.heard = event.audio;
        if (event.type === 'result') {
          turn.result = event.result;
          if (event.result?.audio) turn.heard = event.result.audio;
        }
        if (event.type === 'error') turn.error = event.message;
        refresh();
      });
      if (!turn.result && !turn.error) turn.error = 'Detour was interrupted. Try again.';
    } catch (error) {
      turn.error = error.name === 'AbortError' ? 'Detour was interrupted. Try again.' : error.message;
    } finally {
      for (const task of turn.tasks.values()) if (task.status === 'running') task.status = 'stopped';
      if (requesting === controller) requesting = null;
      refresh();
    }
    if (voiceEnabled && turn.result?.message && !turn.error) {
      void speakTurn(turn);
    }
  }

  function submitAudioFile(file) {
    if (!file) return;
    void submitAudio(file, file.name);
  }

  async function submit(form) {
    const question = form.elements.message.value.trim();
    if (requesting || recorder || !question) return;
    audioFeedback = '';
    stopPlayback();
    const trip = getTrip();
    const history = recentHistory(trip.date);
    const turn = { question, date: trip.date, tasks: new Map(), original: new Map(trip.activities.map(stop => [stop.id, stop])),
      protected: trip.activities.filter(stop => !stop.done && protectedStop(stop)) };
    if (turns.length === 12) {
      const removed = turns.shift();
      if (removed?.ttsUrl) URL.revokeObjectURL(removed.ttsUrl);
    }
    turns.push(turn);
    const controller = new AbortController();
    requesting = controller;
    form.elements.message.value = draft = '';
    refresh();
    try {
      const response = await fetch('/api/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ ...payload(trip), message: question, history }),
      });
      await readEvents(response, event => {
        if (event.type === 'progress') turn.tasks.set(event.id, event);
        if (event.type === 'result') turn.result = event.result;
        if (event.type === 'error') turn.error = event.message;
        refresh();
      });
      if (!turn.result && !turn.error) turn.error = 'Detour was interrupted. Ask again to retry.';
    } catch (error) {
      turn.error = error.name === 'AbortError' ? 'Detour was interrupted. Ask again to retry.' : error.message;
    } finally {
      for (const task of turn.tasks.values()) if (task.status === 'running') task.status = 'stopped';
      if (requesting === controller) requesting = null;
      refresh();
    }
  }

  async function accept(turn) {
    const proposal = turn.result?.proposal;
    if (verifying || turn.closed || proposal?.baseRevision !== getTrip().revision) return;
    const input = payload(getTrip(turn.date));
    const controller = new AbortController();
    turn.controller = controller;
    verifying = turn;
    turn.status = 'Rechecking walking times…';
    refresh();
    try {
      const result = await post('/api/chat/verify', { ...input, proposal }, controller.signal);
      const current = payload(getTrip(turn.date));
      const plan = prepareChatPlan(current.trip, current.local, proposal);
      const locationChanged = input.position ? !current.position || distanceMetres(input.position, current.position) >= 100
        : Boolean(current.position);
      turn.evidence = result.evidence;
      if (result.status === 'verified' && !controller.signal.aborted && !document.hidden && !locationChanged
        && chatRoutesFit(plan, result.evidence) && apply(plan.activities, proposal.baseRevision, turn.date)) {
        turn.status = 'Changes applied for ' + turn.date + '.';
        turn.applied = true;
        turn.closed = true;
      } else turn.status = result.message || plan.error || 'Your location, view, or schedule changed. Check again before applying.';
    } catch (error) {
      turn.status = error.name === 'AbortError' ? 'Verification stopped. You can retry.' : error.message;
    } finally {
      verifying = null;
      refresh();
    }
  }

  function action(button) {
    const kind = button.dataset.chatAction;
    if (kind === 'location') { retryLocation(); return; }
    if (kind === 'toggle-voice') {
      voiceEnabled = !voiceEnabled;
      try { sessionStorage.setItem(voiceStorageKey, String(voiceEnabled)); } catch { /* Ignore storage errors. */ }
      if (!voiceEnabled) stopPlayback();
      refresh();
      return;
    }
    if (kind === 'stop-audio-global' || kind === 'stop-audio') { stopPlayback(); return; }
    if (kind === 'record') {
      if (recorder) stopRecording(false);
      else void startRecording();
      return;
    }
    if (kind === 'cancel-record') { stopRecording(true); return; }
    if (kind === 'upload-audio') {
      document.querySelector('#chat-audio-file')?.click();
      return;
    }
    const turn = turns[Number(button.dataset.turn)];
    if (!turn) return;
    if (kind === 'play-audio') { void speakTurn(turn); return; }
    if (kind === 'plans') openPlans(turn.date);
    if (kind === 'accept') void accept(turn);
    if (kind === 'dismiss') {
      turn.closed = true;
      turn.status = 'Proposal dismissed.';
      refresh();
    }
  }

  function pause() {
    requesting?.abort();
    verifying?.controller.abort();
    stopRecording(true);
    stopPlayback();
  }

  return { page, submit, submitAudioFile, action, refresh, refreshContext, pause,
    isBusy: () => Boolean(requesting || verifying || recorder),
    draft: value => { draft = value; },
    reset() {
      pause();
      for (const turn of turns) if (turn.ttsUrl) URL.revokeObjectURL(turn.ttsUrl);
      turns.length = 0;
      draft = '';
      audioFeedback = '';
    } };
}
