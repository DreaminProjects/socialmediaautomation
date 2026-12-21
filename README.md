# composio-agent

`composio-agent` is a digital operations companion for teams that need to shape strategy, manage campaigns, and measure performance in one place.

## What it does

- Helps teams plan content, promotions, and campaigns with a clear strategy workflow.
- Provides a centralized view of analytics, competitor activity, and audience reach so decisions are grounded in real-time insight.
- Simplifies scheduling and publishing while keeping stakeholders aligned with automated notifications and progress tracking.
- Supports onboarding, advisory guidance, and auditing so work stays organized from planning through execution.

## Project brief

`composio-agent` is designed to be the connective layer between strategy and execution. It is not just a planner—it is a productivity hub that brings together:

- campaign and content planning,
- business and competitive intelligence,
- operational scheduling,
- performance visibility,
- and advisory support.

The goal is to make complex marketing and growth operations feel cohesive, actionable, and easy to follow.

## Why it matters

Teams often work across fragmented tools for strategy, publishing, analytics, and audits. `composio-agent` aims to reduce that friction by giving teams one place to see what matters most and move from ideas to results with confidence.

## Content calendar & draft approvals (Nepal SMB done-for-you slice)

The first end-to-end workflow that needs **no external API, account, or key**:
an operator drafts social posts for a client shop, the owner approves or
rejects them, and only approved drafts can be scheduled. Nothing publishes
from this workflow.

- UI: **Approvals** in the sidebar (`src/components/ContentCalendar.jsx`) —
  add a draft, or seed a deterministic 7-day starter plan for a client, then
  submit / approve / reject (with a fix note) / schedule.
- API (`server/contentCalendar.js`, mounted in `server/server.js`):
  - `GET /api/content?status=&clientName=` — list + status summary
  - `GET /api/content/calendar` — drafts grouped by day
  - `POST /api/content` — create draft (`clientName`, `title`, `caption`,
    `channel` facebook|instagram|tiktok, `language` en|ne|mixed, `scheduledFor`)
  - `POST /api/content/seed-plan` — 7 starter drafts for a client
  - `PATCH /api/content/:id` — edit (editing approved copy resets it to draft)
  - `POST /api/content/:id/transition` — `{action: submit|approve|reject|schedule|unschedule, actor, note, scheduledFor}`
- Rules enforced server-side: reject requires a note; scheduling requires
  prior approval and a valid date-time; every step is recorded in the item's
  audit `history`. Data persists to `server/content_calendar.json`
  (git-ignored local runtime data).
- Tests: `npm test` (Node's built-in runner, zero extra dependencies).

Run locally: `npm install`, then `npm run dev` (client + server on :5001).
The older Instagram/Composio/Ollama features still need their own keys/local
models; the approval workflow above works without them.

### Known limits / next steps
- Single-operator local JSON store: no login, roles, or multi-client tenancy yet.
- Approved+scheduled items are not yet handed to the publishing scheduler.
- Scheduled Instagram posts still store the Composio key at rest in
  `server/scheduled_posts.json` for the background daemon (now git-ignored and
  never returned by the API); migrate to a server-side env/secret store next.
- Several sidebar entries (Autopilot, Auto Replies, AI Memory) have no view yet.
