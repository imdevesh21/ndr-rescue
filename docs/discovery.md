# Discovery note: Dellivery NDR rescue pilot

Sources: Ritu Malhotra's client brief, the kick-off call, 2,000 NDR events and 300 sample chats.

## The problem

About 18% of cash-on-delivery shipments fail on the first attempt. A 40-person desk in Gurugram calls customers from a spreadsheet and reaches about 35% of them, usually after the courier has already marked the parcel for return. Each return costs the brand ₹150 to ₹200, and brands are leaving over it.

The failures have different causes, but they all get the same slow phone call. In the 2,000 events:

| Reason | Share | What fixes it |
|---|---|---|
| Not reachable | 38% | A day and slot the customer picks |
| Address issue | 23% | House number, landmark, checked pincode |
| Asked for later | 14% | The day they wanted |
| Refused, or "not ordered" | 13% | One clear question, then a clean return |
| Cash not ready | 12% | Online payment, or a new day |

## Users

- **Customer:** wants one short chat in their own language. 31% have no preferred language on file, and Hinglish is never recorded as one.
- **NDR desk (Fatima's team):** needs to see every chat, step in, and fix mistakes.
- **Ops head (Ritu):** needs the rescue rate, and the cost per rescue for finance.
- **TMS team (Karan) and couriers:** need no double bookings and no overload. Couriers are penalised for duplicates.
- **Legal and brands:** no personal data in third-party AI logs, STOP is final, no promises about money.

## Today and in the pilot

**Today:** failed attempt → spreadsheet → a call, often too late → someone updates the TMS.

**Pilot:** failed attempt → chat within minutes → customer confirms → TMS updated once → the desk handles exceptions only.

## Success metrics

| Metric | Today | Target in 4 weeks | How we measure it |
|---|---|---|---|
| RTO rate, pilot brands | 31% | Below 24% | Returned ÷ shipped, from the TMS |
| Re-attempt success | Not known | Above 70% | Delivered ÷ re-attempts booked |
| Contacted within 30 minutes | Not known | Above 95% (our proposal) | First message time − failed attempt time |
| Median time to resolve | Not known | Under 2 hours | In the console |
| Cost per rescue | Not known | Under ₹10 | AI cost is in the console. Message fees must be added |
| Double bookings | Has happened | 0 | More than one active re-attempt per failed delivery |

"Rescued" in our console means the customer agreed and the TMS accepted it. It is an early sign, not proof of delivery. RTO rate and re-attempt success need the courier's final result.

**Week 1 of a real rollout:** record the unknown baselines first, on two brands, with a similar group still handled by phone. Each day, check wrong reschedules, reply rate by language, handovers and opt-outs.

## Scope

**In:** all five failure reasons; English, Hinglish, Hindi and Tamil; new slot, address, prepaid, return, opt-out; one reminder; ops console with takeover; per-brand rules.

**Out, and why:**
- **Real WhatsApp:** needs business approval and approved message templates. The web chat has the same flow.
- **Payment links:** the TMS sends them.
- **Discounts or refunds:** brands do not allow them.
- **Voice calls:** higher risk and consent questions. Chat should prove itself first.
- **Changing a booked re-attempt by bot:** a person decides, because the courier may get the parcel twice.

## Risks

| Risk | What we do |
|---|---|
| Lost TMS answers cause double bookings | Saved Idempotency-Key, read-back check, and a database rule allowing one active re-attempt |
| Agent books the wrong day | It reads the day and date back and waits for a yes. The timeline shows each step |
| Personal data reaches the AI | Addresses are read by our own code. Everything else is masked first |
| "Stop wasting my time" is taken as an opt-out, or a real STOP is missed | Separate rules and tests for both |
| TMS limit of 30 calls a minute | Shared limiter, live chats first. Full rollout needs a higher limit |
| Webhook drops events | We also poll every page |
| Messages at night | Not handled yet. Agree quiet hours with Legal before go-live |

## Questions for Dellivery

1. Does a second re-attempt replace the first in the TMS, or add to it?
2. Can we get final delivery results back, to measure re-attempt success?
3. What are the quiet hours, and how long may we keep chats?
