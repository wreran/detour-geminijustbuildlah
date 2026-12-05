# Detour mobile UI captures

**61 full-page screenshots** from the current Detour implementation, captured in Chrome at a 390 × 844 CSS-pixel mobile viewport and 1× device scale. Each PNG is 390 pixels wide and extends to the bottom of the page.

The sample follows one traveller around Singapore on Saturday, 5 December 2026. The gallery entry at 15:00 and dinner at 19:00 are synthetic fixed bookings. The delayed scenario moves the flexible shopping stop from 14:15–14:50 to 16:15–16:50.

The clock, coordinates, Gemini output, route estimates, place results and API failures are controlled fixtures. Provider labels in the screenshots are the application’s existing UI. The capture run made no live Gemini or Maps requests.

Sample inputs are included as [pasted itinerary text](sample-itinerary.txt) and [the uploaded PNG](sample-itinerary-upload.png). The [JSON manifest](capture-index.json) records each file, scenario and image height.

## How the requested views map to the app

- Landing and itinerary import share the [Bring my plans screen](screenshots/01-landing-import-default.png). Capture 07 shows the browser file input after selection.
- For import clarification, see the [review form with unknown fields](screenshots/06-review-unconfirmed-fields.png). A separate [AI follow-up question](screenshots/47-chat-follow-up-question.png) is available in chat.
- Plans displays [activity details inline](screenshots/17-plans-activity-cards.png). The editor opens from the Plans page and includes all activities.
- The [before-and-after comparison](screenshots/23-proactive-before-after-proposal.png) is part of the Today alert. Place recommendations appear [within Detour AI](screenshots/46-chat-place-recommendations.png).
- The embedded Maps preview requires a configured browser key. Captures 55–57 cover map loading and fallback. Street and satellite imagery require a live map configuration.
- Explorer and Documents have no implemented screens in this checkout.

## Entry, import and review

| Capture | What it shows | PNG size |
| --- | --- | --- |
| [01 Landing import default](screenshots/01-landing-import-default.png) | Landing and default import form are the same view. | 390 × 844 |
| [02 Import input validation](screenshots/02-import-input-validation.png) | Submitting without text or image triggers inline validation. | 390 × 844 |
| [03 Import provider error](screenshots/03-import-provider-error.png) | Provider error with retry and manual entry available. | 390 × 844 |
| [04 Manual entry empty](screenshots/04-manual-entry-empty.png) | Blank manual itinerary form. | 390 × 1279 |
| [05 Manual entry add stop](screenshots/05-manual-entry-add-stop.png) | A second empty stop is added in the editor. | 390 × 1896 |
| [06 Review unconfirmed fields](screenshots/06-review-unconfirmed-fields.png) | Review exposes unknown schedule, booking and missing times. This is the implemented clarification surface. | 390 × 1896 |
| [07 Screenshot selected](screenshots/07-screenshot-selected.png) | PNG selected through the native file input. | 390 × 844 |
| [08 Screenshot import loading](screenshots/08-screenshot-import-loading.png) | Image import in flight. | 390 × 844 |
| [09 Screenshot import review](screenshots/09-screenshot-import-review.png) | Extracted review after uploading the synthetic itinerary PNG. | 390 × 3746 |
| [10 Text itinerary filled](screenshots/10-text-itinerary-filled.png) | Realistic sample text entered into the import form. | 390 × 844 |
| [11 Text import loading](screenshots/11-text-import-loading.png) | Pasted itinerary import in flight. | 390 × 844 |
| [12 Text import review](screenshots/12-text-import-review.png) | All five structured stops in the review form. | 390 × 3746 |
| [21 Replace existing itinerary](screenshots/21-replace-existing-itinerary.png) | Import form reached from Plans with existing itinerary navigation. | 390 × 844 |

## Today, directions and map preview

