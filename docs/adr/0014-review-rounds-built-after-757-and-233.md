# 0014: Review rounds are built after #757 and #233, by one writer

## Status

Decided 2026-12-27: `reviewRound` is built after #233 and #757, by the one
agent-exchange writer (T765-3 a), and stacked on #777 as 2026.12.27.4, the
coordinator's call. T765-3 (a) is the recommended choice in the assumptions of
Capture request 1d2d2d86-cdd9-444a-ba06-8e56b7c60370, version 1 (issue #765,
specHash d60b9452), the spec it was built to. Built in agent-exchange
2026.12.27.4; published by 2026.12.27.6 at the latest.

## Context

- Several requests change `@puddleworks/agent-exchange` in the same days: #233
  (terminals and giveTab), #757 (questions, decisions and receipts) and #777
  (the lead's start limit).
- Two builders writing the package at once would race on its version and its
  upgrade list.

## Decision

- T765-3 (a): `reviewRound` is built after #233 and #757 (2026.12.27.1 and
  2026.12.27.2), by the one agent-exchange writer.
- It is stacked on #777 (2026.12.27.3) as version 2026.12.27.4, the
  coordinator's call. 2026.12.27.3 was published from main 424ef4f, and this
  version is built on that commit.

## Consequences

- One upgrade entry per version, in order, with no version claimed twice.
- `reviewRound` was held until #777 was published; it can now be published on
  its own.
