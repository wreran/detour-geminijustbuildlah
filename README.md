# detour-geminijustbuildlah

Detour is a one-day Planner for travellers with an existing itinerary.

Run locally with Node.js 22 or newer.

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd start
```

Open [localhost:8080](http://localhost:8080/). Manual entry works without credentials. To use the Gemini Developer API for import and Detour AI, set `GEMINI_API_KEY` in the terminal running the server and use `GEMINI_MODEL=gemini-4-hydrogen` (the default). Keep the key on the server. On Cloud Run, inject it from Secret Manager.

Google Maps route times still require `GOOGLE_CLOUD_PROJECT` and, for local development, an OAuth token in `GOOGLE_CLOUD_ACCESS_TOKEN`. These credentials also support Vertex AI import when there is no Gemini API key. For example, in an authenticated Cloud Shell:

```bash
export GOOGLE_CLOUD_PROJECT=justbuildlah-516801
export GOOGLE_CLOUD_ACCESS_TOKEN="$(gcloud auth print-access-token)"
npm ci
npm start
```

Today and Detour AI request location automatically. Allow access if your browser asks. Detour calls `getCurrentPosition()` immediately and every 15 seconds while visible, with a 10-second timeout and no cached fixes. It pauses when hidden and resumes with a fresh fix. Manage location access in your browser. If location is unavailable or denied, **Open in Google Maps** lets you choose a starting point there. Location coordinates stay in memory. Detour sends them to the server for route checks and includes them in the Gemini chat context when available.

Open **Detour AI** and ask whether an activity fits around your itinerary. Trip preferences can be saved in the tab and are scoped to the trip. Gemini can search for places and check walking routes. The tab shows actual lookup progress, evidence, and a proposal with at most two additions or reschedules. **Accept changes** rechecks routes and updates the shared Today and Plans schedule. **Dismiss** leaves the itinerary as it is. Undo is available in Today and Plans. Conversation history stays in memory while the tab session is open.

Detour AI uses **Places API (New)** Text Search and **Routes API**. Enable both on the Cloud project used by the server. Places Text Search can use the same server OAuth credentials as Routes, or a separate server-only `GOOGLE_PLACES_API_KEY` restricted to Places API (New). The optional Maps JavaScript browser key serves only the route preview.

In the activity editor, type at least three characters in **Place or address** to see Google Maps matches. Opening the empty field also searches using the activity name when available. Choose a match to fill the address and link its Google Maps Place ID for directions. The lookup uses the same server-side Places credentials as Detour AI. You can type the address manually if lookup is unavailable.

The directions card checks Drive, Motorbike, Transit, Walk, and Bike together from the same starting point. It displays unavailable modes alongside the returned estimates. Changing modes updates the card, embedded map, and directions link without another lookup. Automatic route attempts are limited to one per minute, including failures. A check runs again when the route becomes stale, the traveller moves by at least 100 metres, or the next stop changes. Automatic checks run only on the current trip day. Restart the server after changing server modules.

For the embedded route map, enable Maps JavaScript API and configure a separate key restricted to that API and to the exact websites hosting Detour. Include your local origin (for example, `http://localhost:8081/*`) and the deployed HTTPS origin if you use both. Set `GOOGLE_MAPS_BROWSER_KEY` before starting the server. This is the public, website-restricted browser key. Routes still use server OAuth, and the Gemini key stays on the server. If the key is absent, route times and the Google Maps directions link still work.

Within an hour of a fixed commitment or confirmed booking, Detour checks the walk to that stop while Today or Detour AI is open. A buffered departure conflict can trigger one Gemini research task for the current plan. Gemini requests the walking legs through a server-side function and proposes moving one eligible flexible stop into the gap immediately after the commitment. Today shows the original and proposed times, protected stops, and route evidence. **Approve change** refreshes the walking evidence and validates the schedule again before updating Today and Plans. **Dismiss** suppresses the alert for the current risk, and **Undo change** restores the previous schedule.

For the demo, open [localhost:8080/?demo=1](http://localhost:8080/?demo=1) to label the simulated context. Override geolocation in Chrome DevTools **Sensors** and apply your clock override in the Detour tab. Set the simulated date and time to the itinerary day in its timezone, then open Today. Keep the tab visible and allow up to 15 seconds for coordinate changes. Maps request limits and route freshness use real elapsed time, independent of the overridden clock. Maps routes and Gemini responses come from live requests when configured. Browser location requires HTTPS or localhost.

In **Plans → Documents**, select the itinerary day and choose up to six PDF, JPG (JPEG), or PNG files directly, or upload one ZIP with up to six documents. ZIP entries can also be WebP. Each upload has a 6 MB limit, and each document has a 3 MB limit. Detour sends eligible files and stops from that day to Gemini for classification and suggested links. Review the selections, then choose **Confirm selected links**. A linked original appears on **Today** when its stop is current or next. The originals and links stay in the current page until reload or close. You can still link files manually if Gemini is unavailable.

In demo mode, choose **Try sample ZIP** in Documents. The synthetic files correspond to a National Gallery timed entry at 15:00 and a Violet Oon dinner at 19:00 in Singapore on 5 December 2026. Set the demo clock to 14:35 SGT with the gallery as the next stop to show **Open ticket** on Today.

Run `npm test` for deterministic monitoring and schedule validation, plus mocked Gemini import, function calling, Maps and approval endpoint checks. Run `npm run check` for JavaScript syntax checks.

Without `GEMINI_API_KEY`, the server defaults to Vertex AI Gemini 4 Hydrogen in the `us` multi-region. For Vertex AI, set `GEMINI_ALLOW_GLOBAL_FALLBACK=true` to allow one attempt with global Gemini 3.5 Flash when Hydrogen returns HTTP 429. Only enable this if sending itinerary data to the global endpoint is acceptable for your deployment. You can also choose the Vertex AI fallback directly with `GEMINI_MODEL=gemini-3.5-flash` and `GEMINI_LOCATION=global`. On Cloud Run, leave the OAuth token unset so the server can use the runtime service account for Maps and, if selected, Vertex AI. Keep tokens on the server.
