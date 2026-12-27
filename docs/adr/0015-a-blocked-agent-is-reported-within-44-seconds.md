# 0015: A blocked agent is reported within 44 seconds

## Status

Accepted (2026-12-27). Built in agent-exchange 2026.12.27.5, not yet published.
It answers the #233 fix round the owner asked for (Y739 a), and supersedes the
last Consequences bullet of ADR-0008 (Y657 a).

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

- The check-in is 30 s (Y739 a). One `hc wait` runs at most 30 s, cut at 35 s.
- The worst case before a blocked agent is reported is the wait's 35 s plus
  `hc read`, `hc kill` and `hc rm` at 3 s each: 44 s, 16 s under a minute.
- A test runs a blocked turn with the instance's real check-in, adds up each hc
  call's bound as the real hc runner applies it, and fails above 45 s. It fails
  at the old 60 s (74 s).

## Consequences

- A turn makes one `hc wait` call per 30 s instead of per minute: twice as many
  check-ins on a long turn, each of them cheap.
- A trust prompt before the first message is still reported as soon as `hc run`
  answers. How long `hc run` takes to answer is hc's own; the `hc run` bound is
  the turn's time left.
- No setting changes. The exact hc and herdr-app commands and the fields read
  are listed in `docs/herdr-commands.md`, so they can be checked against a live
  Herdr.
