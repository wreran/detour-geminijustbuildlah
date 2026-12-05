# Detour progress

## Current checkpoint · 5 Dec 2026 SGT

M1 integration checks on `justbuildlah-516801` (number `899390377171`), linked to the JustBuildLah event-credit account:

- **Gemini** — Vertex AI `gemini-4-hydrogen` passed structured extraction from synthetic text and PNG itinerary inputs and returned the expected `computeWalkingRoute` call with both landmarks. Verified on location `us` using `https://aiplatform.us.rep.googleapis.com`. The global endpoint returned HTTP 429 for Hydrogen, Neon, Carbon and Argon on the 11:00 SGT retry. Global `gemini-3.5-flash` passed the same checks and remains a fallback.
- **Maps** — Enabled Routes API and proved an OAuth walking lookup using public Singapore coordinates. Google returned 697 m and 589 s. Production auth and attribution remain to be implemented.
- **Cloud Run** — Enabled Cloud Run, Cloud Build and Artifact Registry. Deployed `detour-smoke` in `asia-southeast1`. Public calls to `/healthz` on the first revision returned 404 without a matching request log. Moved the smoke response to `/`. Revision `detour-smoke-00002-c5x` returned HTTP 200 and the expected JSON without authentication, verified in Cloud Shell and a browser. [Public smoke service](https://detour-smoke-899390377171.asia-southeast1.run.app/).
- **Event** — The participant guide confirms a build during the event using Gemini, a public GitHub repo under an approved licence, a live Cloud Run deployment and a video up to three minutes. Use of the prepared brief and the exact approved licence remain unconfirmed.

Next milestone: **M2 Import and confirm**. Prefer the verified Hydrogen model in the US multi-region and keep the model and location configurable for the 3.5 Flash fallback. The health service verifies hosting only and contains no Planner UI, provider credentials or itinerary data.

P0 release gate: import a screenshot or pasted itinerary with Gemini, confirm commitments in editable trip state, detect a meaningful delay without a chat prompt, research and validate a replan that protects fixed commitments, approve or dismiss it, undo an applied change, and open Google Maps directions. Verify on the public Cloud Run app.

## Open gates

- **Event** — Confirm prepared briefs and coding assistants are permitted, and verify the build window, approved licences and submission rules before relying on the planned schedule.
- **Gemini** — Verify event project access, billing/quota, credentials and approved model ID. Run real image and text extraction with structured output and check bounded tool calling for replanning. If image import fails, use pasted text for the demo and track screenshot import as incomplete.
- **Maps** — Verify access, quota, terms and attribution for the selected route provider. If unavailable, use a verified manual estimate or labelled fixture with real Maps directions. Live research remains unverified under this fallback.
- **Cloud Run** — Verify project permissions and billing. Deploy a minimal service early and check that public HTTPS and server-side credentials work in the event project.

## Milestones in order

| Milestone | Planned window (SGT, provisional) | Exit check |
| --- | --- | --- |
| M1 · Prove integrations | 10:45–11:15 | Scaffold the smallest runnable app. Record real Gemini image/text and route results or the specific blockers and fallbacks. Start Cloud Run deployment. Evaluate the proposed React/Vite and Node/Express TypeScript stack against those results. |
| M2 · Import and confirm | 11:15–12:00 | Review and correct an imported itinerary, confirm fixed/flexible status, and see Today and Plans reflect the same state. Show current/next and leave-by when route data supports it. |
| M3 · Replan and navigate | 13:00–13:50 | A foreground delay or labelled demo context triggers one alert. Show a grounded before/after proposal with reasons, trade-offs and protected commitments. Reject invalid or stale changes. Verify approval, dismiss, undo, shared view updates and Maps handoff. |
| M4 · Verify and release | 14:20–15:10 | Check build and types, then exercise the P0 path and failure recovery on the public HTTPS URL in incognito and a mobile viewport. Check secrets, attribution and submission requirements. Feature freeze at 14:40. |

The 13:50–14:20 slot is for P1 only if P0 is already working. Otherwise use it to finish P0. Defer P2, pitch and storyboard until the Planner works. The spec budgets 15:10–15:30 for recording and 15:30–16:00 for submission.

For each handover, record completed work, verification results, blockers and the next milestone here.
