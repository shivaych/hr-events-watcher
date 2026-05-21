# HR Events Watcher — mylynk.ai

Finds **senior HR leaders at BFSI companies in India** who are **speaking at or attending HR conferences** (SHRM India, PeopleMatters TechHR, NHRD National Conference, ETHRWorld NexTech, World HRD Congress, and more). Drafts a personalized outreach opener that references their talk, appends each lead to a Google Sheet, and posts one Slack message per qualified lead.

Same architecture as the sibling `pain-signal-watcher`: Google Dorks via Serper.dev + OpenAI for parsing. **No LinkedIn account, cookies, or scraping** — everything runs on public APIs.

---

## How it works

1. **events.js** catalogs target HR conferences + their canonical names + organizer sites.
2. **queries.js** builds Google Dork queries per event:
   - LinkedIn posts where someone says they're speaking at $event
   - LinkedIn profile pages mentioning the event + a senior HR title
   - Event organizer's own site (agenda/speaker pages)
   - Plus cross-event sweeps ("CHRO summit", "BFSI HR conclave", etc.)
3. **Serper.dev** runs each query → returns post / profile / agenda URLs and snippets.
4. For LinkedIn results, a second Serper call resolves the speaker's profile via Google's index — gives a clean "Name - Title at Company" string.
5. **OpenAI (gpt-4o-mini)** extracts structured fields: `{name, job_title, company, event_name, session_title, session_topic, speaker_role, is_india, is_bfsi, is_speaking_signal}`.
6. **icp.js** qualifies each lead against the BFSI ICP (senior HR title + recognized BFSI brand at 1000+ employees). Same brand universe as the sibling project.
7. For **Qualified** leads only, OpenAI drafts a 2-3 sentence personalized opener referencing their session title or topic.
8. **seen_urls.json** dedupes across runs.
9. All Qualified + Needs Review leads → Google Sheet (`Event Speakers` tab).
10. Qualified leads also → one Slack message each (Block Kit format with profile + source buttons).

---

## One-time setup

### 1. Install Node.js
LTS from https://nodejs.org. Restart your terminal after.

### 2. Install dependencies
```bash
cd D:\Mylynk\hr-events-watcher
npm install
```

### 3. Get a Serper.dev API key
1. Sign up at https://serper.dev
2. Copy your API key.

### 4. Get an OpenAI API key
1. https://platform.openai.com → API Keys → Create new key
2. Recommended: a low spending limit; gpt-4o-mini is cheap (~$0.15/1M tokens). Outreach drafting adds maybe ~$0.001 per qualified lead.