| Capture | What it shows | PNG size |
| --- | --- | --- |
| [13 Today route loading](screenshots/13-today-route-loading.png) | Trip confirmed and route comparison in flight. | 390 × 1788 |
| [14 Today default walking](screenshots/14-today-default-walking.png) | In-progress activity, next stop, walking departure buffer, fixed commitments and later stops. | 390 × 1966 |
| [15 Today transit selected](screenshots/15-today-transit-selected.png) | Transit selected with mode-specific guidance. | 390 × 1922 |
| [16 Today mode unavailable](screenshots/16-today-mode-unavailable.png) | Selected Bike tab has an unavailable estimate and retains the Maps handoff. | 390 × 1809 |
| [32 Today location denied](screenshots/32-today-location-denied.png) | Browser denies location. The route card retains the Maps link. | 390 × 1531 |
| [33 Today route error](screenshots/33-today-route-error.png) | Routes endpoint unavailable with a directions fallback. | 390 × 1552 |
| [34 Today empty no upcoming](screenshots/34-today-empty-no-upcoming.png) | Same-day empty state after the last timed activity. | 390 × 844 |
| [52 Today drive selected](screenshots/52-today-drive-selected.png) | Drive selected with its own estimate and departure deadline. | 390 × 1966 |
| [53 Today motorbike selected](screenshots/53-today-motorbike-selected.png) | Motorbike selected with its own estimate and departure deadline. | 390 × 1966 |
| [54 Today bike selected](screenshots/54-today-bike-selected.png) | Bike selected when an estimate is available. | 390 × 2103 |
| [55 Map preview loading](screenshots/55-map-preview-loading.png) | Route geometry is present and the embedded map preview is initializing. | 390 × 1896 |
| [56 Map preview configuration error](screenshots/56-map-preview-configuration-error.png) | Map preview reports missing configuration. The directions handoff is still available. | 390 × 1896 |
| [57 Map preview no path](screenshots/57-map-preview-no-path.png) | Route time is shown when the provider returns no drawable geometry. | 390 × 1917 |
| [60 Today upcoming trip preview](screenshots/60-today-upcoming-trip-preview.png) | Today previews an itinerary dated tomorrow. | 390 × 1711 |
| [61 Today trip day passed](screenshots/61-today-trip-day-passed.png) | Today after the itinerary date has passed. | 390 × 897 |

## Plans and activity editing

| Capture | What it shows | PNG size |
| --- | --- | --- |
| [17 Plans activity cards](screenshots/17-plans-activity-cards.png) | Full itinerary and inline activity details, times and booking/scheduling tags. | 390 × 1077 |
| [18 Edit activity](screenshots/18-edit-activity.png) | Trip and activity editor opened from Plans. | 390 × 3746 |
| [19 Edit invalid time](screenshots/19-edit-invalid-time.png) | Inline schedule-validation error for an end time before the start. | 390 × 3814 |
| [20 Plans completed stop](screenshots/20-plans-completed-stop.png) | Plans after saving an edit. Lunch is marked Completed. | 390 × 1126 |

## Proactive warnings and replanning

| Capture | What it shows | PNG size |
| --- | --- | --- |
| [22 Proactive risk research](screenshots/22-proactive-risk-research.png) | Delay warning and automatic Gemini/Maps research in flight. | 390 × 2103 |
| [23 Proactive before after proposal](screenshots/23-proactive-before-after-proposal.png) | Ready proposal with before/after schedule, trade-off, protected commitments and route evidence. | 390 × 2831 |
| [24 Proactive approval verifying](screenshots/24-proactive-approval-verifying.png) | Approval is checking route feasibility again. | 390 × 2893 |
| [25 Proactive approved today](screenshots/25-proactive-approved-today.png) | Today after the approved change, with Undo and confirmation. | 390 × 1695 |
| [26 Proactive approved plans](screenshots/26-proactive-approved-plans.png) | Plans after approval. Shopping moves to 16:15 and the gallery stays at 15:00. | 390 × 1227 |
| [27 Proactive undone plans](screenshots/27-proactive-undone-plans.png) | Undo restores the original Plans schedule and removes the undo control. | 390 × 1126 |
| [28 Proactive dismissed](screenshots/28-proactive-dismissed.png) | Dismissing clears the alert and leaves the schedule as originally planned. | 390 × 1804 |
| [29 Proactive no feasible change](screenshots/29-proactive-no-feasible-change.png) | Research returns no feasible change with evidence and a retry action. | 390 × 2525 |
| [30 Proactive approval rejected](screenshots/30-proactive-approval-rejected.png) | Updated route evidence blocks approval and asks the traveller to check again. | 390 × 2549 |
| [31 Proactive departure overdue](screenshots/31-proactive-departure-overdue.png) | Late alert after the buffered departure deadline. | 390 × 2016 |
| [59 Proactive risk needs confirmation](screenshots/59-proactive-risk-needs-confirmation.png) | An unconfirmed stop triggers a risk alert, a prompt to check Plans, and Today’s unconfirmed-scheduling notice. | 390 × 2183 |

