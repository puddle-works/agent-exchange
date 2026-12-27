# 0011: A lead's start may take 60 seconds, or what the instance sets

## Status

Accepted (2026-12-27). Built in agent-exchange 2026.12.27.3, not yet published.
It answers Capture request 8e89aa02-d0ad-41cf-9fdc-39f7c848b866, version 1
(issue #777), and records its recommended choices T777-1 and T777-2 and the
manager's call Y690 (a) on puddlerouter's 15 s, which the owner can reverse.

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
  is refused when the instance is created or edited.
- Both `startLead` and `handAndStartLead` use it for their `hc run`. A start
  confirmed in time gets its tab and lead record as before. One that isn't is
  ended and removed as before, and the answer names the limit used.
- Y690 (a): puddlerouter's 15 s is left as it is. A start that takes longer than
  the phrase's 15 s may leave the router with no answer to show, but the method
  keeps going: the lead still starts and is recorded, and saying the phrase
  again names the live lead and starts nothing. Changing puddlerouter would be a
  separate request.
- T777-2 (a): this version is built by the one agent-exchange writer, after #233
  and #757 (2026.12.27.1 and 2026.12.27.2).

## Consequences

- Slow starts that the 10 s limit ended now succeed.
- A start that really fails is reported up to 60 s later than before, or as late
  as the instance's setting allows.
- When the router stops waiting, the owner sees no answer for that phrase and
  learns of the lead by saying the phrase again or with "are the leads alive".
- `invokeAndParse`'s own timeouts are unchanged.
