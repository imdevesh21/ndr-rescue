# Walkthrough prep

Practise these in your own words, with the code open.

## Role-play: a wrong reschedule, explained to Ritu

1. **Own it.** "Yes, this parcel went out on the wrong day. Here is what happened."
2. **Show it.** Open the shipment's timeline: what the customer said, what the agent understood, what it read back, the yes, and the TMS result.
3. **Name the cause.** Usually one of three: the agent misread the day and the customer said yes without checking; the customer changed their mind later; or the TMS or courier run was wrong.
4. **Fix this one.** Take over the chat, book the right slot with "replace", and tell the courier hub.
5. **Stop the next one.** Add the message to `data/hard_conversations.jsonl`, fix the rule, run `npm run eval`. The console tracks how often ops has to correct a booking.

Do not blame the customer or "the AI", and do not promise it can never happen again.

## Questions to be ready for

- **The TMS booked it but the answer was lost. What happens?** Same key, retried. See `writeback.service.ts`, then the test "the answer to a write is lost every time".
- **What if the server crashes in the middle?** The action was saved before the call. The worker finishes it with the same key.
- **Two "yes" messages together, on two servers?** A lock per chat, stored in Postgres, plus a unique index that allows one active re-attempt.
- **Why not let the LLM write the replies?** Brands were billed for a promised discount. Templates cannot promise one.
- **How do you keep addresses away from Gemini?** Our own code reads them. The test "Gemini sees masked text only" checks what is sent.
- **"Stop wasting my time": opt-out or not?** Not. It closes politely. STOP opts out.
- **How would this handle all 2,000 brands?** The TMS limit comes first: 2,000 events is 40 pages, more than a minute of calls. The locks and limiter are already in Postgres, so more servers can run side by side.
- **What did you leave out?** Real WhatsApp, voice, quiet hours. Reasons are in `discovery.md`.

## What to measure in week 1

Baselines first, with a similar group still handled by phone. Then: wrong-reschedule rate, re-attempt success by reason, RTO rate against the phone group, reply rate by language, handovers and opt-outs.

## Cost, for finance

The console shows AI cost per rescue. On real WhatsApp, message fees are extra and will probably be the larger part, so add the current rate before promising it stays under ₹10.
