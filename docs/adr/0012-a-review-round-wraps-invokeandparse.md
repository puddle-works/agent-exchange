# 0012: A review round wraps invokeAndParse in this package

## Status

Decided 2026-12-27: a review round is a new method, `reviewRound`, in this
package, not a new package (T765-1 a). T765-1 (a) is the recommended choice in
the assumptions of Capture request 1d2d2d86-cdd9-444a-ba06-8e56b7c60370, version
1 (issue #765, specHash d60b9452), the spec it was built to. Built in
agent-exchange 2026.12.27.4; published by 2026.12.27.6 at the latest.

## Context

- `invokeAndParse` already starts a fresh read-only Herdr reviewer, parses its
  reply, commits a verdict file and ends and removes the reviewer.
- A review round also needs a record of what was asked, pinned to one exact
  commit and committed before the reviewer starts, and a verdict that names that
  record. Rounds were run by hand eight times in one thread to get this.
- The choice was a new method here (T765-1 a) or a new package that calls this
  one.

## Decision

- T765-1 (a): a new method, `reviewRound`, in `@puddleworks/agent-exchange`. It
  calls `invokeAndParse` with the configured reviewer template and changes
  neither `invokeAndParse`, its verdict mapping nor the hc templates.
- Before anything is written it refuses: a request name that isn't lowercase
  letters, digits, `.`, `_` or `-`; a round that isn't a whole number from 1; a
  commit that isn't a full 40-character lowercase hex ID (so short IDs and
  branch names); a repo that is empty, spans lines or carries credentials; an
  empty prompt; and an `agentTemplate` without `reviewer` in its name, since
  only a reviewer's verdict is committed.
- A repo carries credentials (Y765 AX-27-4 a) when it is a URL with any user
  name before the @ and the host, with or without a colon and a password; when
  it has no scheme and has a user name, a colon and a password before the @ (the
  host alone, or an scp-style host, colon and path, after it); or when a query
  or fragment key names a secret: any key containing `token`, `secret`,
  `password` or `passwd`, `api_key` (or `api-key`, `apikey`), `auth` (not
  `author`), `signature` or `credential`, in any case, or any key that is
  exactly `sig` (an Azure SAS signature), such as `token=`, `access_token=`,
  `private_token=` and `sig=`. An scp-style `user@host:path` with no password
  passes; its URL form with `ssh://` and a user name is refused like any URL
  with a user name. Secrets in other shapes, and percent-encoded key names, are
  not detected.
- The credential check runs before the one-line check, and no refusal repeats
  the repo name, so a credential next to a line break, or in an undetected
  shape, is never printed in an error.
- It commits
  `workspaces/<sender>/out/<sender>/<request>-round-<n>-review-request.md` alone
  first. The record holds the request, round, repo, commit, template, time and
  prompt. A record already there refuses the round before anything starts: one
  on disk, committed or not, or one in the exchange's last commit that was
  removed from disk. A `git cat-file` that git refuses also refuses the round.
- The reviewer's prompt is the caller's prompt plus a line naming the round, the
  repo, the commit and the record. The run's tags are the request, round, repo,
  commit and record, so the verdict file `invokeAndParse` commits names all
  three, and still starts `verdict: PASS` or `verdict: FAIL`.
- After the turn it asks `hc get` for the reviewer's terminal (the address hc
  gave, or the name it was started with). Not found is "ended and removed". A
  terminal still there is reported with the commands that end it. A `hc get`
  that fails is reported as unknown, never as gone.
- A refused round throws, since nothing was written. Once the record is
  committed, the round always answers: a reply that fails or doesn't parse, or a
  verdict whose commit fails, is given in `round.failed`, the record stays and
  no verdict is committed. `round.verdict` comes from the reply, with the
  mapping the committed file was written with, so a verdict file that is gone
  from disk after its commit still counts.

## Consequences

- A lead runs a round with one call and gets the record, the verdict and the
  reviewer's state back in the `result` resource's `round`.
- A failed round leaves its record, so running the same round again is refused.
  The caller starts the next round number; the failed round stays in history.
- The verdict file's name comes from the tags, as for every `invokeAndParse`
  verdict, so it is long and cut at 80 characters before its time;
  `round.verdictFile` gives its exact path.
- Credentials in the prompt can't be detected; the method describes the prompt
  as written as given and says to put none in it.
