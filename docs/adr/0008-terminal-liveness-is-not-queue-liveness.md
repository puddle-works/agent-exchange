# 0008: A terminal's "live" is not the work queue's "alive"

## Status

Decided 2026-12-27 in commit 2fb25ef: the `terminals` method reports a terminal
as live or not live, never in the work queue's words alive or blocked. The spec
copy for request e3223bfc v1 records no recommended choice or decider for it.
Built in agent-exchange 2026.12.27.1 and first published in 2026.12.27.2. It
answers Capture request e3223bfc-3d3e-431f-98b1-7b8ddb86d776, version 1 (Factory
issue #233). Its last Consequences bullet, on a blocked agent's worst case, is
superseded by ADR-0015 in 2026.12.27.5.

## Context

- The owner checked by hand, in five sessions, whether each lead and helper was
  still running (`hc get`), which tab showed it, and which request it was on.
  The agreed spec asks for one read that reports each lead and helper terminal,
  live or not, with its exchange record and its tab.
- This package already has two ideas of a running agent. `startLead` and
  `cancel` call a Herdr terminal live when `hc get` shows it `live` and its
  foreground program is not a shell, so a lead back at its prompt or gone is not
  live. The work queue (ADR-0002) records `alive` or `blocked` from a claimer's
  own heartbeat and never looks at a terminal.
- A terminal can be live while its queue job's heartbeat says `blocked`, and a
  queue job can be `alive` for an agent that runs in no Herdr terminal at all.

## Decision

- The new `terminals` method reports terminals only, in the words "live" and
  "not live", by the same rule `startLead` uses. It never says "alive" or
  "blocked", which stay the queue's words for what a claimer reports.
- It does not join terminals to queue jobs: the queue lives on a hub this method
  doesn't read, and a heartbeat is a claim, not a check.
- It covers terminals labelled `role=lead` or `role=helper`, plus any terminal a
  lead record names, so a recorded lead that hc no longer has shows as not live.
  Reviewer and worker terminals are left out: `invokeAndParse` starts and ends
  them within one turn.
- A terminal joins its lead records by the `terminal: <address>` first line, the
  record `startLead` writes. Helpers have no record and say so.

## Consequences

- "Are the leads alive" answers from hc and the exchange alone, with no model
  call and no write.
- A lead the window shows in a tab but that hc reports as back at its shell is
  "not live": the answer reflects the agent, not the pane.
- When `hc ls` or any `hc get` fails, the answer says so and lists nothing,
  instead of guessing which terminals are live.
- A record naming an old terminal stays in the exchange; each run reports it as
  not live until a new lead replaces the record.
- The same request asks that an agent stuck on a dialog is reported as blocked
  within a minute. `invokeAndParse` was not changed for it in 2026.12.27.1;
  ADR-0015 changed it in 2026.12.27.5 (see the end of this bullet). A trust
  prompt that stops the first message is reported as soon as `hc run` answers.
  An agent that `hc wait` reports as `blocked` fails at that wait, but if hc
  doesn't end a wait when the agent becomes blocked, the 60 s wait runs out
  first and the screen read takes up to 3 s, so the worst case is about 63 s (65
  s if hc's wait hangs). The owner chose to record this rather than shorten the
  waits (Y657 (a), 27 Dec 2026): shorter waits mean more hc calls on every turn,
  for a case that is rarer than the trust prompt. Superseded by ADR-0015 in
  2026.12.27.5: the owner had the worst case brought under a minute (Y739 a), so
  the wait checks in every 30 s, and the worst case, counting the kill and rm
  this bullet left out, is 44 s (47 s in a review round).
