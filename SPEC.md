# Detour — consolidated buildathon planning brief

**Event:** JustBuildLah! · 5 December 2026 (SGT)
**Status:** pre-event planning only. No application code, generated assets, project scaffold or working integrations are supplied. Keep this outside the competition repository until the official build period; confirm whether prepared specifications are allowed before using it. Latest confirmed choices supersede earlier brainstorming. Technical details below are recommendations, not proven integrations.

## 1. Product and confirmed decisions

Detour is a during-trip adaptive travel companion that reduces the effort of managing a holiday. Travellers should never have to search within Detour for something the agent already knows they are about to need.

- Planner-first: bring existing plans and protect important commitments while accommodating changes. Explorer is a lightweight secondary entry, not a separate app.
- During-travel first: minimal onboarding; no comprehensive trip planner or post-trip journal in the MVP.
- Progressive personalisation: ask preferences in context when relevant, not via a long questionnaire. Distinguish a one-off request from a lasting preference; allow correction and consent before remembering beyond the trip.
- Autonomous research, human approval for itinerary changes. No external purchases, booking changes, messages or public reviews executed by the agent.
- Contextually proactive discovery: only surface opportunities relevant to location, available time, known preferences and commitments. Avoid unnecessary interruptions.
- Working navigation: Today, Plans, Detour, Documents. Documents may be nested within Plans if time is tight. All share one trip state.
- Research transparency: compact status on Today only when relevant; detailed activity and findings in Detour. Replace status with actionable result when ready. Do not fabricate progress.
- Visual direction: simple white background, colourful cards, readable typography, generous spacing, mobile-first, calm and uncluttered. Use colour alongside text/icons, not as the sole status indicator. Exact palette and visual details are not fixed.
- Positioning, competitor differentiation, pitch and storyboard deferred. Do not spend build time on them until the product works.

## 2. MVP and scope gates

One traveller, one city, one day, foreground mobile web application. Primary vertical slice: import → confirm commitments → detect meaningful delay → grounded research → validated proposal → user approval → shared UI updates → Google Maps directions. Keep this reliable before expanding.

| Priority | Capability | Acceptance criteria |
|---|---|---|
| P0 | Itinerary import | Screenshot or pasted text becomes editable structured activities via Gemini. Ask only consequential clarifications; do not invent missing information. Pasted text is fallback. |
| P0 | Shared trip state and Today/Plans | View current/next activity, fixed commitments, departure deadline if route known. Correct itinerary manually. |
| P0 | Proactive trigger | Foreground time/location or explicitly labelled demo context creates meaningful risk check without a chat prompt. Suppress duplicates. |
| P0 | Grounded research and replan | Obtain real route facts if available, use Gemini for reasoning/tool selection and proposed changes. Preserve fixed bookings and validate feasibility. |
| P0 | Human control | Before/after changes, reason, trade-offs, protected commitments; approve, dismiss and undo. Revalidate before applying. |
| P0 | Navigation and deployment | Real Google Maps handoff; working public Cloud Run URL, browser-tested. |
| P1 | Detour workspace | Contextual Ask entry, basic chronological trip conversation and agent activity/results; reuse cards. |
| P1 | Explorer | Start with location, interests, available time and optional commitments; next suggestion uses same state and tools. |
| P1 | Travel readiness | Import individual PDF, JPG or PNG tickets or one small ZIP from Plans. Extract and review activity matches, retain originals in the tab, and surface linked documents for the current or next stop on Today. Keep outstanding booking actions separate. |
| P1 | Discovery | Up to two grounded nearby options compatible with time, preferences and route. Natural-language requests; reviews only if supported and attributed. |
| P2 | Stretch | Live voice, weather alternatives, Managed Agents for longer research, review links, enhanced animation. Only after P0 works. |
| Out | Future | Multi-day/group travel, OAuth/email/calendar integrations, embedded navigation, continuous background GPS/push, full offline wallet, payments, automatic bookings, crowds/accident detection. |

