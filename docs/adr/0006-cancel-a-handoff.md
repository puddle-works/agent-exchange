# 0006: A handoff can be cancelled, and a live lead is ended only when asked

## Status

Decided 2026-12-24 in commit dc69b06: a handoff can be cancelled, and a live
lead is ended only when asked (AX16 a). Built and published in agent-exchange
2026.12.24.3. It answers issue
[#16](https://github.com/puddle-works/agent-exchange/issues/16). The manager
took AX16 (a) for Mark on 24 Dec 2026 under AUTO-REC (a); it is listed for him
under "Taken for you".

## Context

A claimed handoff had no way to stop when its Capture request was withdrawn or
the work was abandoned. `close` needs a recorded build result, so it can't
truthfully close work that was never built. Capture request #90 (Beads issue
tracking) was claimed as request-90-v1, then withdrawn, and stayed claimed. A
factory lead may still be running on such a handoff, and a cancel must not claim
it stopped the lead when it didn't.

## Decision

- A new record, `cancel.md`, marks a handoff cancelled. It holds the reason and
  `lead: none found` or `lead: <terminal> stopped`, and never a build result.
- `cancel(to, handoff, reason, stopLead?)` cancels an open or claimed handoff.
  For a handoff to factory it looks for a live lead first, by the lead record
  and the handoff label. A live lead refuses the cancel unless `stopLead` is
  true. With it, the lead is ended and checked again; a lead still live, or an
  `hc` that can't tell, refuses the cancel. Nothing is written when it refuses.
- A cancelled handoff can't be claimed, isn't listed or picked up, and
  `startLead` and `handAndStartLead` start nothing on it.
- Cancelling again changes nothing and answers with the first cancel. A closed
  handoff, whose build is recorded, can't be cancelled.

## Consequences

- Withdrawn or abandoned work ends with a committed record that says why,
  separate from a finished build.
- A lead is never ended without the owner asking, and the answer always says
  whether one was found and whether it was stopped.
- If `stopLead` ended the lead but `cancel.md` can't be committed, such as when
  `index.lock` is stuck, the error names the stopped lead and says the cancel
  isn't recorded. Cancelling again records it with `lead: none found`, because
  the lead has already ended (review R1 at 9e83599). If `hc` can't tell after
  the kill whether the lead ended, nothing is cancelled and the error says so.
- After `stopLead`, the lead record still names the ended terminal. Nothing
  reads it again, because the handoff is cancelled.
- A new version of the request is handed as a new handoff, as before.
- `reason` is data (`.meta({ data: true })`), as it is committed as given; see
  ADR-0010 (Y716 review F3).
