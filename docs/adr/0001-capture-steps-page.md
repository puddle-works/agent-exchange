# 0001: The Capture steps for a factory build are a public page here

## Status

Decided 2026-12-09 in commit 2eabdcd (issue #13): the Capture steps for a
factory build are a public page in this package until loop-exchange exists. The
repository records no choice id or decider for it. Proposed in #13.

## Context

Factory's build skill takes every Capture command, from getting the agreed spec
to recording a build result, from a quick start that only one team could read.
Capture and Factory share no code, only versioned file contracts, and Factory's
README is kept free of other tools on purpose. So a team that installs Capture
and Factory from the registry had no written way to carry a request from Agreed
to a recorded build.

Capture's ADR-0027 gives this wiring to loop-exchange, which isn't built yet.
agent-exchange already hands work between Capture and Factory, and it is public.

## Decision

agent-exchange publishes the Capture steps as
[`docs/capture-steps.md`](../capture-steps.md), written from Capture's public
README, its methods and the two file contracts. Factory's skill links to it by
URL. The page uses only Capture's own methods, so it works with or without the
exchange, and it keeps the section names the skill already refers to.

## Consequences

- A new team can run the whole path from public pages.
- When Capture changes a method this page uses, the page needs the same change.
  Each step was checked by running it against Capture 2026.12.06.1.
- The page moves to loop-exchange when that repository exists, and Factory's
  link moves with it.
- The page isn't shipped in the extension package; people read it on GitHub.
