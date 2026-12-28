# 0013: One review round per run

## Status

Accepted (2026-12-27). Built in agent-exchange 2026.12.27.4; published by
2026.12.27.6 at the latest. It answers Capture request
1d2d2d86-cdd9-444a-ba06-8e56b7c60370, version 1 (issue #765), and records its
recommended choice T765-2 (a).

## Context

- A review often takes more than one round: the reviewer finds problems, they
  are fixed in a new commit, and that commit is reviewed again.
- `reviewRound` could loop until a PASS, or run one round and leave the next to
  the caller (T765-2 a).

## Decision

- T765-2 (a): each run of `reviewRound` is one round of one commit. It never
  starts a second reviewer, retries a failed reply or moves to another commit.
- The caller decides whether another round is needed and runs it with the next
  round number and the new commit.

## Consequences

- Fixing what a review finds stays outside the method, as the spec says.
- A failed round is reported with its reason and is not retried silently.
- Every round is its own pair of records, so the history shows each commit that
  was reviewed and what the reviewer said about it.