If behind, simplify Explorer and Documents, cut P2, and retain the Planner slice. Avoid adding new screens/features. No requirement to implement every idea ever discussed.

## 3. User journey and interface

### Entry and import

Offer “Bring my plans” (primary) and “Explore freely” (secondary). Planner imports screenshot or text, reviews extracted stops and fixes important ambiguities. PDF only if time permits. Confirm fixed/flexible status; unknown is not the same as flexible. Explorer starts with minimal context. Optional preferences are collected progressively.

### Today

The primary screen answers “What matters now?” Show short status, urgent intervention if any, current/next activity and leave-by, one clear action, optional opportunity and rest-of-day preview. A linked ticket becomes available when needed. Keep contextual Ask Detour accessible. Calm when nothing needs attention; no monitoring dashboard. If information is missing, show uncertainty rather than claiming the traveller is on track.

### Plans

Editable source of truth for current day's itinerary. Distinguish fixed commitments, flexible activities, suggestions and completion status. Allow manual correction and show approved changes. Never make chat the only way to edit plans.

### Detour

Dedicated expandable AI workspace with contextual entry from other screens. One chronological conversation/activity history for the trip. Detailed place comparisons, recommendations, actual tool stages, sources and proposals. Today previews important results without automatically opening chat. A recommendation is not an itinerary commitment; require approval to add it. No need for multi-thread or searchable history in MVP.

### Documents

Accept up to six individual PDF, JPG or PNG files, or one small ZIP of PDFs and screenshots in Plans. Use Gemini to classify the documents and suggest links to stops on the selected day. Let the traveller confirm links together, correct uncertain matches, or keep files unlinked. Originals and associations last until the page is reloaded or closed. Use synthetic documents in the public demo.

Tickets and booking confirmations linked to activities, plus outstanding booking tasks. Keep booking status separate from scheduling status. Absence of uploaded document does not imply not booked. Ask when unclear. Retain original ticket for quick access; use synthetic tickets for public demo. For unbooked activities, surface verified official booking link or verified ticket-counter directions, or explicitly labelled search fallback. Do not invent requirements, availability or deadlines. No purchase or payment. If time is short, nest this in Plans and surface the most relevant document/action on Today.

### Shared card types and interaction states

Next activity/departure, ticket ready, discovery, replan, outstanding booking, clarification. Reuse components across tabs and render from validated structured information, not arbitrary generated frontend code. Show actual task-level progress (e.g. checking travel time); no fake spinner stages or internal chain of thought. Main states: normal, research in progress, proposed change, applied/undo, dismissed, clarification, error. Optional discovery should not displace urgent action. White shell and selective colour on cards; choose exact colours at implementation.

## 4. Agent policy

Event-driven rather than continuously calling a model. Observe permitted foreground time/location and user changes to trip state. Deterministic code detects risk and enforces constraints; Gemini handles extraction, intent, tool selection, contextual judgement and proposals.

- Quiet assistance: prepare next stop/ticket without interruption.
- Opportunity: surface optional discovery when time and context permit; easy dismissal.
- Action needed: prioritise time-sensitive risk or confirmed outstanding booking. Explain why and show next action.

Research independently within granted access and cost limits. Throttle and deduplicate; no Gemini call every clock tick. Re-alert dismissed issues only when materially changed. Do not assume user preferences authorise actions. Every itinerary mutation proposed by the agent requires approval. Fixed bookings cannot be moved or removed by the MVP. User retains manual correction and can dismiss alerts. Use browser permissions for location and hand off to Google Maps if location is denied or the traveller wants to set a different starting point.

Approval shows original and proposed plan, reason, evidence, preserved commitments and trade-offs. Before applying, check state revision and current feasibility. If stale, refresh instead of silently applying. Update Today, Plans and relevant history together; store previous state for undo. Never claim success before the update occurs.

When external calls fail, disclose unavailable data, allow retry/manual Maps or manual estimate. If no feasible alternative exists, state that clearly. Do not invent live travel times, reviews, crowds, weather or availability. Label demo clock/location and fixtures explicitly; distinguish actual tool results from simulations. Foreground monitoring only; no claim of reliable background notifications.

