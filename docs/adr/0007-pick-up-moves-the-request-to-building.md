# 0007: Picking up a handoff moves its request to building in Capture

## Status

Accepted (2026-12-26). Built in agent-exchange 2026.12.26.1, not yet published.
It answers issue
[#25](https://github.com/puddle-works/agent-exchange/issues/25). Mark chose
AXSYNC-3 (a): pick-up has to set Building, and if it doesn't, add it here.

## Context

- Capture's `building` status is how builders mark a request as taken, and the
  owner's rule is that picking up a request moves it to Building.
- Pick-up ("pick up the last thing from capture", `run` with 0) claimed a
  handoff but never touched Capture: the extension only read Capture
  (`data query`, `list_requests`, `export_outcome_spec`). `handAndStartLead`
  asked the lead it started to run `start_building`, so Building depended on an
  agent following its task, and plain pick-up starts no lead at all.
- On the Desk, #615 was handed and claimed on 22 Dec 2026 and Capture still
  showed it as agreed four days later.
- The agreed spec keeps `start_building` in this extension's reach: only the
  Capture steps after it (`record_build_result` and the rest) are the lead's.

## Decision

- Once a claim is committed, both pick-up paths and `handAndStartLead` run
  Capture's `start_building --input id=<request> --input as=<captureAs>` for a
  request Capture shows as agreed. A request already `building` is left alone.
- Capture is told only after the claim is in the exchange's history, so a
  request never shows as building with no claim behind it.
- A refusal (for example, the owner isn't a builder in Capture's people list, or
  the agreed spec has nothing to release it on), or an answer that doesn't show
  `building` is reported in the answer: "Capture didn't move #N to building:
  <Capture's reason>". A call cut at its 8 s bound says Capture may not have
  moved it, since swamp may have written the change before the cut. The claim
  stays and nothing is undone. Saying "pick up the last thing from capture"
  again would claim the next request instead, so pick-up's answer ends that line
  with 'To try again, say "start a factory lead for #N".' (`handAndStartLead`
  runs `start_building` again for a claimed request Capture still shows as
  agreed.)
- When `start_building` fails (not a timeout), Capture is read again. If it now
  shows the request as `building`, another builder started it in the moment
  between this exchange's read and its `start_building`. The claim stays, no
  lead is started, and the answer says "Another builder moved #N to building
  first, so this exchange won't build it". It warns that while the claim stays,
  "start a factory lead for #N" would lead that builder's build, and gives the
  command to cancel the handoff. Pick-up's answer then gives no retry or next
  step. Review round 3 of this version found that both phrases otherwise led
  that build (Y526 a, the owner's own answer).
- `handAndStartLead` runs `start_building` only for a handoff it has just
  claimed or finds claimed. A cancelled or closed handoff's request is left as
  it is, so stopped work never shows as building.
- When `start_building` worked, `handAndStartLead` tells the lead that the
  request is building and to skip `start_building`. When Capture refused and
  still shows the request as agreed, the lead still starts and is told to run
  `start_building` itself.
- The go-ahead in every new `syn.md` now says pick-up moves the request to
  building, and that a lead stops only if the request is neither agreed nor
  building. Without that change, a lead started later with `/lead` on a handoff
  pick-up had moved to building would read "stop if it isn't agreed" and stop.
- The go-ahead also tells a lead to stop when the request is building but the
  handoff had no `syn-ack.md` when the lead found it. This exchange always
  claims before it moves a request to building, so that state means another
  builder ran `start_building` (as ADR-0004 treats it), and a `/lead` that
  claims an open handoff itself must not take that build over. Review round 1 of
  this version found the gap.

## Consequences

- Capture shows a picked-up request as Building at once, whether or not a lead
  is started, and the Capture page and `list_requests` agree with the exchange.
- Each pick-up makes one more Capture call, about 0.8 s on the Desk and bounded
  at 8 s like the read. A phrase normally takes about 3 s, inside puddlerouter's
  15 s. In the worst case the fallback pick-up now makes four bounded Capture
  calls in a row (up to 32 s, from 24 s). The claim is committed before
  `start_building` starts, so a run cut by the router loses only its answer.
- `run` with a number (hand only, no claim) still doesn't touch Capture's
  status.
- `handAndStartLead` refuses a `building` request this exchange hasn't claimed
  (ADR-0004, widened in this version from "hasn't handed" to "hasn't claimed"):
  pick-up only moves a request it has just claimed, so an open handoff on a
  `building` request is another builder's.
- A handoff whose request Capture refuses to move stays claimed while Capture
  shows it as agreed. The answer says so, so the owner can fix the cause and say
  "start a factory lead for #N", which tries `start_building` again while
  Capture still shows the request as agreed. If Capture shows it as `building`
  by then, the answer says another builder moved it first and no lead starts.
- One risk remains that a re-read can't close. A claim left agreed by another
  refusal (such as the owner not being a builder in Capture's people list) can
  be started later by a different builder. Saying "start a factory lead for #N"
  after that finds the handoff claimed and the request `building`, which is the
  same state as this exchange's own build, so the lead is told it may go on.
  This extension can't tell who started the build, so the owner should cancel or
  retry such a claim soon. The claim kept after a lost race is in the same
  state, which is why its answer warns against the lead phrase and gives the
  cancel command.
- A lead still relies on reading its brief for the other-builder stop: when
  `/lead` claims an open handoff itself, nothing in this extension checks it.
