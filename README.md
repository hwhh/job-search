# Job search dashboard

A private job-search dashboard that runs on your Mac: who needs your reply, where each company stands, what's
coming up, a calendar, a kanban pipeline, career-board matches scored against your CV and interview prep. All data stays on your machine
in `data/jobs.db` (SQLite), except for the model calls described under [Privacy](#privacy).

![Dashboard with demo data](docs/screenshot.png)

**macOS only for now:** job mail is read from the Mac Mail app. Other mail backends (IMAP, Gmail API) are not built.

## Setup

Needs Node 22.13 or newer, the Mac Mail app with your accounts in it, and [Claude Code](https://docs.anthropic.com/en/docs/claude-code)
or the [Codex CLI](https://github.com/openai/codex) installed and signed in.

```sh
git clone <this repo> && cd job-search
npm install --prefix web && npm run build   # once, and after changing web/
npm start                                   # http://localhost:4321; leave it running while you want updates
```

The first start shows made-up demo data and opens **Setup** (the gear button, any time later):

1. **Profile**: target roles, what you want (sent to the model to score roles), the places to match, US remote,
   whether you need H-1B sponsorship, and the path to your CV.
2. **Email**: checks that the dashboard may read Mail (macOS asks once) and lists your accounts and folders; untick
   folders never to read.
3. **AI model**: finds `claude` and `codex` on your PATH and lets you pick one and a model. No API key is stored.
4. **Companies**: the public Greenhouse, Ashby or Lever boards to poll; each new one is checked before it's added.
5. **LinkedIn**: how to turn on LinkedIn's notification emails (see below), and how many have arrived.

Save writes `config.json` (gitignored) and can clear the demo data. Defaults live in `config.example.json`
(no companies: you add your own); `config.json` holds your settings and wins over the defaults. Nothing runs in the background until you save.

The background jobs run inside `npm start`, on the intervals in `everyMinutes`. When you start it after a break,
any overdue job runs straight away. Set a job's interval to 0 in config.json to turn it off (a job you leave out
keeps its default). Nothing runs while it is closed, and nothing is installed on your Mac.

### LinkedIn

LinkedIn has no API that gives individuals their jobs or messages; "Sign in with LinkedIn" only returns basic
profile data, and scraping breaks LinkedIn's terms. So the dashboard reads LinkedIn's own notification emails: turn
on email for Messages and InMail, Job alerts and Job application updates (under Communications > Email in
LinkedIn's settings), sent to an address you have in Mail.

## What is automatic and what is manual

| Part | Automatic | Manual |
| --- | --- | --- |
| Career-board matches | `jobs/scan.mjs` reads the public Greenhouse, Ashby and Lever job feeds of the companies you chose in Setup (daily while running), keeps engineering roles in your places (and US remote if you want it), and skips any already on a pipeline card. `jobs/match.mjs` then has the model score each new role 1 to 10 against your CV and what you want, with a one-line reason (15 roles per call). A role is scored once, so a daily re-scan only pays for new roles (the first scan of a board costs about one call per 15 roles). A board that fails is skipped and named on the Suggestions tab. `jobs/tags.mjs` also has the model tag each company once with a sector (AI lab, AI product, fintech, ...) and stage (early-stage startup, late-stage startup, established) from its general knowledge: one call per 40 new companies, cached, retried by `npm run tags`. | Filter the table by sector, stage, fit, place and H-1B sponsorship (the search box also matches those tags, so "ai startup" works), then track or dismiss each match. Add companies in Setup. `npm run match` retries roles the model skipped. |
| LinkedIn | LinkedIn notification emails in Mail: job alert emails are recognised by sender and not sent to the model (their roles are not read yet); InMail, messages and application updates are linked to the open pipeline card for that company (`jobs/link.mjs`), logged on its activity, and repeats of one thread ("X is waiting for your response") fold into one. | Turn on LinkedIn email notifications for messages, InMail and job alerts, sent to an address you have in the Mail app. Applying and replying. There is no LinkedIn scraping: it breaks LinkedIn's terms. |
| Email | `jobs/mail.mjs` reads job-related mail from every account and folder in the Mac Mail app (read-only) every 15 minutes while running: mail from job sites, LinkedIn, Paraform, Google group-calendar invites and booking tools, mail whose subject reads like hiring or a calendar invite, and any mail from a person (or a recruiting firm) already in your job mail or that you wrote to about a job or in an intro/call thread ("Alex<>Sam"; not from webmail addresses). `jobs/parse.mjs` classifies it (lead, application, interview request, interview booked, interview cancelled, assessment, rejection, offer, recruiter message, or not a job) and reads its time of day, whether the sender is in-house or an agency, and the roles a recruiter pitches; `jobs/link.mjs` groups it into conversations (one person, or one LinkedIn thread) and ties each to the card for that company. An email that names no company, or only the recruiter's agency, joins the card the rest of its conversation is on. An email counts as replied when Mail flags it, when you sent its sender any mail afterwards, or for an invite when you accepted it (from the Sent folders, headers only), or when LinkedIn says they answered your reply. Nothing creates a card on its own: mail from a company with no open card is answered on the Inbox tab (below). Each Inbox row says whether you still owe a reply. A confirmation for a card you have is filed on that card's activity. Greenhouse has no API for candidates, so its emails are the integration. Fixed rules decide only the interview time from Google invites and recognise LinkedIn job alerts, which are not sent to the model. | Keep your accounts in the Mail app. Reply in Mail or LinkedIn, or mark a row Handled on the Overview or Inbox. Press "Draft reply" on a row under "Needs your reply" or "Your turn" to have the model write a reply (steer it with a one-line hint, edit it), then "Copy and open reply in Mail": the text goes on your clipboard, Mail opens its own reply to that message, and you paste and send it yourself. The dashboard never sends or deletes mail; Mail may keep the reply window's draft until you send or discard it. |
| Company and interview intel | `jobs/research.mjs` writes a company overview and interview brief for companies you're interviewing with: as soon as a card moves past Applied (recruiter screen onwards), and daily while running for any brief that failed or is over 21 days old (4 per run). Open any card on the board to see it, or press "Research now" there for any other company. | Check the sources: briefs come from public write-ups and are often low confidence. |
| Prep plan | "Brush up next" ranks topics by your confidence and how many open interviews test them. | Rate topics 0 to 5 and tick problems off. |
| Pipeline | A kanban board (10 newest cards per column, "Show more", search). A card with people waiting on your reply shows a rose dot and "N waiting · names". An ask belongs to the card it is linked to if that is open (the linked card wins unless the email names a different employer that isn't the sender's own firm; mail naming only the sender's own recruiting firm keeps its client card), else to its company's single open card (`jobs/graph.mjs`, `board` on each conversation). | Everything you enter about a role. |
| Today | The tab the dashboard opens on, from the same rules (`web/src/lib/today.ts`, no model): **Interviews today** still to come; **Reply first**, the top 5 of Needs your reply, offers first, then interview requests and assessments, then companies you are in process with, longest waiting first within each; **Due on your cards**, next steps and follow-ups due today or already past; **Prep for tomorrow**, tomorrow's interviews. Empty sections are hidden. | Work down the list. Click an interview or step to open its card; "more in Inbox" for the rest of the replies. |
| Inbox | The same conversations as the Overview, read from `jobs/graph.mjs`, as compact rows: **Your turn** (with the Pipeline card's stage, found the same way, and "via firm · N people" when a recruiting firm writes for another company, Open in Mail or LinkedIn messages, Handled, Draft reply); **Booked, no card**, interviews coming up (Calendar app or booking mail) at a company with no open card; **Cold pitches**, recruiters who wrote first and you have no reply to (hidden until you open the list, grouped by recruiting firm, each marked "No reply seen", or "on your board" with the card's stage when you already have a card at that company); and **personal** LinkedIn notices, behind a count. | Add card on a booked row (one Screen card with the interview as its next step; never overwrites a card that exists). Not interested on a pitch, or on a whole firm's pitches shown together (it dismisses just the pitch emails, never a booking; a new email brings the person back). Handled on a personal notice (dismisses just its notices). |
| Overview | Three answers from one set of rules (`jobs/graph.mjs`, no model; `node jobs/graph.mjs --counts` prints them as numbers): **Needs your reply**, the people whose turn it is: one row per person or firm (one recruiter on LinkedIn, by email and through a booking tool is one row) with an open ask in the last 30 days that you haven't answered, a booking confirmation or rejection closing an earlier one. A Calendar event closes an interview request or message too, when it is on the ask's card, at its company or names the person in full, and you booked it after the ask came (the first Calendar read that stored it; a moved event keeps that time) or the call took place after it; an assessment or offer stays until you answer it. It is your turn when the ask is an interview request, assessment or offer, or when you've already replied to them or they're on a Pipeline card in process and they wrote last; a cold recruiter pitch is not, and a LinkedIn note that you both work at a company is counted as personal. LinkedIn rows link to LinkedIn messages, since replies there never reach Mail; **Status**, each company as lead, applied, in process, offer or rejected from its cards, mail and calendar, with the agency recruiters writing about it; **Upcoming**, interviews in the next 14 days from the Calendar app, and from interview mail when the calendar has nothing that day. | Open in Mail and reply, or mark a row Handled. Click a company or interview to open its card. A row's stage chip is the card it resolves to (`board`), so it agrees with the Pipeline; a row from a recruiting firm that isn't the employer reads "via firm" and "· N people" when several of its people write to you (`via`). |
| Calendar | A month view of interviews (from the Calendar app, below, and from parsed Mail; a booking and its reminder show once), other dated job emails, next-step dates on cards, and follow-up days. Each day lists its items by time, untimed ones last; a past step stays on its own day. | Set next-step dates on cards. |
| Calendar app | `jobs/calendar.mjs` reads the Mac Calendar app (read-only, every account you added there) once an hour while running, 30 days back and 60 ahead, and keeps only events about your search: an event goes on a card when an attendee is someone whose mail is on that card, an attendee's address is at that company's domain, or its title names the company; an event on no card is kept when an attendee at a work address is someone from your job mail (a recruiter with no card yet) or its title reads like an interview. Everything else in your calendar is never stored. Calendly and Cal.com bookings arrive through their emails (see Email). Calendar answers slowly, so a run takes a few minutes; repeating events show once, at their first date. | Allow access when macOS asks the first time. See events on each card's window, the Calendar tab and Upcoming. Nothing is ever changed in your calendar. |
| Search | Press Cmd+K (Ctrl+K), or Search in the header, from any tab. It finds cards (company, role, notes, activity), job mail, the named people tied to a company (recruiters and in-house contacts, never a team mailbox; Enter opens the company's card when it has just one open card, else the Inbox), suggestions, company briefs and Calendar items, grouped by type. Every word you type must appear. Enter opens the item where it lives: the card window (mail with no card opens the Inbox), the Suggestions table narrowed to that role, or the Calendar on that day. The search runs in the browser over data the page already has, so nothing is sent anywhere. | Type and press Enter. |

## Privacy

Everything is stored locally in `data/jobs.db` and `config.json`, both gitignored. The server listens on
127.0.0.1 only and accepts writes only from the dashboard itself. The only data that leaves the machine:

- job-related email text (not LinkedIn job alerts), sent to the model CLI you picked to classify it. That call has no tools, so nothing an email says can make the model read your files: Claude Code runs with every tool off; Codex has no such switch, so its shell, image viewer, web search, connected apps, plugins and your own Codex config (its MCP servers) are turned off instead;
- your CV (email addresses and phone numbers removed) and what you want, with public job postings, to score roles;
- when you press "Draft reply": that conversation's emails (the newest five), your CV (email addresses and phone numbers removed), the card's company, title, stage and next step, and your hint, to the model;
- company names, to the model for interview research. That call can search and read the web and nothing else, so nothing a web page says can make the model read your files or use your connected accounts: Claude Code runs with only its two web tools; Codex keeps web search, with the same things turned off as above;
- requests to the public Greenhouse, Ashby and Lever job feeds.

The dashboard never sends or deletes mail. It opens a reply window in Mail only when you ask.

## Email details

The dashboard reads job mail from the Mail app, so any account you add there (Outlook.com, Gmail, iCloud) is
covered with no extra sign-in. Microsoft no longer lets personal Outlook.com accounts connect over IMAP without an
Azure app registration, which personal accounts often can't create; Mail already has Microsoft's approval.

1. Add your accounts in **System Settings > Internet Accounts** (or Mail > Settings > Accounts) and let Mail sync.
2. Press **Check Mail** in Setup. macOS asks to let your terminal control Mail: allow it.
3. From then on the running dashboard syncs every 15 minutes. It opens Mail if it is closed. The first sync reads
   the last 14 days (`mail.lookbackDays`); later ones read only mail since the one before (with a day's overlap) and
   skip the body of mail already stored, so each takes Mail seconds.
4. Optional, once: `npm run mail:backfill` sweeps the last 365 days of every folder (Work, Deleted Items, …) and
   files past mail on your cards; past applications with no card stay out of the way. Mail
   older than 14 days is history: it never asks for a reply. Reading a year of mail takes Mail several
   minutes, and classifying hundreds of emails takes a while more (8 per model call).

`mail.skipMailboxes` lists folders never read (Drafts, Gmail's "Important" view; set in Setup). Sent folders are always read for replies, subjects and recipients only.
`mail.backfillOnlyMailboxes` lists folders only the backfill reads: Gmail's "All Mail", the one place archived Gmail
lives, takes Mail minutes to search. Mail archived in Gmail after the backfill is picked up only if it reached the
inbox first, which the 15-minute sync reads.

## Files

- `config.example.json` defaults; `config.json` (yours, gitignored) overrides them
- `server/` the local server, Setup checks (`setup.mjs`), demo data (`demo.mjs`), (127.0.0.1 only; writes accepted only from the dashboard itself), job timers and SQLite store
- `jobs/` scan, match, mail, parse, research, reply (`reply.mjs` drafts a reply and opens Mail's own reply window through `mail-reply.js`), the board feeds in `boards.mjs` and the place and title filters in `fit.mjs`
- `test/` `npm test`: runs the real mail, parse, link, match and reply jobs on a throwaway data folder, faking only the model CLI and the Mail app
- `web/` the dashboard (React, shadcn/ui); readiness topics and problems are in `web/src/lib/readiness.ts`

## License

MIT, see [LICENSE](LICENSE).