## 5. Proposed technical baseline (verify at event)

React + Vite + TypeScript; Tailwind/Lucide; Node + Express + TypeScript; Zod; official `@google/genai`; available event-approved Gemini 4 model (Hydrogen preferred only if available). Node is recommended for shared frontend/backend types; FastAPI is an acceptable alternative if chosen. One repository and one Cloud Run service serving built frontend and API. No DB/auth/vector database/multi-agent framework required. Use minimal non-sensitive local persistence and session-local ticket file access. Cloud Run storage is ephemeral; do not rely on it for persistence. Keep credentials server-side, never in browser or git.

Use Gemini multimodal structured output for import. Use bounded function calling for real geographic data (prefer Maps Experience agent tools REST or compatible verified Maps Routes/Places APIs). Backend executes validated tools and returns evidence. Separate tool-calling and final structured-output requests if the model/API combination requires it. Keep loop bounded and errors recoverable. No Managed Agents dependency in P0. Use Maps URL handoff for navigation (not embedded map). Validate links and use required Google attribution. Do not assume event credits cover every API or consumer coding assistant.

### Shared data responsibilities (conceptual, not implementation schema)

- Trip: date, timezone, city, travel style, context time/location and source, preferences, revision.
- Activity: stable ID, title, place, start/end/duration, fixed/flexible/unknown scheduling, confirmed/needs booking/not required/unknown booking, completion status, optional document association.
- Document: original session-local file, extracted metadata and confirmed association; protect barcodes/QR and booking references.
- Proposal: affected activity IDs, original/proposed times, reason, route evidence/freshness, protected commitments, base revision and approval status.
- History: actual user/agent messages, tool task stages, recommendations and approved actions.

### Core pipeline

Observe → detect meaningful risk → obtain route facts → Gemini selects research tools/reasons → structured proposal → validate fixed times, overlaps, actual travel feasibility and current state → surface actionable card → approval → apply/undo. Calculate departure deadline from booking time minus route duration and buffer with conventional code. No authoritative times when route evidence unavailable. Keep public endpoint request sizes, tool call counts and spend bounded.

## 6. Build schedule and checkpoints (SGT; verify event schedule)

Assumes one primary builder aided by coding agents, 225 min including recording, excluding lunch/submission. Cloud Run smoke test deferred until official build starts; deploy minimal actual app early.

| Time | Work / definition of done |
|---|---|
| 10:45–11:15 | Fresh repo, scaffold, verify billing, credentials/model, one real image/JSON Gemini request and route call. Start minimal Cloud Run deployment. |
| 11:15–12:00 | Shared state, mobile shell, screenshot/text import + confirmation, Today and Plans. Initial public deployment if possible. |
| 12:00–13:00 | Lunch/reassess scope and quota. |
| 13:00–13:50 | Event detection, grounded tools, Gemini replan proposal, validator, approval/dismiss/undo, Maps handoff. P0 must work end to end. |
| 13:50–14:20 | Basic AI history/workspace, Explorer, ticket/booking and discovery cards only as time allows. |
| 14:20–14:40 | Test, fix, polish white/colour card UI. Feature freeze at 14:40. |
| 14:40–15:10 | Final deploy, external/mobile browser verification, repo/readme/licence/secrets check. |
| 15:10–15:30 | Record demo. Storyboard deferred until features stable. |
| 15:30–16:00 | Submission buffer, aim to submit by 15:45. |

Fallback gates: 11:15 if image extraction fails, use pasted text. If Maps access fails, use verified manual estimate or clearly labelled fixture with real Maps directions link; do not claim live research. If Gemini access fails, ask organisers and choose available approved Gemini model. At 13:50 if P0 incomplete, cut P1/P2; at 14:40 no new features. Deploy early; do not postpone hosting until final hour.

## 7. Verification and release

