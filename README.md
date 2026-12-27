<p><img src="public/logo.svg" alt="EduCRM" height="40"></p>

EduCRM is an admissions CRM for an Indian business school. Counsellors answer students on WhatsApp, SMS, email, calls, video, web chat and walk-ins from one desk.
Student phone numbers and emails stay sealed: staff never see them, and student data opens only on registered office browsers on the office network.
Every record opened is written to a tamper-evident register, and students can see who opened their details and stop all contact.

**Live demo:** _link to be added_

The demo runs on free plans (Vercel Hobby and Neon Free). After a quiet spell the database sleeps, so the first page can take a few seconds and shows a "waking up" note. All student data is synthetic. Reviewer sign-in details are in the submission form, never in this repository.

---

## Contents

- [What you need](#what-you-need)
- [Run it on your computer](#run-it-on-your-computer)
- [Demo accounts](#demo-accounts)
- [Environment variables](#environment-variables)
- [npm commands](#npm-commands)
- [Folder layout](#folder-layout)
- [Common problems](#common-problems)
- [Architecture](#architecture)
- [Main features](#main-features)
- [Security model](#security-model)
- [Real and simulated](#real-and-simulated)
- [Deploy on Vercel with Neon](#deploy-on-vercel-with-neon)
- [AI tools used](#ai-tools-used)
- [Open source used](#open-source-used)

## What you need

| App | Version | Link |
|---|---|---|
| Node.js | 22 or newer (includes npm) | https://nodejs.org/en/download |
| Git | Any recent version | https://git-scm.com/downloads |
| Docker Desktop | Any recent version. Runs the local Postgres database | https://www.docker.com/products/docker-desktop/ |
| A browser | Current Chrome, Edge, Firefox or Safari | |

No Docker? Use a free Neon database instead (https://neon.tech): create a project and use its connection string as `DATABASE_URL` in step 4.

A Groq API key is optional (https://console.groq.com/keys). Without it, "Draft reply" uses built-in rules instead of AI.

## Run it on your computer

These commands work in Terminal (macOS, Linux), PowerShell and Command Prompt (Windows).

**1. Get the code**

```bash
git clone https://github.com/vaibhavporwal01/educrm.git
cd educrm
```

**2. Install packages**

```bash
npm install
```

**3. Create your settings file**

macOS and Linux:

```bash
cp .env.example .env.local
```

Windows (PowerShell or Command Prompt):

```bash
copy .env.example .env.local
```

**4. Fill in `.env.local`**

Open `.env.local` in any text editor.

- `DATABASE_URL`: for the Docker database in step 5, use
  `postgres://postgres:localdev@localhost:54329/educrm`
  (or paste your Neon connection string).
- `CONTACT_ENC_KEY`, `CONTACT_HASH_KEY`, `SESSION_SECRET`, `GATEWAY_APP_SECRET`: each needs its own random value. Run this once per variable and paste the output:

  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  ```

- `DEMO_PASSWORD`: any password. Every demo account signs in with it.
- `REVIEWER_MODE`: leave as `true` on your computer.
- `REVIEWER_CODE`: any word or phrase. You type it once to register your browser.
- `GROQ_API_KEY`: optional; leave empty if you don't have one.

Keep the same `CONTACT_ENC_KEY` and `CONTACT_HASH_KEY` after seeding. Contacts are encrypted with them, so changing them means seeding again.

**5. Start the database** (skip if you use Neon)

Open Docker Desktop and wait until it says it is running. Then:

```bash
npm run db:local
```

This starts a Postgres 16 container called `educrm-pg` on port 54329. Running it again later restarts the same container.

**6. Create the tables and the sample data**

```bash
npm run migrate
npm run seed
```

The seed writes 490 synthetic students, the staff accounts and about 3,500 messages. It takes up to a minute.

**7. Start the app**

```bash
npm run dev
```

**8. Open it**

Go to http://localhost:3000.

**9. Sign in and register the browser**

1. Sign in with `priya@example.com` and your `DEMO_PASSWORD`.
2. The app asks you to register this browser. Enter your `REVIEWER_CODE` and a name for the browser, such as "My laptop".
3. Your desk opens. On `localhost` you count as inside the office.

To see the student side, open http://localhost:3000/phone in another window. It's a simulated phone: send a WhatsApp as a student and watch it arrive on the desk.

For a production build instead of the dev server: `npm run build`, then `npm start`.

## Demo accounts

All accounts use the `DEMO_PASSWORD` you set.

| Role | Email | What they see |
|---|---|---|
| Counsellor | priya@example.com | Their own students. Priya owns the six demo students on `/phone` |
| Counsellor | rahul@, nisha@, imran@, kavya@, aditya@example.com | Their own students |
| Team lead | arjun@example.com, kavita@example.com | Their team's students, team workload, pipeline, analytics |
| Manager | sunil@example.com | Everyone, devices, networks, overview, register |

## Environment variables

| Variable | Needed | What it is |
|---|---|---|
| `DATABASE_URL` | Yes | Postgres connection string. Local Docker or Neon (pooled) |
| `CONTACT_ENC_KEY` | Yes | 32 random bytes, base64. Encrypts phone numbers and emails (AES-256-GCM) |
| `CONTACT_HASH_KEY` | Yes | 32 random bytes, base64. Keyed hash used to match a contact without decrypting it |
| `SESSION_SECRET` | Yes | Random value. Signs session tokens |
| `GATEWAY_APP_SECRET` | Yes | Random value. Signs the simulated provider webhooks |
| `DEMO_PASSWORD` | Yes | Password for every synthetic staff account |
| `REVIEWER_MODE` | Yes | `true` lets people register their own browser and network with the code. `false` in real use: a manager approves each browser |
| `REVIEWER_CODE` | When `REVIEWER_MODE=true` | The code for registering a browser or network |
| `GROQ_API_KEY` | No | Turns on AI summaries and draft replies |
| `TEST_DATABASE_URL` | No | Database for `npm test`. Defaults to the Docker one on port 54329. Tests refuse a neon.tech address |

## npm commands

| Command | What it does |
|---|---|
| `npm run dev` | Start the app in development mode at http://localhost:3000 |
| `npm run build` | Build for production |
| `npm start` | Run the production build |
| `npm run db:local` | Start (or create) the local Postgres container `educrm-pg` |
| `npm run migrate` | Apply the SQL files in `db/` that haven't run yet |
| `npm run seed` | Replace the sample data. The access register is never deleted |
| `npm test` | Run all tests against the local Docker database |
| `npm run typecheck` | Check TypeScript types |
| `npm run migrate:local`, `npm run seed:local` | macOS and Linux only: same as above, but read `.env.development.local` first, so you can keep a local database URL there and a Neon one in `.env.local` |

## Folder layout

```
src/
  app/            Pages and API routes (Next.js App Router)
    (office)/     Staff screens: desk, students, pipeline, follow-ups, walk-in, team, overview, analytics, register
    api/office/   Staff API. Every route goes through the six checks
    api/gateway/  Signed webhook for messages from the (simulated) providers
    api/auth/     Sign-in, browser registration, reviewer network
    phone/        Simulated student phone
    receipt/      Student's access receipt
    enquire/      Public enquiry form and web chat
  components/     React components
  lib/            Server logic: gate, sessions, sealing, gateway, register, AI
  proxy.ts        Security headers and content security policy
db/               SQL migrations, applied in order
scripts/          migrate and seed
tests/            Vitest unit and integration tests
public/           Logo and app icons
docs/             Security note, tech stack brief, cost per user
```

## Common problems

| Problem | Fix |
|---|---|
| `npm run db:local` says Docker isn't running, or "Cannot connect to the Docker daemon" | Open Docker Desktop, wait until it shows "running", then run the command again |
| Port 54329 is already in use | Something else holds the port. Stop it, or remove the old container with `docker rm -f educrm-pg` and run `npm run db:local` again |
| Port 3000 is already in use | Run on another port: `npm run dev -- -p 3001` and open http://localhost:3001 |
| `migrate` or `seed` fails with `ECONNREFUSED`, or the app says "Can't reach the database" | Check `DATABASE_URL` in `.env.local`. For Docker it must be `postgres://postgres:localdev@localhost:54329/educrm` and the container must be running (`docker ps`). For Neon, use the pooled string including `?sslmode=require` |
| Sign-in works but the screen says you are outside the office | The app only counts `localhost` as the office. Open http://localhost:3000, not your network IP. From another device, enter the reviewer code on that screen: it adds your current network |
| Forgotten reviewer code | It is `REVIEWER_CODE` in `.env.local` (on Vercel, in the project's environment variables). Change it there and restart the app |
| Wrong password five times | That account is locked from your network for 10 minutes |
| "Too many students opened" lock | Opening more than 30 students in 10 minutes locks the session. Sign out and in again |

## Architecture

```mermaid
flowchart LR
  subgraph Office["Office browser"]
    Desk["Staff screens<br/>(desk, lists, analytics)"]
    Key["Device key<br/>(non-exportable)"]
  end
  subgraph Student["Student side"]
    Phone["/phone<br/>(simulated WhatsApp, SMS,<br/>email, calls, video)"]
    Form["/enquire<br/>(form and web chat)"]
    Receipt["/receipt<br/>(who opened my details)"]
  end
  subgraph App["Next.js on Vercel"]
    Gate["Office gate<br/>session, device, signature,<br/>network, role, register"]
    Gateway["Gateway<br/>signed webhooks, sealing"]
    AI["AI assist<br/>(names and contacts removed)"]
  end
  DB[("Postgres<br/>(Neon or Docker)<br/>encrypted contacts,<br/>hash-chained register")]
  Groq["Groq<br/>openai/gpt-oss-120b"]

  Desk -- "signed request" --> Gate
  Key -. signs .-> Desk
  Phone -- "signed webhook" --> Gateway
  Form --> Gateway
  Receipt --> DB
  Gate --> DB
  Gateway --> DB
  Gate --> AI
  AI -. optional .-> Groq
```

## Main features

- **One desk for every channel.** WhatsApp, SMS, email, calls, video, web chat, enquiry form and walk-ins land in one timeline per student, matched by sealed contact.
- **Reply rules.** Waiting time and reply-due on every student, quiet hours (9 PM to 9 AM IST), the WhatsApp 24-hour template rule, SMS by template only, a required call outcome after every call.
- **Pipeline** with stages, lost reasons and stage history. **Follow-ups** page with Today, Overdue, This week and Done.
- **Details panel:** source, interest, documents checklist (no uploads), internal notes that are never sent, follow-ups.
- **Team lead:** unassigned students with a suggested counsellor, workload, reassigning with a reason.
- **Manager:** overview, devices and networks, the access register with a chain check.
- **Analytics** in SQL over live data: funnel, sources, reply times, counsellor results.
- **Student access receipt:** a student sees which staff opened their record and why, and can stop all contact.
- **AI assist** (optional): a summary, next step and draft reply, in the student's language, only when a counsellor clicks.
- **Reviewer mode** for shared demos: register a browser with a code, reset a demo student from `/phone`, and sample data that stays fresh.

## Security model

Every staff request passes six checks on the server, in this order:

1. **Signed in.** The session is live and not locked.
2. **Registered browser.** The browser holds a private key that the page can't export. A stolen password or copied cookie fails elsewhere.
3. **Signed request.** Each request is signed, expires after 2 minutes and works once.
4. **Office network.** The caller's IP must be in a registered office network (IPv6 by /64).
5. **Role.** Counsellors reach their own students, leads their team, managers everyone. Out-of-scope records answer 404.
6. **Recorded.** Allowed and refused actions go into the access register.

Other protections:

- Phone numbers and emails are encrypted at rest (AES-256-GCM). The API only returns masked forms such as `••••• ••210`. There is no reveal button for any role. Numbers and emails typed in messages are sealed before saving, and staff can't send them.
- No export. Lists stop at 25 rows. Opening more than 30 students in 10 minutes locks the session and alerts the team lead.
- The register is append-only (database triggers refuse UPDATE, DELETE and TRUNCATE) and each entry is hash-chained to the one before.
- AI prompts never contain names, phone numbers or emails, and AI output with contact details is thrown away.
- Security headers and a strict content security policy on every page.

Honest limits:

- Nothing stops someone photographing a screen. A name and time watermark helps trace it.
- Someone with full database owner rights could rebuild the whole register. In real use, copy its latest hash somewhere else every day.
- A device key protects against stolen passwords and cookies, not against malware running on that same office computer.
- Daily backups, a second sign-in factor and an outside security test are needed before real use. The demo has none of them.
- Reviewer mode lets anyone with the code register a browser and add their network. It exists for the demo. Set `REVIEWER_MODE=false` in real use.
- Whoever holds the server's environment variables can decrypt contacts.

More detail: [docs/security-note.md](docs/security-note.md).

## Real and simulated

| Part | Status |
|---|---|
| Enquiry form, web chat, walk-in desk | Real |
| WhatsApp, SMS, email, calls, video | **Simulated.** The `/phone` page plays the student. Messages go through the same signed gateway a real provider would call; WhatsApp payloads follow Meta's webhook format. No real messages are sent and no number is ever dialled. Calls and video have no audio |
| AI assist | Real when `GROQ_API_KEY` is set, otherwise rule-based |
| Students, staff, messages | Synthetic sample data. Sample numbers start with 00000 and can't be dialled |

## Deploy on Vercel with Neon

1. Create a free project at https://neon.tech and copy the **pooled** connection string.
2. Put that string in `DATABASE_URL` in your local `.env.local`, with the other values filled in, and run:

   ```bash
   npm run migrate
   npm run seed
   ```

3. At https://vercel.com, import the GitHub repository. Framework: Next.js (detected).
4. In the project's Settings, Environment Variables, add every variable from the table above with the **same values** as your `.env.local`. The contact keys must match the ones used to seed.
5. Deploy. `vercel.json` places the functions in Singapore (`sin1`) to sit near an Indian office.
6. Open the site, sign in, and register the browser with the reviewer code. In real use, set `REVIEWER_MODE=false` and add the office's real networks.

## AI tools used

| Tool | Used for |
|---|---|
| Claude | Planning, screen design, documents and slides |
| Claude Code | Writing and testing the code |
| Groq, model `openai/gpt-oss-120b` | Inside the app: conversation summary, next step and draft reply, only when a counsellor clicks. Names and contacts are removed first, and a person always checks and sends |

## Open source used

| Package | Licence | Used for |
|---|---|---|
| [Next.js](https://github.com/vercel/next.js) | MIT | Web framework |
| [React](https://github.com/facebook/react), React DOM | MIT | User interface |
| [postgres](https://github.com/porsager/postgres) (Postgres.js) | Unlicense | Database driver |
| [Zod](https://github.com/colinhacks/zod) | MIT | Input validation |
| [Lucide](https://github.com/lucide-icons/lucide) (lucide-react) | ISC | Icons |
| [server-only](https://www.npmjs.com/package/server-only) | MIT | Keeps server code out of the browser |
| [Tailwind CSS](https://github.com/tailwindlabs/tailwindcss), @tailwindcss/postcss | MIT | Styles |
| [TypeScript](https://github.com/microsoft/TypeScript) | Apache-2.0 | Language |
| [Vitest](https://github.com/vitest-dev/vitest) | MIT | Tests |
| [tsx](https://github.com/privatenumber/tsx) | MIT | Runs the migrate and seed scripts |
| [Playwright](https://github.com/microsoft/playwright) (playwright-core) | Apache-2.0 | Browser checks during development |
| [IBM Plex Sans](https://github.com/IBM/plex), IBM Plex Sans Devanagari | SIL Open Font License 1.1 | Fonts, loaded through `next/font` |
| [PostgreSQL](https://www.postgresql.org/) 16 (Docker image `postgres:16-alpine`) | PostgreSQL License | Database |
| @types/node, @types/react, @types/react-dom | MIT | Type definitions |

No code or templates from other projects were copied.
