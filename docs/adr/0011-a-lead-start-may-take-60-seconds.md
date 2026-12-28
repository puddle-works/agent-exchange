# 0011: A lead's start may take 60 seconds, or what the instance sets

## Status

Decided 2026-12-27: a lead's `hc run` start limit is the instance setting
`startTimeoutMs`, 60 s when unset (T777-1 a), and this version is built by the
one agent-exchange writer after #233 and #757 (T777-2 a). T777-1 (a) and T777-2
(a) are the recommended choices in Capture request
8e89aa02-d0ad-41cf-9fdc-39f7c848b866, version 1 (issue #777), the spec it was
built to. puddlerouter's 15 s is left as it is, the manager's call Y690 (a),
which the owner can reverse. Built and published in agent-exchange 2026.12.27.3.

## Context

- `startLead` and `handAndStartLead` bounded the lead's `hc run` at a fixed 10 s
  (ADR-0003), chosen to fit inside puddlerouter's 15 s for a phrase. A run not
  confirmed in that time was ended and removed.
- Herdr is sometimes slow to confirm a start. A direct start of the same lead
  took 10.3 s and worked, and on 23 and 26 Dec ten normal starts were ended by
  the 10 s limit.

## Decision

- T777-1 (a): the limit is a setting on the instance, `startTimeoutMs`, in
  milliseconds. Unset, it is 60000 (60 s), so instances made before this version
  get 60 s with no edit. Values from 10000 to 600000 are accepted; anything else
  is refused when the instance is created. `swamp behavior edit` stores such a
  value unchecked; `swamp behavior validate` and every method run refuse it
  until it is fixed (ADR-0016, Y772 a).
- Both `startLead` and `handAndStartLead` use it for their `hc run`. A start
  confirmed in time gets its tab and lead record as before. One that isn't is
  stopped. If the stopped `hc run` exits nonzero, which is how Deno reports a
  stop unless hc catches it, the start is ended and removed and the answer names
  the limit used. If it still exits 0, its exit 0 and its output are kept and
  read as hc's answer, and the answer names no limit. Until 2026.12.27.6 a
  stopped start's answer didn't name it: Deno reports a stopped run as exit 143,
  which the answer didn't count as the limit (ADR-0016).
- Y690 (a): puddlerouter's 15 s is left as it is. A start that takes longer than
  the phrase's 15 s may leave the router with no answer to show. If the router
  leaves the run going, the lead still starts and is recorded. Saying the phrase
  again while that start is still waiting for Herdr can start a second lead,
  because only a terminal hc already shows as live stops a new one. So the
  README tells the owner to wait until the start's limit has passed (60 s unless
  set), or to ask "are the leads alive" first; once the lead is live, saying the
  phrase again names it and starts nothing. Changing puddlerouter would be a
  separate request.
- T777-2 (a): this version is built by the one agent-exchange writer, after #233
  and #757 (2026.12.27.1 and 2026.12.27.2).

## Consequences

- Slow starts that the 10 s limit ended now succeed.
- A start that really fails is reported up to 60 s later than before, or as late
  as the instance's setting allows.
- When the router stops waiting, the owner sees no answer for that phrase and
  learns of the lead with "are the leads alive", or by saying the phrase again
  once the start's limit has passed. A repeat while the start is pending can
  start a second lead; refusing a labelled lead that is still starting is left
  for a later version.
- The start-lead phrase's run is limited to 2 minutes (its workflow's
  `maxWallClock`, unchanged), and its other steps take time too, so a start
  limit above about 100 s is for direct `startLead` and `handAndStartLead`
  calls, not the phrase; the README's example uses 90 s (AX777V2-2).
- `invokeAndParse`'s own timeouts are unchanged.
