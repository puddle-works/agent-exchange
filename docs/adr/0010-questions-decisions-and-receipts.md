# 0010: Questions, decisions and receipts are records beside the handoff

## Status

Decided 2026-12-27 in commit cbdc13d: questions, decisions and receipts are
records beside the handoff (T757-1 a, T757-2 a, T757-3 a). T757-1 (a), T757-2
(a) and T757-3 (a) are the recommended choices in Capture request
43d81123-6499-4b3f-871f-5ae0c4f4591e, version 1 (Factory issue #757), the spec
it was built to. Built and published in agent-exchange 2026.12.27.2.

## Context

- Agents working a handoff leave questions, decisions and receipts beside it.
  They wrote those files by hand with heredocs and git commands, which risked
  wrong paths, files written over, and someone else's staged files swept into
  the commit.
- agent-exchange already owns the exchange's layout and commits each record
  (`syn.md`, `syn-ack.md`, `ack.md`, `cancel.md`) as a new file, by itself, with
  `git add` and `git commit -- <paths>`.

## Decision

- T757-1 (a): the methods are a new version of agent-exchange, not a new
  package, because agent-exchange owns the exchange layout and its commit rule.
- T757-2 (a): `question`, `decision` and `receipt` write `question-<n>.md`,
  `decision-<n>.md` and `receipt-<n>.md` in the handoff's own folder, beside its
  `syn.md`. Each kind is numbered from 1. The next number is one more than the
  highest of that kind in the folder, committed or not, and in `HEAD`'s tree for
  the folder. So neither a file someone wrote but didn't commit nor a committed
  record deleted from the work tree is ever written over; the existing rule that
  a record's path must not exist backs this up.
- Each file starts with `<kind> <n> by <sender>, <time>`. A decision that
  answers a question adds `answers: question-<n>.md` as its second line, and
  that question must exist. The text follows as given.
- The text is a data argument (`.meta({ data: true })`), so on a swamp that
  honours `data: true`, `${{ ... }}` in it is not evaluated by whichever input
  route a caller uses; the record holds exactly what the caller typed (AX757-4,
  Y716). Text written in a behavior definition or a workflow step is the
  author's and is still evaluated. Swamp releases before that marker ignore it,
  so the README tells their callers to add `--literal-inputs`.
- The same marker is on the other free text a caller gives and this package
  keeps as given, except `invokeAndParse`'s `tags` (below) (Y716 review F3, F4):
  `open`'s `body` (committed as `syn.md`), `cancel`'s `reason` (committed in
  `cancel.md`), and the work queue's job `title`, `body` and named values
  (`meta`), the claim's `worker`, the heartbeat's `detail` and the close's
  `result` (all stored in the job's data as given). Names, ids, keys, numbers
  and paths stay evaluated, so a definition can still fill them.
- `invokeAndParse`'s `tags` are free text that goes into the committed verdict
  file, and they are left unmarked (Y716 review F5). Capture fills them in its
  own workflow steps, whose text is the author's and is evaluated whether or not
  the argument is marked. A workflow's own inputs are inert. A direct
  `swamp behavior run` of the agent-exchange model happens in the desk's own
  repository, so its inputs are written by that repository's operator. The
  README's `invokeAndParse` entry tells any other caller, one passing tags it
  did not write, to add `--literal-inputs`.
- A handoff takes these records while it is open or claimed. One with no
  `syn.md`, or one that is closed or cancelled, is refused before anything is
  written.
- `list` adds to each open handoff its committed questions that no committed
  decision names on its second line, read with or without a trailing `\r` so a
  decision written by hand with Windows line ends still counts (Y716 review F1).
  Only that line counts: an `answers:` line inside a decision's text answers
  nothing, so a decision can't mark a question answered, or one not yet asked,
  through its text (AX757-2, Y716). It reads `HEAD`, as `list` already does, so
  a file written but not committed counts for neither side. A handoff with no
  such question is listed exactly as before.
- T757-3 (a): this version is built after #233 (2026.12.27.1), so one builder
  writes agent-exchange at a time.

## Consequences

- An agent records a question with one call; it can't land in the wrong folder
  or take someone else's staged files into the commit.
- Two agents writing the same kind at the same moment can pick the same number;
  the second is refused because the path exists, and its caller tries again.
- `list` shows open handoffs only, as before, so questions on a claimed handoff
  are not listed; read its folder to see them.
- The methods record what they are given and check nothing for credentials; the
  README asks callers to put none in. On a swamp that honours `data: true`, a
  credential reference in a record's text stays a reference and is not resolved
  into the record; an older swamp resolves it unless the caller adds
  `--literal-inputs`.
