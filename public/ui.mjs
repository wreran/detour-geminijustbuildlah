import { validPhotoName } from './trip.mjs';

const shapes = {
  today: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5 2 2 5-4"/>',
  plans: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2"/>',
  chat: '<path d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-6 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/><path d="M8 10h.01m4 0h.01m4 0h.01"/>',
  pin: '<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="1.5"/><path d="m3 18 5-4 4 2 4-5 5 5"/>',
  clipboard: '<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="8" y="3" width="8" height="4" rx="1"/><path d="M8 11h8m-8 4h6"/>',
  edit: '<path d="m4 16-1 5 5-1L20 8l-4-4L4 16Zm10-10 4 4"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  back: '<path d="m15 6-6 6 6 6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  lock: '<rect x="6" y="10" width="12" height="10" rx="2"/><path d="M9 10V7a3 3 0 0 1 6 0v3m-3 4v2"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  warning: '<path d="M10.3 4.7a2 2 0 0 1 3.4 0l7 12.3a2 2 0 0 1-1.7 3H5a2 2 0 0 1-1.7-3Z"/><path d="M12 9v4m0 3h.01"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  route: '<circle cx="5" cy="18" r="2"/><circle cx="19" cy="6" r="2"/><path d="M7 18h8a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h8"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  send: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  food: '<path d="M5 3v7a3 3 0 0 0 6 0V3M8 3v18m10-18c-2 2-3 5-3 9h3m0-9v18"/>',
  bag: '<path d="M5 8h14l1 13H4L5 8Zm4 1V6a3 3 0 0 1 6 0v3"/>',
  gallery: '<path d="m3 9 9-5 9 5H3Zm2 10h14M7 10v7m5-7v7m5-7v7M3 21h18"/>',
  coffee: '<path d="M4 8h13v6a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V8Zm13 1h2a2 2 0 1 1 0 4h-2M3 21h16M8 3v2m4-2v2"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3m-3 0h6"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  upload: '<path d="M12 15V4m-4 4 4-4 4 4M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>',
  volume: '<path d="M11 5 6 9H3v6h3l5 4V5Zm4.5 3.5a5 5 0 0 1 0 7m2.8-9.8a9 9 0 0 1 0 12.6"/>',
  mute: '<path d="M11 5 6 9H3v6h3l5 4V5Zm5 5 5 5m0-5-5 5"/>',
};

export function icon(name, className = 'icon') {
  return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${shapes[name]}</svg>`;
}

export function mascot() {
  return `<img class="mascot" src="/assets/dt/dt-default.png" alt="" decoding="async">`;
}

export const companionSlot = '<div class="dt-companion" data-dt-slot></div>';

export function pageHeading(title, subtitle, { avatar = true, back = false } = {}) {
  return `<section class="intro page-heading ${back ? 'with-back' : ''}">
    ${back ? `<button class="icon-button back-button" type="button" data-action="cancel" aria-label="Go back">${icon('back')}</button>` : ''}
    <div><h1>${title}</h1>${subtitle ? `<p>${subtitle}</p>` : ''}</div>
    ${avatar === true ? mascot() : avatar || ''}
  </section>`;
}

export function placeArt(name, city, photoName) {
  const category = /coffee|café|\bcafe\b/i.test(name) ? 'coffee'
    : /lunch|dinner|breakfast|restaurant|food|lau pa sat/i.test(name) ? 'food'
    : /shop|mall|boutique/i.test(name) ? 'bag'
    : /gallery|museum|exhibition/i.test(name) ? 'gallery'
    : /walk|hike/i.test(name) ? 'route' : 'pin';
  if (validPhotoName(photoName)) {
    return `<span class="place-art place-${category}" data-fallback-icon="${category}"><img src="/api/place-photo?name=${encodeURIComponent(photoName)}" alt="" width="60" height="52" loading="lazy" decoding="async"></span>`;
  }
  if (/^singapore$/i.test(city?.trim())) {
    const photo = /\blau pa sat\b/i.test(name) ? 'lau-pa-sat'
      : /\bnational gallery (?:singapore|timed entry)\b/i.test(name) ? 'national-gallery' : '';
    if (photo) return `<span class="place-art place-${category}" data-fallback-icon="${category}"><img src="/${photo}.jpg" alt="" width="60" height="52"></span>`;
  }
  return `<span class="place-art place-${category}">${icon(category)}</span>`;
}
