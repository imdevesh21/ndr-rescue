# NDR Rescue

Saves failed cash-on-delivery shipments for Dellivery. When a delivery fails, an agent chats with the customer in English, Hinglish, Hindi or Tamil, agrees a fix, and writes it to the TMS exactly once. The ops team watches every chat and can take over.

Built for India AI Open, Round 2 (Forward Deployed Engineer).

## How it works

```
TMS feed (poll + webhook)
      │
      ▼
conversation.service ──► rules.ts / address.ts ──(unclear?)──► Gemini, masked text only
      │                         │
      │                         ▼
      │                  machine.ts: what to say, what to write
      ▼
writeback.service ──► tms.client (rate limit, retries, Idempotency-Key) ──► TMS
      │
      ▼
Postgres: chats, timeline, queued writes ──► ops console and customer chat
```

| Read this | For |
|---|---|
| `src/agent/machine.ts` | Every decision the agent makes |
| `src/agent/rules.ts`, `address.ts` | Reading messages in four languages |
| `src/agent/mask.ts` | Hiding personal details |
| `src/tms/tms.client.ts`, `writeback.service.ts` | Surviving the TMS, and exactly-once writes |
| `src/conversation.service.ts` | One message from start to finish |
| `docs/discovery.md`, `docs/decisions.md` | Scope, metrics and trade-offs |

## Run it

Needs Node 22.9 or newer.

```
npm install
npm --prefix web install
```

Copy `.env.example` to `.env`, then:

```
npm run tms:check
```

This tests the client against the real sandbox. With no `TMS_API_KEY`, it creates one and prints the line to add to `.env`. Then:

```
npm run build
npm start
```

Open http://localhost:3000, enter your `OPS_PASSWORD`, and choose **New test delivery** to play the customer.

## Test it

```
npm test
npm run eval
npm run smoke
```

- `npm test`: unit tests and whole-app tests against a TMS that fails, loses answers and limits calls.
- `npm run eval`: plays the 300 sample chats and our harder set through the test hooks, then checks what landed in the TMS. It also reports AI cost per rescue when `GEMINI_API_KEY` is set.
- `npm run smoke`: plays 10 chats and prints them against a running server and the real TMS sandbox, then reads each shipment back. For the live site: `npm run smoke -- https://your-site.vercel.app`

## Test hooks

On when `EVAL_HOOKS=true`.

```
POST /api/eval/conversations                 {"awb", "tms_api_key"}  → {"conversation_id", "messages": [{"text"}]}
POST /api/eval/conversations/{id}/messages   {"text"}                → {"messages": [{"text"}]}
```

The reply comes back after any TMS write has finished. If the TMS stays down through every retry, the agent says so, and the write is queued under the same key.

## Deploy to Vercel

1. Run `npm run vercel:env`. It writes `.env.vercel` with every setting the live site needs, except the database.
2. In Neon, create a project in Singapore. Paste its pooled connection string after `DATABASE_URL=` in `.env.vercel`. Do not put it in `.env`, or your laptop will write to the live database.
3. Push this repo to a public GitHub repo. `.gitignore` keeps both env files out.
4. In Vercel, import the repo. Paste all of `.env.vercel` into **Environment Variables**, then deploy. `vercel.json` sets the rest.
5. Test it: `npm run smoke -- https://your-site.vercel.app`
6. In GitHub, under **Settings > Secrets and variables > Actions**, add the variable `SITE_URL` (your live address) and the secret `CRON_SECRET` (from `.env.vercel`).

Step 6 keeps polling, reminders and queued writes going. Vercel's free plan runs scheduled jobs only once a day, so `.github/workflows/tick.yml` calls `/api/cron/tick` every few minutes instead. Opening the ops console also moves them along.

Tables are created on first start. `render.yaml` is there if you ever want an always-on server.

## Brand rules

`config/brands.json` sets the tone, allowed actions and languages for each brand. Anything not listed uses `default`.
