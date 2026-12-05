# Detour mobile redesign captures

Chrome ran each scenario in a 390 × 844 CSS-pixel viewport at 1× device scale. The PNGs show the full page. On long pages the capture places the fixed navigation and chat composer at the bottom so they leave the page content visible.

The capture uses a synthetic Singapore itinerary, clock, location, and local Gemini and Maps response fixtures. No live provider requests are made. The [manifest](capture-index.json) lists the 61 scenarios and image dimensions.

| Flow | Screens |
| --- | --- |
| Import | [Choose an import method](screenshots/01-landing-import-default.png), [processing a screenshot](screenshots/08-screenshot-import-loading.png), [review the itinerary](screenshots/09-screenshot-import-review.png) |
| Planner | [Today and directions](screenshots/14-today-default-walking.png), [Plans](screenshots/17-plans-activity-cards.png), [edit a fixed stop](screenshots/18-edit-activity.png) |
| Replanning | [Research underway](screenshots/22-proactive-risk-research.png), [before and after](screenshots/23-proactive-before-after-proposal.png), [approval rejected](screenshots/30-proactive-approval-rejected.png) |
| Detour AI | [Welcome](screenshots/35-chat-empty.png), [research underway](screenshots/38-chat-walking-tool-in-progress.png), [proposal with evidence](screenshots/40-chat-proposal-evidence-expanded.png), [plan updated](screenshots/43-chat-proposal-approved.png) |

Run `node scripts/capture-ui.mjs` from the project root with Node 22 or later and Chrome installed. Set `CHROME_PATH` for a different Chrome executable or `DETOUR_CAPTURE_DIR` for a different output directory.
