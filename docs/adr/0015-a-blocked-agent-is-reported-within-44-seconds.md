# 0015: A blocked `hc wait` fails a turn within 44 s, and a review round within 47 s

## Status

Decided 2026-12-27: the check-in is 30 s, so, when `hc wait` answers `blocked`
and each hc call stops at its bound, `invokeAndParse` fails the turn within 44
s, and `reviewRound`, which then runs one more `hc get`, fails the round within
47 s. An agent blocked at a dialog before its first message is reported only
once `hc run` answers, which can take the rest of the turn's time. It answers
the #233 fix round the owner asked for (Y739 a), and supersedes the last
Consequences bullet of ADR-0008 (Y657 a). Built in agent-exchange 2026.12.27.5;
published by 2026.12.27.6 at the latest.

## Context

- #233's AC2 asks that an agent stuck on a trust prompt is reported as blocked
  within a minute.
- `invokeAndParse` waits for an agent with `hc wait --timeout 60`, so it checks
  in once a minute. If hc doesn't end a wait when the agent becomes blocked, the
  wait runs its full 60 s before it says `blocked`.
- ADR-0008 put the worst case at about 63 s and kept it (Y657 a). It left out
  that the turn also runs `hc kill` and `hc rm`, at up to 3 s each, before it
  fails, and that a hung wait is cut at 65 s: 74 s if every call runs to its
  bound. Acceptance measured 60.06 s, over the minute.

## Decision

- The check-in is 30 s (Y739 a). `hc wait` answers `blocked` at the latest at
  its 30 s check-in, plus hc's own lag. A wait hc doesn't answer at all is cut
  at 35 s; that fails the turn as an hc failure ("hc wait failed (exit -1)"),
  not as blocked.
- A `blocked` answer is followed by `hc read`, `hc kill` and `hc rm`, at 3 s
  each, before the turn fails; a cut wait goes straight to `hc kill` and `hc rm`
  (35 + 3 + 3 = 41 s). The worst case is a `blocked` answer just inside the
  wait's 35 s: `invokeAndParse` fails a turn with a blocked agent within 35 +
  3 + 3 + 3 = 44 s, 16 s under a minute.
- `reviewRound` then runs one `hc get` (3 s) to check the reviewer is gone, so a
  blocked reviewer in a review round is reported within 47 s, 13 s under a
  minute.
- Two tests run a blocked turn and a blocked review round with the instance's
  real check-in, add up each hc call's bound as the real hc runner applies it,
  and fail above 44 s and 47 s. At the old 60 s check-in the turn's sum is 74 s.

## Consequences

- A turn makes one `hc wait` call per 30 s instead of per minute: twice as many
  check-ins on a long turn, each of them cheap.
- The bounds hold as long as each hc call stops at its bound. A call is stopped
  with SIGTERM at its bound; an hc that ignores it, or leaves a child holding
  its output open, could run longer. That was so before this change too, and is
  for the live check of `docs/herdr-commands.md`.
- A trust prompt before the first message is still reported as soon as `hc run`
  answers. How long `hc run` takes to answer is hc's own; the `hc run` bound is
  the turn's time left.
- No setting changes. The exact hc and herdr-app commands and the fields read
  are listed in `docs/herdr-commands.md`, so they can be checked against a live
  Herdr.
