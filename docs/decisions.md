# Decisions and trade-offs

**1. The AI reads, code decides.** Gemini fills in a small form: intent, day, slot. A state machine (`src/agent/machine.ts`) decides what to say and write. We give up free-flowing replies, and get behaviour we can test and explain.

**2. Rules first, Gemini second.** Most messages are short and predictable, so rules handle them instantly and for free. Gemini gets unclear or complicated ones. If Gemini is down, the agent asks a clarifying question.

**3. Fixed reply templates in four languages.** No customer can talk the bot into a refund or discount, because it cannot write its own sentences. The cost is less natural wording.

**4. Addresses never go to Gemini.** Legal bans addresses in third-party AI logs, and masking an address would remove what we need from it. So `address.ts` reads them. Unusual formats may need another question or a person.

**5. Nothing is written before a yes.** Opt-out is the only exception.

**6. Exactly-once writes.** The action and its Idempotency-Key are saved before the call. A lost answer is retried with the same key, and an error after a lost answer is checked by reading the shipment back. A unique index in Postgres allows only one active re-attempt per failed delivery.

**7. The bot never changes a booked re-attempt.** We do not know if a second one replaces the first. A person can replace it in the console, and it counts as a wrong reschedule.

**8. Address fixes do not book a slot by themselves.** The sample chats expect only the address update. If the customer also gives a day, both are written, address first.

**9. STOP is saved on our side before we call the TMS.** If the TMS is down, we still never message that person again.

**10. Opt-out in test chats follows the shipment, not the phone.** The sandbox gives a new test shipment the phone number of a seeded one, so one test's STOP could silence another chat. Live chats follow the phone, stored as a hash.

**11. Polling as well as the webhook.** Karan said the webhook drops events. A webhook only tells us which AWB to read, so a fake one cannot inject data.

**12. Questions are answered from the shipment only.** Status, amount, item, who we are, and the pincode on file. For anything else the agent says it does not know and offers a person. It does not guess courier policy, such as leaving a parcel with a neighbour.

**13. Vercel, so no always-on process.** Several short-lived servers may run at once, so nothing important lives in memory. The chat lock, the rate limit and the job lock are rows in Postgres. Background work runs in short bursts: polling saves its page after each step and carries on in the next burst.

**14. GitHub Actions as the clock.** Vercel's free plan allows a scheduled job only once a day. GitHub calls our job endpoint every 5 minutes, sometimes a little late. On a paid plan, Vercel's own scheduler would replace it.

## Known limits

- `npm run eval` uses a mock TMS. `npm run smoke` plays a few chats against a running server and the real sandbox.
- No quiet hours, and no deletion schedule for old chats.
- The harder test set was written by us, and the rules were then improved against it. Expect a lower score on new chats.