- Incomplete/ambiguous import can be corrected. Fixed flag is confirmed; missing booking document does not imply unbooked.
- Meaningful delay triggers one proactive alert. Real route lookup or clearly disclosed fallback. Fixed commitment protected; invalid and stale proposals rejected.
- Accept, dismiss, undo; all views remain consistent. User can navigate to selected destination. API failure and denied location recover without fabricated results.
- Check build/typecheck and relevant tests; manually try primary workflow in browser. Inspect key diffs, credentials, validators and API evidence. Commit known-good milestone states.
- Test public HTTPS URL in incognito and mobile layout. Protect real tickets/location and secrets. Check API usage/quotas, required attribution, approved licence, public repo and submission requirements.
- Illustrative test scenario only (not final storyboard): flexible café before a 3 pm fixed museum booking; time advances, agent checks risk and route, proposes moving café after museum, user approves and navigates. City and precise scenario not finalised; no fabricated live data.

## 8. Coding-agent workflow (operating plan, not code)

Codex primary and Antigravity backup, subject to competition rules. Use medium effort for normal tasks, higher for difficult integration only, cheaper available models for simple work. Five-hour window is a quota, not guaranteed active coding time; check weekly limit/reset and remaining quota. Suggested reserve ~25–30% by feature freeze. No guaranteed usage targets. Check Antigravity access; event cloud credits may not pay for personal coding-agent use.

After official start and rules confirmation, put concise project spec, agent working instructions and progress notes in repo. Give one outcome-based task at a time: objective, scope, constraints, observable acceptance checks, relevant verification, concise summary of changes/tests/blockers. Avoid broad rewrites and unnecessary dependencies. No secrets or sensitive user material in prompts/repo. Seek user approval for scope changes, paid services and destructive actions. Use one writing agent per working tree. When switching, stop active edits, inspect/preserve working changes, update handoff notes and start the next agent from the same source of truth. Commit only known-good work. Avoid repeated context dumps or speculative debugging.

## 9. Unverified / deferred decisions

Confirm organiser rules at registration: use of prepared planning briefs and both coding assistants, build-from-scratch interpretation, schedule, approved licences, required use of Gemini and Cloud Run, exact submission requirements. Notes record public repo, working Cloud Run URL and <=3-minute video, but handbook needs reconfirmation. Check event project billing, permissions, model ID/auth, Gemini features and Maps API availability/terms. Node stack proposed, not formally locked. No successful project API or deployment tests recorded. Final demo city/storyboard, exact design and judge-facing positioning remain open. Competitor differentiation not proven.

## 10. Reference links (verify current availability)

- Event guide: https://justbuildlah-gemini4-507050402994.asia-southeast1.run.app/
- AI Studio: https://aistudio.google.com/
- Gemini structured output: https://ai.google.dev/gemini-api/docs/structured-output
- Gemini function calling: https://ai.google.dev/gemini-api/docs/function-calling
- Google Gen AI SDK: https://googleapis.github.io/js-genai/index.html
- Maps agent tools: https://developers.google.com/maps/ai/maps-experience-agent-tools
- Maps URLs: https://developers.google.com/maps/documentation/urls/get-started
- Cloud Run Node quickstart: https://docs.cloud.google.com/run/docs/quickstarts/build-and-deploy/deploy-nodejs-service
- Antigravity: https://antigravity.google/download
- Codex reset guidance: https://help.openai.com/en/articles/20001498-how-resets-work-in-codex
- Detailed discussion and research archive: https://app.notion.com/p/42cc14b282f1805386b4dcf8587c2c78

Planning rationale: Huang et al. (2014), *Serendipity and independent travel* (https://doi.org/10.1080/02508281.2014.11081765); Mieli, *Planned serendipity* (https://doi.org/10.1080/13683500.2023.2197198); Amershi et al. (2019), *Guidelines for Human-AI Interaction* (https://doi.org/10.1145/3290605.3300233). These support design rationale, not validated efficacy or market uniqueness. Research details remain in Notion; not implementation tasks.