## Detour AI, recommendations and tool activity

| Capture | What it shows | PNG size |
| --- | --- | --- |
| [35 Chat empty](screenshots/35-chat-empty.png) | Default Detour AI conversation with no messages and location unavailable. | 390 × 844 |
| [36 Chat trip preferences](screenshots/36-chat-trip-preferences.png) | Expanded trip-scoped preferences editor with sample preferences. | 390 × 861 |
| [37 Chat place search in progress](screenshots/37-chat-place-search-in-progress.png) | Streaming AI tool status while place search runs. | 390 × 844 |
| [38 Chat walking tool in progress](screenshots/38-chat-walking-tool-in-progress.png) | Streaming AI tool status while a walking leg runs. | 390 × 886 |
| [39 Chat proposal](screenshots/39-chat-proposal.png) | Chat reply and a combined add/move proposal with an inline time comparison. | 390 × 1482 |
| [40 Chat proposal evidence expanded](screenshots/40-chat-proposal-evidence-expanded.png) | Expanded place sources and walking evidence for the chat proposal. | 390 × 1787 |
| [41 Chat proposal dismissed](screenshots/41-chat-proposal-dismissed.png) | Dismissed proposal remains in chat history. | 390 × 1462 |
| [42 Chat approval verifying](screenshots/42-chat-approval-verifying.png) | Chat acceptance is rechecking walking times. | 390 × 1521 |
| [43 Chat proposal approved](screenshots/43-chat-proposal-approved.png) | Accepted proposal stays in chat history with the applied status. | 390 × 1511 |
| [44 Chat approved plans](screenshots/44-chat-approved-plans.png) | Plans after chat approval show the added coffee, rescheduled shopping and Undo. | 390 × 1307 |
| [45 Chat undone plans](screenshots/45-chat-undone-plans.png) | Plans after undoing a chat change. | 390 × 1126 |
| [46 Chat place recommendations](screenshots/46-chat-place-recommendations.png) | Two place recommendations with expanded source links and addresses. | 390 × 1128 |
| [47 Chat follow up question](screenshots/47-chat-follow-up-question.png) | Conversational clarification asking how much time is available. | 390 × 844 |
| [48 Chat tool error](screenshots/48-chat-tool-error.png) | Unavailable Places tool step and chat error response. | 390 × 876 |
| [49 Chat proactive alert link](screenshots/49-chat-proactive-alert-link.png) | Active Today warning is linked from the Detour AI context card. | 390 × 844 |
| [58 Chat proposal stale](screenshots/58-chat-proposal-stale.png) | An itinerary edit invalidates the pending chat proposal and removes acceptance. | 390 × 1583 |

## Legal pages

| Capture | What it shows | PNG size |
| --- | --- | --- |
| [50 Privacy policy](screenshots/50-privacy-policy.png) | Footer-linked privacy policy. | 390 × 844 |
| [51 Terms of use](screenshots/51-terms-of-use.png) | Footer-linked terms of use. | 390 × 844 |
