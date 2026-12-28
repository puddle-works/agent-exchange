# 0003: startLead bounds every call, and leaves no record of its own naming a lead it ended

## Status

Decided 2026-12-24 in commit d6da0f8: `startLead` bounds every call and leaves
no record of its own naming a lead it ended. The repository records no choice id
or decider for it. Built in agent-exchange 2026.12.24.1 (commit d6da0f8) and
carried into 2026.12.24.2; published by 2026.12.24.3 at the latest. It answers
issues [#8](https://github.com/puddle-works/agent-exchange/issues/8),
[#9](https://github.com/puddle-works/agent-exchange/issues/9),
[#10](https://github.com/puddle-works/agent-exchange/issues/10) and
[#12](https://github.com/puddle-works/agent-exchange/issues/12), low findings
from earlier code reviews.

## Context

`startLead` and `handAndStartLead` run inside one puddlerouter phrase, which the
router allows 15 s. Only `hc run` (10 s) and each herdr-app call (3 s) were
bounded. The `hc ls` and `hc get` calls before the start had hc's default 30 s,
and the tab step could take 9.5 s across its four herdr-app calls. The README
still said the 10 s bound kept a phrase inside 15 s, which was no longer true in
the worst case.

Two rare failures could also leave a lead record naming a terminal that
`startLead` had just ended:

- When a replaced record couldn't be committed because git's `index.lock` stayed
  stuck, the restore went through git too, so it failed the same way and the new
  text stayed in the working tree (#8).
- When the new lead wrote its own record but didn't commit it within the
  retries, `startLead` ended a healthy lead and left the lead's uncommitted
  record behind (#9).

Either way the next `startLead` refused, saying the record has uncommitted
changes.

## Decision

- The `hc ls` and each `hc get` that `startLead` makes are bounded at 3 s.
- The tab step's herdr-app calls share one 3 s deadline. The second read after
  0.5 s happens only if more than 0.5 s is left.
- The README no longer promises 15 s. It lists each bound and says that a slow
  tool can still push a phrase past it. A guaranteed 15 s would need one
  deadline across Capture's read and `hc run` too, and that would cut normal
  runs short to cover a rare slow one.
- A replaced record's old text is read before it is overwritten. If the commit
  fails, the record is restored from git, which keeps a record the new lead
  committed meanwhile; only if git can't restore it is the old text written back
  directly.
- After the retries, a record the lead wrote naming its own terminal is
  committed by `startLead` itself, and the lead is kept. If that commit fails
  too, `startLead` checks once more whether the lead has committed the record
  itself, and keeps the lead if so. Otherwise the lead is ended and the record
  is unstaged and removed, but only if it isn't in `HEAD`, so a committed record
  is never deleted. One case is left as it was at 2026.12.23.1: if the lead
  commits its record and then changes it again before `startLead`'s fallback
  commit fails, the lead is ended although `HEAD` names it, its change stays
  uncommitted, and the next `startLead` refuses ("has changes that aren't
  committed") until the owner commits or removes that change. Nothing is lost,
  and no second lead starts. A record naming another terminal is left alone.
- `hc kill` and `hc rm`, when a lead is ended, are bounded at 3 s each.

## Consequences

- The normal phrase is unchanged, at about 2 s. The worst case is shorter but
  still over 15 s, and the README says so.
- A slow `hc` that takes more than 3 s to list or describe terminals now makes
  `startLead` refuse ("Can't tell whether … is live") instead of waiting. Run
  the phrase again once hc answers.
- After a failed record commit, the exchange is left as it was even with a stuck
  `index.lock`, so the next `startLead` can run, except in the case above where
  the lead itself left an uncommitted change to its record.
- The tests cover each case with a fake git, hc and herdr-app and a fake clock;
  none needs Herdr or a Mac.
