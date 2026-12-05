const selectedPlaces = new WeakMap();

export function selectedPlace(input) {
  const match = selectedPlaces.get(input);
  return match?.address === input.value ? match : undefined;
}

export function mountPlaceAutocomplete(form, post, escape) {
  const bindings = new AbortController();
  const listen = (element, event, handler) => element.addEventListener(event, handler, { signal: bindings.signal });
  for (const input of form.querySelectorAll('[data-place-lookup]')) {
    const field = input.closest('.place-lookup');
    const popup = field.querySelector('.place-popup');
    const list = popup.querySelector('[role=listbox]');
    const feedback = field.querySelector('[role=status]');
    const title = input.closest('.activity-editor').querySelector('[name=title]');
    let request;
    let delay;
    let token;
    let results = [];
    let active = -1;
    let selecting = false;

    function hide() {
      results = [];
      active = -1;
      popup.hidden = true;
      list.replaceChildren();
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    }

    function stop() {
      clearTimeout(delay);
      request?.abort();
      request = undefined;
      selecting = false;
      hide();
    }

    function search(query) {
      stop();
      feedback.textContent = '';
      if (query.length < 3) {
        token = undefined;
        return;
      }
      const controller = new AbortController();
      request = controller;
      delay = setTimeout(async () => {
        token ??= crypto.randomUUID();
        feedback.textContent = 'Finding places…';
        try {
          const response = await post('/api/place-suggestions', { query, city: form.elements.city.value.trim(), token }, controller.signal);
          if (controller.signal.aborted) return;
          results = response.suggestions;
          feedback.textContent = results.length ? 'Places found. Use the arrow keys or tap a suggestion.' : 'No matches. You can enter the address manually.';
          if (!results.length) return;
          list.innerHTML = results.map((place, index) => `<div id="${list.id}-${index}" role="option" aria-selected="false"
            data-place-option="${index}">${escape(place.text)}</div>`).join('');
          popup.hidden = false;
          input.setAttribute('aria-expanded', 'true');
        } catch {
          if (!controller.signal.aborted) feedback.textContent = 'Place lookup is unavailable. You can enter the address manually.';
        }
      }, 400);
    }

    async function choose(index) {
      const place = results[index];
      if (!place) return;
      const session = token;
      const typed = input.value.trim() || title.value.trim();
      token = undefined;
      stop();
      selecting = true;
      const controller = new AbortController();
      request = controller;
      feedback.textContent = 'Getting the address…';
      try {
        const { address, attributions } = await post('/api/place-address', { id: place.id, token: session }, controller.signal);
        if (controller.signal.aborted) return;
        selectedPlaces.set(input, { id: place.id, address, typed, attributions });
        input.value = address;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        feedback.textContent = 'Address filled from Google Maps.';
      } catch {
        if (!controller.signal.aborted) feedback.textContent = 'Could not get that address. Try again or enter it manually.';
      } finally {
        if (request === controller) selecting = false;
      }
    }

    listen(input, 'focus', () => {
      if (!input.value.trim()) search(title.value.trim());
    });
    listen(input, 'input', event => {
      if (selectedPlace(input)) return;
      selectedPlaces.delete(input);
      input.dataset.manualPlaceEdit = 'true';
      if (event.isComposing) {
        stop();
        feedback.textContent = '';
      } else search(input.value.trim());
    });
    listen(input, 'blur', () => {
      if (!selecting) {
        stop();
        token = undefined;
        feedback.textContent = '';
      }
    });
    listen(input, 'keydown', event => {
      if (event.key === 'Escape' && (request || results.length)) {
        event.preventDefault();
        stop();
        token = undefined;
        feedback.textContent = '';
      } else if (event.key === 'Enter' && active >= 0) {
        event.preventDefault();
        void choose(active);
      } else if (results.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        const previous = active;
        active = (active + (event.key === 'ArrowDown' ? 1 : active < 0 ? 0 : -1) + results.length) % results.length;
        if (previous >= 0) list.children[previous].setAttribute('aria-selected', 'false');
        const option = list.children[active];
        option.setAttribute('aria-selected', 'true');
        input.setAttribute('aria-activedescendant', option.id);
        option.scrollIntoView({ block: 'nearest' });
      }
    });
    listen(list, 'pointerdown', event => event.preventDefault());
    listen(list, 'click', event => {
      const option = event.target.closest('[data-place-option]');
      if (option) void choose(Number(option.dataset.placeOption));
    });
    bindings.signal.addEventListener('abort', stop, { once: true });
  }
  return () => bindings.abort();
}
