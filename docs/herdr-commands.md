# Herdr commands

Every command agent-exchange runs against Herdr, and the fields it reads from
the answer. Use this page to check, read-only, that the installed `hc`
(herdr-core, the `hcBin` setting) and `herdr-app` still answer this way. A field
or exit code that changed here breaks the method that reads it.

Each command is run without a shell, arguments passed as given, and is stopped
at the bound shown. A command stopped there, which Deno reports as exit 143, is
read as exit -1, the same as one that couldn't start; it exits 0 only if the
command still answered
([ADR-0016](adr/0016-a-run-stopped-at-its-bound-is-a-timeout.md)). Words in
`<angle brackets>` are filled in by the method.

## hc

| Command                                                                                                                                                           | Run by                                                                           | Bound                                                                                              | What it reads                                                                                                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hc run --bg --json --no-parent --no-notify --name ax-<8 letters or digits> --cwd <agentCwd> --label role=reviewer` (or `role=worker`) `<agentTemplate> <prompt>` | `invokeAndParse`, `reviewRound`                                                  | the turn's time left                                                                               | a non-zero exit, or an answer that isn't JSON, fails the turn. Else a JSON object: `address` (string; the name stands if it is missing), `first_message.sent` (`false` fails the turn at once), `first_message.reason` (shown)                                                            |
| `hc run --bg --json --no-parent --name factory-lead-<N>-<8> --cwd <leadCwd> --label role=lead --label handoff=<handoff> <leadTemplate> <task>`                    | `startLead`, `handAndStartLead`                                                  | `startTimeoutMs` (60 s)                                                                            | exit 0 and a JSON object; `address` (must match `^[A-Za-z0-9][A-Za-z0-9._-]*$`, else the name stands), `first_message.sent` and `first_message.reason` (a dialog is reported). Exit -1 means it ran out of time                                                                           |
| `hc wait <terminal> --json --timeout <s>`                                                                                                                         | `invokeAndParse`                                                                 | `<s>` + 5 s; `<s>` is 30, or the turn's time left rounded up to whole seconds (at least 1) if less | a non-zero exit fails the turn; a wait cut at its bound fails it as "hc wait failed (exit -1)". Else a JSON object: `status` (`error` and `blocked` fail the turn; `done`, `idle`, `error` count as stopped), `ended` (boolean), `reason` (`exit`, `status`, or `timeout` for a check-in) |
| `hc read <terminal> --json` with `--lines 2000` or `--lines 40`, or no `--lines`                                                                                  | `invokeAndParse`, `startLead`                                                    | 3 s                                                                                                | JSON object: `text` (string, the screen or its history). A non-zero exit is shown as "couldn't read the screen"                                                                                                                                                                           |
| `hc get <address or name> --json`                                                                                                                                 | `startLead`, `handAndStartLead`, `cancel`, `terminals`, `giveTab`, `reviewRound` | 3 s                                                                                                | exit 3, or `"not_found"` in stderr: no such terminal. Else exit 0 and a JSON object: `address`, `state` (`live` needed), `foreground` (`null` is not live) and `foreground.argv[0]` (a path's last part, leading `-` dropped; `zsh`, `bash`, `sh` or `fish` is not live)                  |
| `hc ls --json --label <label>`, label `role=lead`, `role=helper` or `handoff=<handoff>`                                                                           | `startLead`, `handAndStartLead`, `cancel`, `terminals`                           | 3 s                                                                                                | exit 0 and a JSON object: `terminals`, an array; each entry's `address` (as for `hc get`) and `name`                                                                                                                                                                                      |
| `hc kill <terminal> --json`, then `hc rm <terminal> --json`                                                                                                       | every method that ends a terminal                                                | 3 s each                                                                                           | nothing: failures are ignored                                                                                                                                                                                                                                                             |

## herdr-app

`herdr-app` is found on `PATH`.

| Command                                                       | Run by                                                  | Bound                                                                                                   | What it reads                                                                                                                                                                                                                                         |
| ------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `herdr-app ls`                                                | `startLead`, `handAndStartLead`, `terminals`, `giveTab` | 3 s; inside the tab step of `startLead`, `handAndStartLead` and `giveTab`, one 3 s shared with the keep | exit 0 and a JSON object: `spaces`, an array; each space's `name` and `tabs`; each tab's `name` and `terminals`; each terminal entry's `terminal` (the hc address). The first tab listing an address is its tab, shown as `<space name> / <tab name>` |
| `herdr-app do terminal.keep --terminal <address> --place tab` | `startLead`, `handAndStartLead`, `giveTab`              | what is left of the 3 s                                                                                 | exit code only; the tab is then read back with `herdr-app ls`                                                                                                                                                                                         |

## A blocked agent's worst case

`invokeAndParse` fails a turn on a blocked agent at the first `hc wait` that
says `blocked`, which is at its 30 s check-in at the latest (plus hc's own lag).
A wait hc doesn't answer at all is cut at 35 s and fails the turn as "hc wait
failed (exit -1)", not as blocked. A `blocked` answer is followed by `hc read`,
`hc kill` and `hc rm`, up to 3 s each; a cut wait goes straight to `hc kill` and
`hc rm`. The turn fails within 44 s: a `blocked` answer just inside the wait's
35 s, then the three calls. `reviewRound` adds one `hc get` (3 s), so a review
round reports it within 47 s
([ADR-0015](adr/0015-a-blocked-agent-is-reported-within-44-seconds.md)). These
hold as long as each call stops at its bound: a call is stopped with SIGTERM.
