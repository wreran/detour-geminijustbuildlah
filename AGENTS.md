# Working on Detour

- Read [SPEC.md](SPEC.md) for requirements and [PROGRESS.md](PROGRESS.md) for the current checkpoint. Confirmed product decisions are requirements. Stack, provider integration details and schedule are recommendations to verify.
- Work on one agreed milestone at a time. Keep P0 focused on one traveller, one city and one day in a foreground mobile browser. Protect the Planner release gate before starting Explorer, Documents, discovery or stretch work.
- Keep Today and Plans on one editable trip state. Unknown scheduling status is distinct from flexible, and scheduling status is separate from booking status. Ask only about consequential ambiguities.
- Detect risk deterministically and deduplicate alerts. Gemini may extract information, select research tools and propose changes. Validate route feasibility, fixed commitments, overlaps and trip revision before applying an approved proposal. Support dismiss and undo. Never move fixed bookings through an agent proposal or execute external purchases, booking changes, messages or reviews.
- Show real evidence and task activity. Label demo time, location, fixtures and manual estimates. Surface unavailable data clearly. Keep API keys server-side, bound request size and tool usage, and keep real tickets and sensitive data out of the repo and public demo.
- Use one writing agent per working tree. Check existing changes before editing and preserve them. Verify the milestone through its normal entry point, then update PROGRESS.md with what changed, what passed, blockers and the next task. Commit only known-good work.
