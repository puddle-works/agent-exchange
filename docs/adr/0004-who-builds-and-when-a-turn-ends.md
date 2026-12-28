# 0004: A building request is someone else's, a late reply fails, and a claim key finds a retried claim

## Status

Decided 2026-12-24 in commit 380c38c: a building request is someone else's, a
late reply fails, and a claim key finds a retried claim; the owner's Y468 (a)
and Y556 (a) added to the first of these on 2026-12-26 (commits c5a1c9b and
c37bf7d). Built in agent-exchange 2026.12.24.2; published by 2026.12.24.3 at the
latest. It answers issues
[#23](https://github.com/puddle-works/agent-exchange/issues/23),
[#20](https://github.com/puddle-works/agent-exchange/issues/20) and
[#24](https://github.com/puddle-works/agent-exchange/issues/24). The manager
took the choices below for Mark on 24 Dec 2026 under AUTO-REC (a): AX20-3 a,
AX20-6 a, AX24-KEY a and AX24-LIST a. They are listed for him under "Taken for
you".

## Context

- Capture's `building` status is how builders mark a request as taken, but
  `handAndStartLead` handed and started a lead on a `building` request as if it
  were free, so two builders could work on one request (#23).
- `invokeAndParse` accepted a reply that it first saw after the turn's deadline,
  and committed a reviewer's verdict from it (#20, item 6). Without
  `wallTimeoutMs`, the 25-minute default starts before `hc run` and cuts the
  last wait to the time left, which is a little tighter than before (item 3).
- On the queue, a tool whose claim answer was lost and that claimed again got a
  second job, and `list` returned every job's full body (#24).

## Decision

- `handAndStartLead` refuses a `building` request that this exchange hasn't
  claimed, naming it, unless `allowBuilding: true` is passed. That covers a
  request with no handoff here and, since 2026.12.26.1 (Y468 a, the owner's own
  answer, after review round 2 found the gap), one whose handoff is still open:
  every path in this exchange claims before it moves a request to `building`, so
  building with an open handoff means another builder ran `start_building`. A
  request whose handoff here is claimed, and which pick-up or its own lead has
  since moved to `building`, is led as before, so long as Capture's record shows
  the owner (`captureAs`) moved it there; otherwise it is refused the same way
  (Y556 a, after review round 4). A lead's brief tells it to stop if its request
  isn't agreed; a lead on a `building` request is told it may go on.
- A reply first seen after the deadline, in the reply file or on the screen,
  fails the turn, so no verdict is committed from it. The default's clock keeps
  starting before `hc run`. `wallTimeoutMs` runs from 1 s to 1 hour.
- `claim` takes an optional `claimKey`. Claiming again with a key the same login
  holds a live claim under, in the same queue, returns that job. A claim without
  a key behaves as before. A claim whose lease has run out isn't found by its
  key, so the claimer claims afresh.
- `list` answers with summaries (no body, named values or result) unless `full`
  is set.

## Consequences

- An owner who really wants a second build of a request already in `building`
  runs `handAndStartLead` with `allowBuilding: true`; the one-phrase recipes
  never pass it.
- A slow agent that writes its reply just after its deadline loses the turn
  instead of recording it. Capture asks again.
- Tools that relied on `list` returning bodies must pass `full=true`. Jobs saved
  by 2026.12.23.1 read as before, with no claim key.
- Threads sharing one login are still not protected from each other; the key
  only stops a retry claiming twice. The README says so.
