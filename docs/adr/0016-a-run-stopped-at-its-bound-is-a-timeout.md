# 0016: A run stopped at its bound that exits nonzero is a timeout, and a bad edit is caught at validate and run

## Status

Decided 2026-12-27: a run its bound stops that exits nonzero is reported as exit
-1 naming the limit, while a stopped run that exits 0 keeps exit 0 and its
output, which are read as an answer; and the edit itself is not made to refuse a
bad `startTimeoutMs`; both are the owner's choice for the #777 fix round (Y772
a), after acceptance of 2026.12.27.3 against Capture request
8e89aa02-d0ad-41cf-9fdc-39f7c848b866, version 1. It corrects two claims in
ADR-0011. Built and published in agent-exchange 2026.12.27.6.

## Context

- ADR-0011 said a start that isn't confirmed within `startTimeoutMs` is ended
  and removed, and the answer names the limit. Acceptance found the first true
  and the second false: the answer read "hc couldn't start a lead on
  request-43-v1: exit 143. Nothing was started."
- Every outside program runs with a bound. When the bound runs out, Deno stops
  the program with SIGTERM and reports exit 143, or whatever a program that
  catches the signal exits with. It does not throw. The package named the limit
  only for exit -1, which it gave a program that couldn't start at all, and the
  unit tests passed only because their stand-in `hc` returned -1.
- ADR-0011 also said a `startTimeoutMs` outside 10000 to 600000 is refused when
  the instance is created or edited. Acceptance found create refuses it, but
  `swamp behavior edit` stores it without complaint, from stdin and through
  `$EDITOR`, because swamp's edit doesn't run the model's checks. After a bad
  edit, `swamp behavior validate` and every method run refused the value, so it
  never took effect.

## Decision

- Y772 (a): a run its bound stops that exits nonzero is reported as exit -1,
  with "stopped at its N s limit (exit C)" and anything the program wrote to
  stderr, like a run that couldn't start. A stopped run that exits 0 keeps exit
  0 and its output, which are read as an answer. So a lead start that runs out
  of time and exits nonzero names `startTimeoutMs`, and every other caller that
  treats -1 as "may not have happened", such as Capture's move to building, now
  sees such a stopped swamp run that way too.
- Only the package's own bound counts: a program that exits 143 by itself, not
  stopped by the bound, keeps exit 143, and a start that ends that way names no
  limit.
- The tests run stand-in `hc` programs through the real runner and stop them:
  one dies from the signal and one catches it and exits 143, as the acceptance
  stand-ins did.
- Y772 (a): the edit itself is not made to refuse a bad value, which would need
  a swamp change. The README and ADR-0011 say instead that create refuses it,
  that `swamp behavior edit` stores it unchecked, and that
  `swamp behavior validate` and every method run refuse it until it is fixed.

## Consequences

- A start that runs out of time and exits nonzero says so, with the limit, for
  both `startLead` and `handAndStartLead`.
- The stderr text of a stopped run that exits nonzero changes, from the
  program's own text to the "stopped at its … limit" line followed by that text.
- An owner who edits in a bad `startTimeoutMs` learns of it from
  `swamp behavior validate` or the next run, not from the edit.
- A stopped run that exits 0 is still read as an answer; a program that catches
  the stop and prints a valid answer before exiting 0 is believed.
