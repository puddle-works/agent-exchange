# 0017: One handoff's status is read from the working tree, read only, with one answer per recipe

## Status

Decided 2026-12-30 by the factory lead for Capture request
2773c288-90fb-493f-8443-928bfc3dae40, version 1 (specHash `c88415d4…`), in the
plan for #960 and its first review. Not yet published: built for agent-exchange
2026.12.30.1.

## Context

- To see where a handoff stands, agents checked by hand: syn.md, syn-ack.md and
  ack.md, the lead record and `hc get` on its terminal, the out/ records and
  `git status` in the exchange. `list` shows open handoffs only and `terminals`
  every lead's liveness; nothing gave one handoff's whole picture.
- The spec asks for a read-only `status` method and recipes for three example
  phrases, whose example answers differ: the first has a records line and a
  notes line, the second only stage, lead, out/ and exchange, the third one
  sentence about the lead.
- The spec leaves some readings open: which verdicts the out/ line shows, what
  to do with a lead record that names more than one terminal, how a record not
  yet committed is shown, and whether the notes come from HEAD or the working
  tree.
- A plain `git status` refreshes the index and can write it, even with nothing
  to commit, which a read-only method must not do.

## Decision

- `status(to = factory, handoff)` takes a folder name or a request number. A
  number means that request's `request-<n>-v<m>` handoff with the highest m,
  from any sender with a syn.md. A name is read in lowercase. A name found under
  two senders gets one block each, headed with "(from <sender>)". With nothing
  found, the answer is the whenEmpty line, exactly, and has no status list.
- Everything comes from the working tree: the stage, the records, the counts of
  questions, decisions and receipts, and the unanswered questions. A file that
  no commit added, or that git shows as untracked, is marked "uncommitted" in
  the data and in its line, so what the answer counts and what it dates never
  disagree.
- Each record's commit and date come from one
  `git log --no-renames
  --diff-filter=A` over the handoff's folder and its
  out/ records, the newest add of each path, dated "YYYY-MM-DD HH:MM" in the
  commit's own offset. The records line shows the short commit beside the date,
  as the scope asks.
- The working tree is read with
  `git --no-optional-locks status
  --porcelain=v1 -z --untracked-files=all`, so
  the index file is never written, even when a tracked file's time has changed.
  A rename counts as one path. Changed paths under the handoff's folder or named
  `<handoff>-…` in its out/ folder are named.
- Every `terminal: <id>` line of the lead record is looked up, in order: a
  resumed lead adds a line, and each gets its own lead line. `hc get` at 3 s
  each, run together, gives live or not live by the rule `terminals` uses, with
  hc's `status.state` and `title`; exit 3 or `not_found` is "not found"; any
  other failure, or an answer that isn't JSON, is "unknown" with the reason, and
  the rest of the status is still given. This lookup is its own function:
  `liveAddress`, `isLive` and `terminals`, which `startLead` and
  `handAndStartLead` use, are unchanged.
- out/ records are the files in `workspaces/<to>/out/<to>/` whose name starts
  with `<handoff>-`, so request-79-v1's never match request-791-v1. A verdict
  file has `verdict` in its name; its kind and round come from
  `[<kind>-]r<N>-verdict…` (no kind is "review"; no rN is no round, as in
  after-publish-verdict.md). Only its first 512 bytes are read, for
  `verdict: PASS` or `verdict: FAIL`, else "unreadable". The latest per kind and
  round is the one whose adding commit is newest (an uncommitted one counts as
  newest), then by name. The out/ line shows each kind's highest round, kinds in
  the order of their first verdict, as the spec's example "plan r2 PASS, code r4
  PASS" does; every kind and round is in the data.
- Each block carries three answers: `text` (stage, records, notes, lead, out/,
  exchange: the first example's shape), `shortText` (stage, lead, out/,
  exchange: the second's) and `leadText` (one sentence: the third's). Each
  recipe shows one of them through `each` over the status list, with `{lines}`
  as its template and the whenEmpty line as `empty`, so a handoff not found
  answers exactly that line. The notes line names receipts only when there are
  any, as the first example has none.
- The `handoff` argument is a string or a whole number, so a recipe's int
  capture passed with `--literal-inputs` fits, and it is read as text in the
  method. It is not a zod transform, which swamp's JSON schema of the arguments
  could not show.
- Reasons in an answer write the exchange's path as "the exchange" and the home
  folder as `~`, so no answer holds a home path.

## Consequences

- One phrase gives a handoff's whole picture without a model, and the router can
  answer it without asking once `@puddleworks/agent-exchange status` is under
  `reads:` in puddlerouter.yaml.
- `status` runs one `git log` per handoff found and one `git status`, and one
  `hc get` per lead terminal, well inside the router's 15 s.
- A handoff whose stage file is in the working tree but not committed shows that
  stage, marked uncommitted, which HEAD would not show yet.
- The verdict line hides lower rounds; the data has them.
- The recipe workflows keep `source` links to Capture's request page, like the
  hand and start-lead recipes.