### 5. Set up Google Sheets
1. https://console.cloud.google.com → create / reuse the `mylynk-scrapers` project
2. Enable the **Google Sheets API**
3. **IAM & Admin → Service Accounts** → Create one (or reuse the sibling project's SA) → Keys → Add Key → JSON
4. Save as `credentials.json` in this folder
5. Create / reuse a Google Sheet. The script will auto-create a tab named exactly: `Event Speakers`
6. Copy the Sheet ID from the URL (`docs.google.com/spreadsheets/d/THIS_IS_THE_ID/edit`)
7. Share the sheet with the service account's `client_email` (Editor access)

> Tip: you can use the **same sheet + service account** as `pain-signal-watcher`. The two scripts write to different tabs.

### 6. Set up a Slack incoming webhook
1. https://api.slack.com/apps → Create New App → From scratch → name it (e.g. "Mylynk Lead Watcher")
2. Pick your Slack workspace
3. **Incoming Webhooks** → Activate → Add New Webhook to Workspace → pick a channel (recommended: `#hr-event-leads`)
4. Copy the webhook URL (starts with `https://hooks.slack.com/services/...`)

### 7. Configure environment
```bash
copy .env.example .env
```
Fill in `.env`:
```
SPREADSHEET_ID=your_sheet_id
SERPER_API_KEY=your_serper_key
OPENAI_API_KEY=sk-...
SLACK_WEBHOOK_URL=https://hooks.slack.com/services/xxx/yyy/zzz
```

---

## Running

```bash
npm start              # full run (all events + queries)
npm test               # test run (first 4 queries only)
node scraper.js --no-slack   # full run but skip Slack posts (useful for backfill)
```

A full run takes ~8–12 minutes depending on how many results need profile lookups + AI extraction.

---

## Scheduling — GitHub Actions

The workflow at `.github/workflows/scrape.yml` runs **every Monday at 04:00 UTC (09:30 IST)** and commits the updated `seen_urls.json` back.

### One-time setup

1. **Create a GitHub repo** and push this folder. `credentials.json` and `.env` are gitignored.

2. **Encode `credentials.json` as base64** (PowerShell):
   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes("credentials.json")) | Set-Clipboard
   ```

3. **Add the secrets** in GitHub repo → Settings → Secrets and variables → Actions → New repository secret:

   | Name | Value |
   |---|---|
   | `SPREADSHEET_ID` | Your Google Sheet ID |
   | `SERPER_API_KEY` | From serper.dev |
   | `OPENAI_API_KEY` | From platform.openai.com |
   | `SLACK_WEBHOOK_URL` | Your incoming webhook URL |
   | `GOOGLE_CREDENTIALS_BASE64` | Base64 string from step 2 |

4. **Trigger a manual run** to verify: Actions tab → "HR Events Watcher" → Run workflow. Watch the logs.

---

## Adding a new event

Edit `events.js` — add an entry with name, aliases, organizer, optional `site:`. `queries.js` will automatically generate dork queries for it on the next run.

```js
{
  name: 'My HR Summit 2026',
  aliases: ['MyHR Summit'],
  organizer: 'MyHR India',
  site: 'myhrsummit.in',
  season: 'September',
}
```

---

## Output columns (Google Sheet — "Event Speakers")

| Column | Description |
|--------|-------------|
| ICP Status | Qualified / Needs Review / Disqualified |
| Name | Speaker full name |
| Role (Parsed) | Normalised job title |
| Company (Parsed) | Normalised employer |
| Raw Headline | "Title at Company" string |
| Industry | BFSI / Unknown |
| Event | Canonical event name |
| Session Title | Talk title if stated |
| Session Topic | 1-line topic if no exact title |
| Speaker Role | Speaker / Panelist / Keynote / Attendee |
| Outreach Hook | LLM-drafted personalized opener (Qualified only) |
| Profile URL | LinkedIn profile |
| Source Snippet | First 500 chars of the result snippet |
| Search Query | Which dork query found this |
| ICP Notes | Why Qualified / Disqualified |
| Scraped At | Timestamp |
| Source URL | Direct link to the post/page that mentioned them |

---

## Slack message format

One message per Qualified lead. Block Kit layout with:
- Header: `🎤 <Name> — <Event>`
- Fields grid: role, company, session, format
- Suggested opener: LLM-drafted, quoted
- Buttons: LinkedIn profile + Source page

---

## Troubleshooting

**`SERPER_API_KEY missing`** — check `.env` exists.

**0 results** — usually `seen_urls.json` has most matches cached. Delete it to re-scan from scratch.

**Everything disqualified** — check `icp.js`. A lead needs an ICP-matching title AND a recognized BFSI company.

**No Slack messages but sheet has Qualified rows** — check `SLACK_WEBHOOK_URL` is set; check the webhook hasn't been revoked.

**Lots of false positives** — the `is_speaking_signal` filter in `ai-parser.js` is the primary gate. Tighten the prompt if recap articles / generic HR posts are sneaking through.

**Rate limited on Serper** — Serper free tier is 2,500 queries/month. Each event in `events.js` generates 3–4 dork queries × ~10 results × maybe 1 profile lookup per LinkedIn result. With 9 events, a full run uses ~30 dork queries + ~50 profile lookups. Bump to a paid plan or trim `events.js`.

**Outreach hooks sound generic** — edit the `draftOutreach` prompt in `ai-parser.js`. You can give it specific Mylynk product details to weave in.
