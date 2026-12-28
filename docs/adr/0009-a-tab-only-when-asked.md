# 0009: A terminal gets a tab only when asked

## Status

Decided 2026-12-27 in commit 2fb25ef: a terminal gets a tab only when the owner
runs `giveTab`, and no phrase calls it. The spec copy for request e3223bfc v1
records no recommended choice or decider for it. Built in agent-exchange
2026.12.27.1 and first published in 2026.12.27.2. It answers Capture request
e3223bfc-3d3e-431f-98b1-7b8ddb86d776, version 1 (Factory issue #233).

## Context

- Leads started without a pane are hard to find, and the owner gave them tabs by
  hand. `startLead` and `handAndStartLead` already give a new lead its own tab
  with `herdr-app do terminal.keep` and read the window back.
- The agreed spec allows one change only: when asked, a live pane-less terminal
  gets a tab. Everything else, including "are the leads alive", must change
  nothing.
- A recipe that both reported and gave tabs would rearrange the window every
  time someone asked a question about it.

## Decision

- `terminals` and the "are the leads alive" recipe only read: hc, the exchange's
  lead records and one `herdr-app ls`.
- A separate method, `giveTab(terminal)`, gives one named terminal a tab. It
  takes an address or a name, and uses the address `hc get` gives for both the
  window check and the keep, since the window lists terminals by address. It
  refuses a terminal that isn't live or whose liveness hc can't tell, keeps
  nothing when a tab already shows it or the window can't be read, and reports
  the tab only when the window reads it back after the keep.
- No phrase calls `giveTab`; the owner runs it by name, once per terminal.

## Consequences

- Asking about the leads never moves a pane or opens a tab.
- Giving tabs to several terminals takes one `giveTab` per terminal.
- A keep that herdr-app accepts but the window doesn't list yet is reported as
  no tab, with `hc attach <terminal>`, so the answer never claims a tab nobody
  saw.
