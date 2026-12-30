# Herdr agent exchange: hand work between Capture, Factory and Herdr agents

A Herdr agent exchange: hand work between Capture, Factory and Herdr agents as
handoffs committed to a Git exchange, with the questions, decisions and receipts
agents leave beside them, start a factory lead on a claimed handoff, and, in one
phrase, hand a request to factory and start a factory lead on it, shown in a tab
of the Herdr window and told to build; report whether each lead and helper
terminal is live, with its request and its tab; report where one handoff stands;
run fresh Herdr reviewers or workers whose replies are recorded there; and run
one review round of an exact commit, with a record of what was asked and a
verdict that names it.

Starting agents (`invokeAndParse`, `reviewRound`, `startLead`,
`handAndStartLead`) needs Herdr: set `hcBin` to its `hc` CLI (herdr-core), and
install the `claude-reviewer`, `claude-worker` and `claude-lead` role templates
from [Nightwire](https://github.com/jpisgeek/nightwire) with
`sh extras/deploy-templates.sh`, as its `INSTALL.md` says. A lead's tab in the
Herdr window comes from the Herdr app's `herdr-app` CLI, found on `PATH`.
Nightwire's Exchange panel shows the exchange.

The package also has a second, separate piece: a **work queue** that runs on a
shared swamp serve hub, so Herdr on the Mac and Amp threads, on the Mac or in an
orb, take jobs from one place. It knows nothing about Capture, Herdr or Amp. See
[The work queue](#the-work-queue-on-a-hub) below.

## For the user

These phrases are answered by recipes through puddlerouter with no model call.
Recipes ask for your yes before anything is written or started.

- **"pick up the last thing from capture"**: the newest open handoff addressed
  to factory, now claimed: its request number, title and the outcome spec's
  path, and the handoff's name for the close step. If there is no handoff, the
  most recently agreed request you're on, handed and picked up the same way.
  Once it is claimed, Capture shows the request as `building` (pick-up runs
  Capture's `start_building` as you), and the answer says so. If Capture
  refuses, for example because you aren't a builder in its people list, the
  claim stays and the answer gives Capture's reason and the phrase that tries
  again: "start a factory lead for #N" (saying pick-up again would claim the
  next request instead). If another builder started the request in the moment
  before pick-up's own `start_building`, the claim stays, the answer says so and
  how to cancel it, and there is no retry or next step. With neither, the answer
  is "Nothing to pick up: no open handoff for factory and no agreed request
  you're on." The answer names the next step: say "start a factory lead for #N".
- **"hand #42 to factory"**, **"start a factory lead on #42"**, **"start a
  factory lead for #42"** or **"start a factory lead looking at request 42"**
  (each with or without "#" and "request"): one phrase that gets #42 built.
  Request #42, if agreed, is handed to factory at its latest agreed version
  unless it is handed, the handoff is claimed unless it is claimed, Capture
  moves it to `building` if it still shows it as agreed, and a factory lead is
  started on it with its own tab in the Herdr window. The answer names the
  lead's terminal and its tab, the handoff's `syn.md`, whether Capture now shows
  it as building (or why not) and the lead record's exchange commit. It returns
  as soon as the lead has started; the lead goes on after the phrase's run ends.
  If a lead is already live on it, the answer names that terminal and its tab
  (giving it a tab if the window shows none) and starts nothing. If #42 isn't
  agreed, the answer is "Nothing was started: request #42 isn't agreed, so it
  can't be handed to factory." If Capture already shows #42 as `building` and
  this exchange hasn't claimed it (no handoff, or a handoff that is still open),
  someone else is building it: nothing is claimed or started and the answer says
  so (to hand it over anyway, run `handAndStartLead` with
  `allowBuilding: true`). This exchange always claims before it moves a request
  to `building`, so a request whose handoff here is claimed, and which pick-up
  or its own lead has since moved to `building`, gets its lead as usual. If the
  handoff is claimed but Capture's record shows someone other than you moved #42
  to `building`, another builder has it: nothing is started, the claim stays,
  and the answer gives the cancel command (or `allowBuilding: true` to build it
  anyway). If the Herdr window isn't open, the lead still starts and is
  recorded, and the answer gives `hc attach <terminal>` instead of a tab.

- **"are the leads alive"** (or "are the leads and helpers alive"): one line per
  Herdr terminal labelled as a lead or a helper, and per terminal a lead record
  in the exchange still names. Each line says whether the terminal is live
  (running an agent, not back at its shell or gone), the request and lead record
  it belongs to, and the space and tab the Herdr window shows it in, or why it
  has none. It only looks: it changes nothing and gives no terminal a tab. With
  none, the answer is "No lead or helper terminals." For example:

  ```text
  t3 (lead): not live, request #43, record workspaces/factory/out/factory/request-43-v1-lead.md, no tab (the Herdr window shows it in no tab).
  t9 (lead): live, request #42, record workspaces/factory/out/factory/request-42-v1-lead.md, tab "Puddleworks / factory-lead-42-k3x9q2".
  t5 (helper): live, no record, no tab (the Herdr window shows it in no tab).
  ```

  To give a live terminal with no tab its own tab, ask for it by name with the
  `giveTab` method (see [Methods](#methods)); no phrase does it.

**Saying the phrase is your go-ahead to build.** Picking up the handoff moves
the request to `building` in Capture, so the lead goes straight on into the
build without asking first. If Capture still shows it as agreed (it refused
`start_building` at pick-up), the lead runs `start_building` itself first. If
the request is neither agreed nor building, the lead stops and tells you instead
of building. It also stops if the request is building but the handoff wasn't
claimed when the lead found it: this exchange always claims before it moves a
request to building, so that means another builder has it. A lead on a request
already `building` (moved there by pick-up, by its own earlier lead, or handed
with `allowBuilding`) is told it may go on, and skips `start_building`. Its
questions on the spec, and every approval before a merge, push, release or
publish, still come to you in its tab. Every new handoff now carries this
go-ahead in its `syn.md`, including one opened by `run` with a number or by
pick-up, so a lead started on it later (by a phrase or by `/lead`) builds
without asking. A lead started on an older handoff gets the go-ahead in its
first task.

If a step fails part way (handing, claiming or starting the lead), the steps
done stay done and recorded, nothing later runs, and the answer says which step
failed and what is left. Saying the same phrase again finishes it: it picks up
from whatever state the handoff is in, and never opens a second handoff for the
same version.

**The Capture commands a factory build needs**, from getting the agreed spec to
recording the build result and the router test, are on
[Capture steps for a factory build](https://github.com/puddle-works/agent-exchange/blob/main/docs/capture-steps.md).
They work with or without the exchange: a team that installs only Capture and a
factory follows that page.

**Where a handoff stands.** Three more phrases only look:

- **"status of handoff request-791-v1"** (or "what's the status of the handoff
  request-791-v1", or a request number in place of the name): where that handoff
  stands. Its stage (open, claimed, closed or cancelled) with the date and
  commit of each of its records, its questions, decisions and receipts with the
  unanswered questions by number, its lead's terminal and whether it is live,
  its out/ records with the latest verdict of each kind of review, and whether
  the exchange has changes that aren't committed. For example:

  ```text
  factory/request-791-v1: closed
  - syn.md 2026-12-29 15:40 (a1b2c3d), syn-ack.md 2026-12-29 15:58 (e4f5a6b), ack.md 2026-12-30 09:12 (c7d8e9f)
  - questions 1, decisions 1, unanswered none
  - lead t1cf: not live
  - out/ records 22; latest verdicts: plan r2 PASS, code r4 PASS
  - exchange: clean
  ```

- **"how is request 791's handoff doing"** (with or without "request" and "#"):
  the same for request 791's handoff with the highest version, shorter:

  ```text
  factory/request-791-v1: claimed
  - lead t1cf: live, working, "request 791 build"
  - out/ records 9; latest verdicts: plan r2 PASS, code r1 FAIL
  - exchange: 1 changed path, none under this handoff
  ```

- **"is the lead on request 791 live"** (or "for", or "alive"): one line about
  the lead of request 791's handoff with the highest version, such as
  `factory/request-791-v1: lead t1cf is live (working, "request 791 build").`

  A lead is live when hc shows its terminal running a program that isn't a
  shell, not live when it doesn't, "not found" when hc doesn't know the
  terminal, and "unknown", with the reason, when `hc` is missing or fails (the
  rest of the answer is still given). A record or note that isn't committed yet
  says "uncommitted". These three phrases only look: they run git read commands
  in the exchange and `hc get`, and change nothing. With no such handoff, the
  answer is "No handoff by that name or request number in the exchange."

  They are answered without asking for your yes once `status` is listed as a
  method that only reads, in the desk's `puddlerouter.yaml`:

  ```yaml
  reads:
    - "@puddleworks/agent-exchange status"
  ```

## The exchange

The exchange is a local Git repo (`exchangeDir`). This extension writes:

- `workspaces/<to>/in/from-<sender>/<handoff>/syn.md`: a handoff, open. A
  Capture handoff is named `request-<number>-v<version>` and starts with front
  matter (`request`, `number`, `title`, `version`, `specHash`, `spec`, `page`),
  each value written as JSON.
- `syn-ack.md` beside it: claimed. `ack.md`: closed, holding the build result's
  path. `cancel.md`: cancelled, holding why the work stopped and what happened
  to its lead; a cancelled handoff is never built, claimed or given a lead.
- `question-<n>.md`, `decision-<n>.md` and `receipt-<n>.md` beside it: the
  questions, decisions and receipts agents leave while they work a handoff,
  numbered from 1 for each kind. Each starts with a line saying which record it
  is, who wrote it and when, such as `question 2 by factory, <time>`; a decision
  that answers a question has a second line `answers: question-<n>.md`. Then
  comes the text as given. Only that second line answers a question (with a
  Windows line end or without): the same words inside a decision's text answer
  nothing.
- `workspaces/<sender>/out/<sender>/outcome-spec-<id>.v<version>.json`: the
  exported spec, with every email address left out.
- `workspaces/<sender>/out/<sender>/<tags>-<time>-verdict.md`: a reviewer's
  verdict, starting `verdict: PASS` or `verdict: FAIL`.
- `workspaces/factory/out/factory/request-<N>-v<V>-lead.md`: the lead record
  `startLead` and `handAndStartLead` write, in the form `/lead` writes it. Its
  first line is `terminal: <address>`, the Herdr terminal of the lead started on
  that handoff.

Each record is a new file, refused if the path exists, and is committed by
itself as soon as it is written. The one exception is a lead record whose lead
is no longer live: the lead step writes over it and commits it again, as a new
commit, and puts it back as it was if that commit fails. Records are committed
with `git add` and `git commit -- <paths>`, so nothing else staged is swept in.
If a commit fails, the files it wrote are unstaged and removed unless they are
already in `HEAD`, so the exchange is left as it was. History is only added to:
no amend, reset or rebase.

**Whose name is on the commits.** Commits use your own git identity, `user.name`
and `user.email` as git finds them for the exchange (its own config, your global
config or an `includeIf` there): the person whose desk runs the phrase. They are
read once and passed to git as `GIT_AUTHOR_*` and `GIT_COMMITTER_*`; ones
already set in the environment win. No `--author` is forced, even when
puddlerouter runs a phrase inside a Claude Code session. The tool acts for its
user, so it commits as them.

**Git runs without your global settings, and runs no hooks.** Every git call in
the exchange runs with your global and system git config cut off
(`GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`, and no config passed in
the environment) and with hooks and the file-system monitor switched off
(`core.hooksPath=/dev/null`, `core.fsmonitor=false`), so a hook set up anywhere
else on the machine can't run when a phrase commits. If the exchange has hooks
of its own (a `hook.*` setting or `core.hooksPath` in its config, or a hook
script in `.git/hooks` other than git's `.sample` files), agent-exchange refuses
to run git there and says why; remove them. A refused call exits with code 125,
which git itself doesn't use. Other settings in the exchange's own config still
apply, and some of them run commands: a `filter.<name>.clean`, `smudge` or
`process` command that the exchange's `.gitattributes` names runs on `git add`
and checkout. An exchange set up by agent-exchange has none, so anyone who can
edit its `.git/config` can already change how it works. What is cut, from your
global and system config only:

- `safe.directory`: an exchange owned by another user is refused by git.
- commit signing (`commit.gpgsign`, `gpg.*`): exchange commits aren't signed
  unless the exchange's own config asks for it.
- credential helpers and `url.*.insteadOf`: the exchange has no remote, so
  nothing uses them.
- Git LFS and other filters, `core.editor`, `core.autocrlf` and the like.

Why:
[ADR-0005](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0005-exchange-git-runs-without-outside-config.md).

## The work queue (on a hub)

`@puddleworks/agent-exchange/queue` is a list of jobs kept on one swamp serve
that every tool signs in to. A tool takes a job, keeps it while its agent works,
and closes it when done. Two tools can never hold the same job, and if a tool
goes quiet its job is freed for someone else. Code for one tool, such as Herdr
or Amp, stays in that tool's own piece, which talks to the queue. Why it is
built this way:
[ADR-0002](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0002-a-work-queue-on-the-hub.md).

It is separate from the Git exchange above. Nothing in this section changes
handoffs, recipes or leads.

### How a job moves

1. **Open.** Something that has work, such as Capture's loop-exchange, opens a
   job in a named queue, such as `factory`, with a title, a body and a few named
   values. It can give the job a key, such as `mac-desk/request-12-v2`; when the
   same login opens with that key again while the job isn't closed, it gets the
   same job back.
2. **Claim.** A tool claims the oldest free job, or a named one. It gets a claim
   id and a lease: 15 minutes unless it asks for between 1 minute and a day. It
   can give the claim a key of its own, `claimKey`, such as its thread link. If
   its answer is lost and it claims again with the same key, it gets the job it
   already holds back, instead of a second one. Without a key, a retried claim
   takes another job.
3. **Heartbeat.** While its agent works, the tool renews the lease and says
   whether the agent is `alive` or `blocked`, with a short reason such as
   "Waiting at Claude Code's folder-trust prompt". The queue shows this to
   everyone. It never answers the agent's question; a person does.
4. **Close.** The tool closes the job as `done` or `failed`, with a result such
   as a build result's address. The opener, or the holder with its claim id, can
   close it as `cancelled` instead. Only the current claim can close it as
   `done` or `failed`, and a closed job can't be claimed, renewed or closed
   again.

A job's title, body and named values, the claim's worker, the heartbeat's reason
and the result are kept exactly as given. They are data (`data: true`), so on a
swamp that honours that marker any `${{ ... }}` in them is never resolved; put
no credentials in them.

If a lease runs out without a heartbeat, the job shows as `stale` and the next
claim takes it, with a new claim id. The old holder's late heartbeat or close is
then refused, with a message saying who holds it now, so it knows to stop. A
late heartbeat that arrives before anyone else claims the job still renews it.

### Who can do what

Every step is a hub workflow, `@puddleworks/agent-exchange-queue-` followed by
`open`, `claim`, `heartbeat`, `close` or `list`, that passes the run's own login
to the queue. So a job records who opened, claimed and closed it from the login,
never from what the caller typed, and a claim id is refused from any other
login.

Give each tool its own server token, and grants for the workflows it needs plus
`read` on the queue's data, which is how it reads its answers.
[`docs/hub/grants-queue.yaml`](docs/hub/grants-queue.yaml) is a complete example
for an opener (`user:capture`) and two tools (`user:mac-desk` for Herdr,
`user:amp` for Amp). Don't grant `run` on the `agent-exchange-queue` behavior
itself to anyone but an admin: that would let a login act under another's name.

In the example deployment, Amp threads, on the Mac or in an orb, all sign in as
one login, `user:amp`, whose token is kept as an Amp workspace secret. Each
thread gives its own link as `worker` when it claims, so the list shows which
thread holds each job. Threads that share one login aren't protected from each
other: any of them can send a heartbeat for, or close, a job another holds. Give
each thread its own `claimKey` (its link) so a retried claim finds its own job.

### Set up a hub and try it

On the hub's swamp repository, with this package pulled or its files copied in:

```bash
swamp behavior create @puddleworks/agent-exchange/queue agent-exchange-queue
cp docs/hub/grants-queue.yaml grants/queue.yaml   # then edit the logins
swamp access token mint mac-desk --principal user:mac-desk --duration 30d
swamp access token reveal mac-desk --json | jq -r .token > mac-desk.token  # give it to that tool
swamp serve --auth-mode token --admins user:admin --port 9321
```

The workflows name the behavior `agent-exchange-queue`, so keep that name. From
a tool's machine, with its token in a file:

```bash
HUB=ws://127.0.0.1:9321
Q=@puddleworks/agent-exchange-queue
swamp workflow run $Q-claim --server $HUB --token-file mac-desk.token \
  --input queue=factory --input worker=hc:lead-1 --json
```

The run's JSON lists what it wrote under `dataProduced`. Read its answer, the
`result-claim` item, with the `retrievalCommand` given there, adding
`--server $HUB --token-file mac-desk.token`. That command names the version this
run wrote. Don't read the latest `result-claim` instead: another tool's claim a
moment later writes a newer one. The answer's `items[0]` is the job, with
`claim.id`; `text` says what happened in one line.

Then, while the agent works:

```bash
swamp workflow run $Q-heartbeat --server $HUB --token-file mac-desk.token \
  --input job=<job id> --input claim=<claim id> --input liveness=alive
swamp workflow run $Q-close --server $HUB --token-file mac-desk.token \
  --input job=<job id> --input claim=<claim id> --input outcome=done \
  --input result=<what came of it>
```

A refused step fails the run, and its JSON carries the queue's reason, such as
"Job … is held by another claim, user:amp's since … Stop work on it."

The `list` step shows the jobs in a queue, oldest first, each with its state
now: `open`, `claimed`, `stale` or `closed`, who holds it, until when, and its
last liveness report. `state` picks `active` (the default: everything not
closed), one state, or `all`. Each job is a summary, without its body, named
values or result, so the answer stays small; pass `full=true` for those.

A claim id matches whatever its case. A `leaseSeconds` of `0` or `"0"` on a
heartbeat means "keep the claim's lease". Only the last 20 answers of each
method (`result-<method>`) are kept, and the last 20 saved copies of each job,
so read an answer soon after its run.

### What the queue doesn't do yet

- You run the hub yourself: this package gives the queue, its workflows and an
  example grants file, not a hosted service. You mint each tool's token.
- Tools open, claim, send heartbeats and close themselves; the queue starts no
  agent and answers no agent's question.
- Closed jobs are kept, and every step reads all jobs, which is fine for
  hundreds of jobs but not for many thousands.

## For the builder

Built by puddleworks-factory from the app spec `agent-exchange`. See
[CLAUDE.md](https://github.com/puddle-works/agent-exchange/blob/main/CLAUDE.md)
for the bounded purpose and what is out of scope.

Spec:
[where it was agreed](http://127.0.0.1:3002/requests/44e19b0f-c032-454e-818b-b9902c14860e),
version 1, hash
`8bcb2d14c64c23c316767614411ec36ac06d301c866b3cb9e9f67a1a718dc71d`. Changed for
later requests, each with its outcome spec and change plan in `spec/requests/`:
the one-phrase lead is
[request 0e468a86](http://127.0.0.1:3002/requests/0e468a86-b373-4b97-98b7-a2e4d1d754ba),
version 2, the review round is request 1d2d2d86-cdd9-444a-ba06-8e56b7c60370,
version 1, hash
`d60b94527b98198e2e9fde1341982e79d73eb33fbe9b62494ed3e0fbc0ece28e`, and `status`
is request 2773c288-90fb-493f-8443-928bfc3dae40, version 1, hash
`c88415d4a516cb459ac00ef4f6c66c69838cc61fdcd0da77bc43b2a9fe7d1cf5`.

- Extension: `@puddleworks/agent-exchange` in
  `extensions/models/agent_exchange.ts`
- Workflows: `@puddleworks/agent-exchange` (`run` with a number),
  `@puddleworks/agent-exchange-recipe` ("hand #N to factory",
  `handAndStartLead`), `@puddleworks/agent-exchange-recipe-start-lead` ("start a
  factory lead on, for or looking at #N", `handAndStartLead`),
  `@puddleworks/agent-exchange-recipe-pick-up` ("pick up the last thing from
  capture", `run` with 0), `@puddleworks/agent-exchange-recipe-leads-alive`
  ("are the leads alive", `terminals`), and `status`'s three:
  `@puddleworks/agent-exchange-recipe-status` ("status of handoff <name>"),
  `@puddleworks/agent-exchange-recipe-status-request` ("how is request N's
  handoff doing") and `@puddleworks/agent-exchange-recipe-lead-live` ("is the
  lead on request N live"). puddlerouter reads each recipe workflow's
  `puddlerouterRecipe` tag and runs the method itself.
- Delivery method: `packaged_script`

### Settings

| Setting          | What it is                                                                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exchangeDir`    | Absolute path of the agent exchange Git repo, such as `~/git/agent-exchange` expanded.                                                                              |
| `captureRepoDir` | Absolute path of the swamp repo that runs Capture (the desk).                                                                                                       |
| `captureAs`      | Your email in Capture's people list; Capture's `export_outcome_spec` and `list_requests` run as this person. It is never written to the exchange.                   |
| `sender`         | The exchange name handoffs come from, such as `capture`: they are written under `in/from-<sender>/`, and other records under `workspaces/<sender>/out/<sender>/`.   |
| `hcBin`          | The herdr-core binary or its `hc` alias.                                                                                                                            |
| `agentTemplate`  | The hc template `invokeAndParse` starts: `claude-reviewer` (its verdict is committed to the exchange) or `claude-worker`. `reviewRound` needs a reviewer.           |
| `agentCwd`       | Working directory the Herdr agent starts in.                                                                                                                        |
| `leadTemplate`   | The hc lead template `startLead` starts, such as `claude-lead`. Optional: leave it unset if you don't start leads; `startLead` then refuses and names it.           |
| `leadCwd`        | The builder's folder the factory lead starts in, such as `~/dev/builder-workbench` expanded. Optional, as `leadTemplate` is.                                        |
| `startTimeoutMs` | How long a lead's start may take before it is given up, in milliseconds, from 10000 to 600000. Optional: unset means 60000 (60 s). See "How long a start may take". |

The app's settings are also listed, none of them secret, in
`agent-exchange.app-definition.json` (`puddleworks.dev/app-definition/v1`),
which a desk's setup reads.

### Methods

Every method but `invokeAndParse` writes one `result` resource:
`{args, items, text, ranAt}`, where `items` are handoffs (`to`, `from`, `name`,
`path`, `state`, and `number`, `title`, `spec`, `commit` when known; `startLead`
and `handAndStartLead` add `terminal` and `record`; `question`, `decision` and
`receipt` add `record`; `list` adds `questions`) and `text` is the answer.
`terminals` also writes `terminals`, one entry per terminal (`address`, `role`,
`live`, `records`, `requests`, `tab`, and `why` when there is no tab), and
leaves `items` empty. `status` also writes `status`, one entry per handoff found
(see below). `reviewRound` writes `round` (see
[Run a review round](#run-a-review-round-reviewround)) and leaves `items` empty.

- `run(number)`, what the pick-up recipe calls (with 0). `number > 0`: hand that
  request to factory; its answer names "start a factory lead for #N" as the next
  step. It reads Capture's stored requests, refuses one that is not agreed, runs
  Capture's `export_outcome_spec`, and commits the spec and the handoff's
  `syn.md` together. `number == 0`: pick up the last thing. It claims the newest
  open `request-<N>-v<V>` handoff from `sender` to factory whose request is
  still agreed at that version. Handoffs of any other shape, such as a person's
  brief in `in/from-mark/`, are never claimed. With none, it runs Capture's
  `list_requests scope=mine status=agreed`, takes the request agreed most
  recently that has no handoff for that version yet, hands it and claims it.
  Either way, once the claim is committed, it runs Capture's
  `start_building --input id=<request> --input as=<captureAs>` for a request
  Capture shows as agreed, and the answer says "Capture now shows #N as
  building." Capture's refusal, or an answer that doesn't show `building`, is
  reported in the answer ("Capture didn't move #N to building: <reason>", then
  'To try again, say "start a factory lead for #N".'). When the refusal leaves
  Capture showing the request as `building` (read again to check), another
  builder moved it first: the answer says so, gives the cancel command and
  `allowBuilding: true` to build it anyway, and has no retry, next-step or close
  line. Who moved it is read from Capture's record: if it was you (a call that
  ran out of time after its write landed), the answer says Capture now shows it
  as building. A call that runs out of its 8 s with Capture still showing it as
  agreed says Capture may not have moved it; the claim stays and nothing is
  undone
  ([ADR-0007](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0007-pick-up-moves-the-request-to-building.md)).
  `number < 0` is refused.
- `open(to, handoff, body)`: write and commit `syn.md`. Refuses a handoff that
  exists, a name with `/` or `..`, or an empty body.
- `claim(to, handoff)`: write and commit `syn-ack.md`. Refuses one that is not
  open.
- `close(to, handoff, buildResult)`: write and commit `ack.md` holding the build
  result's absolute path (`~/` is expanded). Refuses one that is not claimed, or
  a path that does not exist.
- `cancel(to, handoff, reason, stopLead?)`: for a handoff whose work stops
  without a build, such as a request withdrawn in Capture. It writes and commits
  `cancel.md` with the reason and `lead: none found` or
  `lead: <terminal>
  stopped`. For a handoff to factory it first looks for a
  live lead, by the lead record and by the `handoff=<name>` label, as
  `startLead` does. A live lead stops the cancel, and nothing is written, unless
  `stopLead` is true: then the lead is ended (`hc kill`, `hc rm`) and checked
  again, and if it is still live, or `hc` can't tell, nothing is cancelled. The
  answer says whether a lead was found and whether it was stopped. If the lead
  was stopped but `cancel.md` can't be committed, the error says the lead was
  stopped and that the cancel isn't recorded; cancelling again records it, with
  `lead: none found`. After a cancel, `claim` refuses, `list` and pick-up skip
  it, and `startLead` and `handAndStartLead` start nothing on it. Cancelling a
  cancelled handoff again changes nothing and answers with the first reason; a
  closed handoff, whose build is recorded, is refused
  ([ADR-0006](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0006-cancel-a-handoff.md)).
- `list(to)`: the open handoffs for `to` (a `syn.md` and no `syn-ack.md`), from
  any sender, newest first by the commit that added the `syn.md`. A handoff with
  committed questions that no committed decision answers (by its second line,
  not by anything in its text) lists them in `questions` and on its line ("…,
  unanswered: question-1.md, question-3.md"). A handoff with none has no
  `questions` and its line is as before.
- `question(to, handoff, text)`, `decision(to, handoff, question?, text)` and
  `receipt(to, handoff, text)`: for agents working a handoff, in place of
  writing files by hand. Each writes the next `question-<n>.md`,
  `decision-<n>.md` or `receipt-<n>.md` in the handoff's own folder, beside its
  `syn.md`, and commits that one file by itself, as the other records are. The
  number is one more than the highest of that kind already in the folder,
  committed or not, or in the exchange's last commit, so nothing is written
  over, not even a committed record someone deleted by hand. `decision` with
  `question: 2` answers `question-2.md`, which must exist; without it, the
  decision answers no question. Each is refused, and nothing is written or
  committed, when there is no handoff of that name with a `syn.md`, when the
  handoff is closed or cancelled, or when the text is empty. Open and claimed
  handoffs both take records. The text is written as given and calls no model,
  so put no credentials in it
  ([ADR-0010](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0010-questions-decisions-and-receipts.md)).
  `text` is data: the methods mark it so (`data: true`). On a swamp that honours
  `data: true`, any `${{ env.X }}` or `${{ vault.get(...) }}` in it passes
  through as those characters instead of being resolved, whichever input route a
  caller uses (`--input`, `--input-file`, `--stdin` or the hub). Text written
  into a behavior definition or a workflow step is the author's and is still
  resolved. A swamp release from before that marker resolves them; there, add
  `--literal-inputs` to these calls, which leaves every input in the call as
  typed. The same holds for `open`'s `body`, `cancel`'s `reason` and the work
  queue's `body`, `detail` and `result`, which are also kept as given.

  For example, a lead working `request-42-v1` asks, the owner decides, and the
  lead says it has the answer:

  ```bash
  swamp behavior run agent-exchange-model question --repo-dir ~/dev/puddleworks-desk \
    --input to=factory --input handoff=request-42-v1 \
    --input text="Which port should the hub listen on?"
  # Asked question 1 on workspaces/factory/in/from-capture/request-42-v1:
  # workspaces/factory/in/from-capture/request-42-v1/question-1.md (exchange commit 3f2a9c1).
  swamp behavior run agent-exchange-model decision --repo-dir ~/dev/puddleworks-desk \
    --input to=factory --input handoff=request-42-v1 --input question=1 \
    --input text="Port 3002."
  swamp behavior run agent-exchange-model receipt --repo-dir ~/dev/puddleworks-desk \
    --input to=factory --input handoff=request-42-v1 \
    --input text="Read decision 1; building on port 3002."
  ```

  Before the decision, `list(to=factory)` shows the handoff (if still open) with
  "unanswered: question-1.md"; after it, the line is plain again.
- `invokeAndParse(prompt, tags, wallTimeoutMs?)`: start a fresh Herdr agent
  (`hc run --bg --no-parent --name ax-<random> --cwd <agentCwd> <agentTemplate>`),
  asking it to write its JSON reply to a temp file outside every repo with one
  shell command. It waits with `hc wait`, parses the reply (from the file, or
  else the last JSON in the agent's history), and always ends the agent
  (`hc kill`, `hc rm`). It writes a `response` resource with `parsedResponse`,
  `rawResponse`, `terminal` and `tags`. `tags` are evaluated like other inputs;
  Capture writes them in its own steps, so pass `--literal-inputs` if you give
  tags you did not write
  ([ADR-0010](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0010-questions-decisions-and-receipts.md)).
  It fails if the agent is stuck at a dialog before its first message or waiting
  at a prompt, or gives no JSON reply in time. **A blocked agent is reported,
  not waited out.** A trust or permission dialog that keeps the first message
  from being sent (hc's `first_message.sent` is false) fails the turn as soon as
  `hc run` answers, before any `hc wait`, with hc's reason and the last lines of
  the screen. An agent that `hc wait` reports as `blocked` fails the turn at
  that wait, and each wait checks in every 30 s. **A turn whose `hc wait`
  reports `blocked` fails within 44 s at worst,** as long as each hc call stops
  at its bound. A dialog before the first message is reported only once `hc run`
  answers, and `hc run` can take the rest of the turn's time. If hc doesn't end
  a wait when the agent becomes blocked, that wait still answers `blocked` at
  its 30 s check-in (plus hc's own lag). A wait hc doesn't answer at all is cut
  at 35 s and fails the turn as an hc failure ("hc wait failed (exit -1)"), not
  as blocked. A `blocked` answer is followed by the screen read, `hc kill` and
  `hc rm`, up to 3 s each; a cut wait goes straight to `hc kill` and `hc rm`.
  The worst case is a `blocked` answer just inside the wait's 35 s: 35 + 3 + 3 +
  3 = 44 s. A review round (`reviewRound`) adds one `hc get` of up to 3 s to
  check the reviewer is gone, so a review round whose reviewer `hc wait` reports
  as `blocked` fails within 47 s. Both are under a minute. Until 2026.12.27.5
  the check-in was 60 s, a worst case of 74 s; a live test measured 60.06 s, so
  the owner had it brought well under a minute (Y739 a). A turn makes one hc
  wait call per 30 s it runs (it was one per minute)
  ([ADR-0015](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0015-a-blocked-agent-is-reported-within-44-seconds.md)).
  The exact hc and herdr-app commands this package runs, and the fields it reads
  from them, are in
  [Herdr commands](https://github.com/puddle-works/agent-exchange/blob/main/docs/herdr-commands.md).
  It never answers the dialog for the agent: attach to it with
  `hc attach <terminal>` to see it. An agent that reports an error fails the
  turn, and JSON copied from the prompt is never taken as the reply, nested
  objects included, even when the screen wraps the echo. **The turn's time
  limit** is `wallTimeoutMs` when the caller passes it, as Capture's stand-in
  workflow does with its turn length, else 25 minutes. `wallTimeoutMs` runs from
  1 s to 1 hour (Capture sends 1 to 55 minutes). The clock starts before the
  agent does, so starting it counts, and each wait is cut to the time left. The
  agent is ended when the limit runs out, whether or not it has finished, and a
  reply first seen after it, in the reply file or on the screen, fails the turn:
  no verdict is committed from it. `hc run` is bounded at the time left, each
  `hc wait` at its own `--timeout` plus 5 s, each screen read at 3 s, and when
  the agent is ended its `hc kill` and `hc rm` get 3 s each. So a turn usually
  ends a few seconds late at most, and no more than about 15 s late even if `hc`
  itself hangs. A screen read that fails or runs out of time is reported as
  such: with no reply file, the turn fails saying the screen couldn't be read,
  and anything else it shows reads "(couldn't read the screen: …)".

  With a reviewer template (its name holds `reviewer`) it also commits a verdict
  file. **The verdict mapping:** a reply whose `verdict` is `ready`,
  `minor_revision` or `pass` is `verdict: PASS`, because Capture only asks for
  changes on `major_revision` and `not_safe`. Anything else is `verdict: FAIL`.
  If that commit fails, the reply is still returned, and `commitError` says what
  went wrong, so a Capture review is not lost to an exchange hiccup.

- `handAndStartLead(number, allowBuilding?)`, what the hand and start-lead
  recipes call. It reads Capture's stored requests once. A request that is not
  `agreed` or `building`, or not in Capture, gets the whenEmpty line with its
  number and nothing is done. A `building` request with no handoff here, or with
  one that is still open (not claimed), is refused, naming the request, unless
  `allowBuilding` is true (it is false by default, and the recipes don't pass
  it;
  [ADR-0004](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0004-who-builds-and-when-a-turn-ends.md)).
  Otherwise, at Capture's latest agreed version V, in order, each step only if
  it is still needed: hand it (`run`'s hand, the spec and `syn.md` in one
  commit), claim the handoff (`syn-ack.md`, its own commit), run Capture's
  `start_building` as pick-up does when Capture shows the request as agreed, and
  run `startLead`'s lead step below with the requests already read (the lead
  record in its own commit, and the tab). When `start_building` worked, the
  lead's task says the request is building. When Capture refused it and still
  shows the request as agreed, the answer gives the reason and the lead still
  starts, told to run `start_building` itself. When Capture refused it because
  another builder moved it to `building` first (read again to check), the claim
  stays, no lead starts, and the answer says so and gives the cancel command. A
  claimed handoff whose request Capture shows as `building`, moved there by
  someone other than you by Capture's record, is refused the same way unless
  `allowBuilding` is true. A closed or cancelled handoff starts nothing and
  leaves Capture's status as it is. It needs `leadTemplate` and `leadCwd`, and
  refuses before reading anything without them.
- `startLead(number)`, a lead on a claimed handoff on its own. It takes the
  highest version of `workspaces/factory/in/from-<sender>/request-<N>-v<V>/`,
  whatever its state, and starts nothing, saying why, when:
  - there is none (the whenEmpty line above), it is open and not yet claimed, or
    it is closed;
  - its `syn.md` doesn't name #N at version V;
  - Capture's request is gone, is not `agreed`, `building` or `released` (such
    as `discussing` while it is being revised, or `withdrawn`), or its agreed
    version (the last specification Capture agreed) is not V;
  - its lead record has uncommitted changes, or doesn't start with
    `terminal: <address>`;
  - the recorded terminal, or any terminal labelled `handoff=request-<N>-v<V>`,
    is live: `hc get` shows it `live` with an agent in the foreground, not a
    bare shell (`zsh`, `bash`, `sh`, `fish`). A finished or missing terminal, or
    one back at its shell, is not live. When `hc get` fails another way, it
    can't tell, so it starts nothing. A live lead is named with its tab, read
    from `herdr-app ls`; one the window doesn't show is given a tab as below.

  Then it runs one
  `hc run --bg --json --no-parent --name factory-lead-<N>-<random> --cwd <leadCwd> --label role=lead --label handoff=request-<N>-v<V> <leadTemplate> "<task>"`,
  whose task is "You are factory. The exchange is <exchangeDir>. Your brief is
  <syn.md>. Use factory as the project name under out/." followed by the owner's
  go-ahead to build. That call has `startTimeoutMs`, 60 s unless you set it (see
  below). It never waits for, ends or answers the lead. It commits the lead
  record by itself; the new lead may write the same record as it claims, so
  git's `index.lock` and a record the lead has written but not yet committed are
  retried (3 times, 1 s apart), and a record already committed naming this lead
  counts as recorded. A record that still names this lead but isn't committed
  after the retries is committed by startLead itself.

  **How long a phrase takes.** Normally about 3 s, well inside puddlerouter's 15
  s. Every call is bounded: Capture's read 8 s, its `start_building` after a
  claim 8 s, the `hc ls` and each `hc get` 3 s, `hc run` up to `startTimeoutMs`
  (60 s unless set), the whole tab step 3 s, a dialog's screen read 3 s, and
  `hc kill` and `hc rm` when a lead is ended 3 s each. The bound stops the
  program it starts; if `hc` is a wrapper script, a process it started itself
  can outlive the bound. So a slow `hc`, swamp or herdr-app can still push one
  phrase past 15 s. A cut before `hc run` has started nothing, and a lead cut
  after it carries the handoff label, so a later phrase finds it once it is
  live; until then a repeat can start a second lead (see "How long a start may
  take")
  ([ADR-0003](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0003-startlead-bounds-and-record-cleanup.md)).

  **How long a start may take.** Herdr is sometimes slow to confirm that a lead
  has started: one start took 10.3 s and worked, and the old fixed limit of 10 s
  ended ten such starts in late December. So the limit is now the
  `startTimeoutMs` setting, 60 s when it isn't set, and you can set anything
  from 10 s to 10 minutes. A start Herdr confirms in time gets its tab and lead
  record as before. A start it doesn't confirm in time is stopped. If the
  stopped `hc run` exits nonzero, which is how Deno reports a stop unless hc
  catches it, the start is ended and removed and the answer names the limit,
  such as "hc couldn't start a lead on request-42-v1 within 60 s
  (startTimeoutMs): hc: stopped at its 60 s limit (exit 143)". If it still exits
  0, its exit 0 and its output are kept and read as hc's answer, and the answer
  names no limit. The start-lead phrase's run is limited to 2 minutes (its
  workflow's `maxWallClock`), and its other steps take time too, so a start
  limit above about 100 s is for direct `startLead` and `handAndStartLead`
  calls, not the phrase. To give starts 90 s:

  ```bash
  swamp behavior edit agent-exchange-model
  # under globalArguments, add:  startTimeoutMs: 90000
  ```

  A value below 10000 or above 600000 is refused when the instance is created.
  `swamp behavior edit` stores the value without checking it, because swamp's
  edit doesn't run the package's checks, so check an edit with
  `swamp behavior validate agent-exchange-model`: it refuses such a value, and
  so does every phrase and method run until the value is fixed, so a bad edit
  never takes effect
  ([ADR-0016](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0016-a-run-stopped-at-its-bound-is-a-timeout.md)).
  **A slow start can outlast the phrase.** puddlerouter waits 15 s for a
  phrase's answer, so with a start that takes longer, it may stop waiting and
  show no answer. If the router leaves the run going, the lead still starts and
  gets its record and tab. **Don't say the phrase again straight away:** while
  the first start is still waiting for Herdr, a second phrase can start a second
  lead on the same request. First wait until the start's limit has passed (60 s
  unless set), or ask "are the leads alive" and check that the lead is shown as
  live. Once it is live, saying the phrase again names it and starts nothing
  ([ADR-0011](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0011-a-lead-start-may-take-60-seconds.md)).

  **The tab.** Once the record is committed, the lead's terminal gets its own
  tab: `herdr-app do terminal.keep --terminal <address> --place tab`, then
  `herdr-app ls` to read back the tab the window shows it in ("<space> /
  <tab>"), once more after 0.5 s if it isn't listed yet and there is time left.
  Those herdr-app calls share 3 s. When herdr-app fails (the window isn't open),
  or the window still doesn't list the terminal, the lead keeps running, its
  record stays, and the answer gives `hc attach <address>` instead of a tab.

  If `hc run` fails, times out or doesn't answer in JSON, the terminal is ended
  and removed by its name, and any terminal of that name still labelled for the
  handoff too. If the record can't be committed, the lead is ended and removed
  and the exchange is left as it was: a record it was replacing is restored from
  git, or gets its old text back when git can't restore it (a stuck
  `index.lock`), and a record the lead wrote naming itself, never committed, is
  removed. If the lead commits its own record meanwhile, that counts as recorded
  and the lead is kept. Either way the answer says nothing was started. One case
  stays as before: if the lead commits its record and then changes it again, the
  lead is ended, its change stays uncommitted, and the next phrase refuses ("has
  changes that aren't committed") until you commit or remove that change in the
  exchange.

  **A lead waiting at a dialog.** When `hc` reports the first message as not
  sent (for example, Claude Code's folder-trust prompt in a folder it hasn't
  trusted yet), the lead is kept and recorded, and the answer gives hc's reason
  and the last lines of its screen (read within 3 s), after the tab is given, so
  the dialog waits in that tab. Answer it yourself at that terminal
  (`hc attach <terminal>`): neither method answers it.

- `terminals()`, what the "are the leads alive" recipe calls. It lists the
  terminals labelled `role=lead` and `role=helper`
  (`hc ls --json --label role=lead`, then `role=helper`) and adds each terminal
  a lead record names (`workspaces/factory/out/factory/<handoff>-lead.md`, whose
  first line is `terminal: <address>`); reviewer and worker terminals are left
  out. Each is live or not live by the same rule as `startLead` (`hc get`: hc
  shows it live and it runs a program that isn't a shell). Its tab comes from
  one `herdr-app ls` of the open window; when the window can't be read, each
  line says why it has no tab. Lines are ordered leads first, then helpers, by
  address. It only reads: no exchange commit, no `herdr-app do`, no `hc` command
  that changes a terminal. The two `hc ls` calls and the window read have 3 s
  each and the `hc get` calls, run together, 3 s, so it stays inside
  puddlerouter's 15 s. If `hc ls` or `hc get` fails, the answer says so and
  reports nothing.
- `giveTab(terminal)`: only when you ask. `<terminal>` is a terminal's address,
  such as `t9`, or its name, such as `factory-lead-42-k3x9q2`; `hc get` gives
  its address, and the window check and the keep use that address (the answer
  names both, such as "factory-lead-42-k3x9q2 (t9)"). If the terminal is live
  and no tab of the Herdr window shows it, it runs
  `herdr-app do terminal.keep --terminal <address> --place tab` and reads the
  window back, as `startLead` does, and the answer names the tab the window now
  shows ("t9 now has its own tab in the Herdr window: …, as the window reads
  back."). A terminal that isn't live, or that a tab already shows, is left as
  it is, and so is one whose liveness `hc get` can't tell (it fails or doesn't
  answer in JSON); each of these answers ends "Nothing changed." When the window
  can't be read it keeps nothing. When the keep works but the window doesn't
  list the terminal, the answer says it has no tab and gives
  `hc attach <address>`. It changes nothing else.

  ```bash
  swamp behavior run agent-exchange-model terminals --repo-dir ~/dev/puddleworks-desk
  swamp behavior run agent-exchange-model giveTab --repo-dir ~/dev/puddleworks-desk \
    --input terminal=t9
  ```

  Why terminal liveness is not the work queue's liveness, and why a tab is only
  given on request, are in
  [ADR-0008](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0008-terminal-liveness-is-not-queue-liveness.md)
  and
  [ADR-0009](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0009-a-tab-only-when-asked.md).

- `status(to, handoff)`, what the three status recipes call: one handoff's whole
  picture, read only. `to` defaults to `factory`. `handoff` is a folder name,
  such as `request-791-v1` (read in lowercase), or a Capture request number,
  such as `791`, meaning that request's `request-791-v<m>` handoff with the
  highest m, from any sender. A name under two senders gets one block each,
  headed "(from <sender>)". It reads the working tree and runs only
  `git log --diff-filter=A` over the handoff's records,
  `git --no-optional-locks status` (so the index is never written) and
  `hc get <terminal> --json` at 3 s each, run together. It writes no file and
  makes no commit. Each `status` entry holds:
  - `stage` and `records`: syn.md, syn-ack.md, ack.md and cancel.md, those that
    exist, each with the short `commit` and the `date` of the commit that added
    it, or `uncommitted: true`;
  - `notes`: the counts of `question-N.md`, `decision-N.md` and `receipt-N.md`,
    the `unanswered` question numbers (no decision's second line answers them)
    and the notes not committed;
  - `leadRecord` (`workspaces/<to>/out/<to>/<handoff>-lead.md`, or null) and
    `leads`: each `terminal: <id>` line in it, with `status` live, not live (by
    `terminals`' rule), not found, or unknown with a `reason`, and hc's `state`
    and `title`;
  - `outRecords`: every file in `workspaces/<to>/out/<to>/` named `<handoff>-…`,
    dated as the records are, and `verdicts`: for each review kind and round
    (from `<handoff>-[<kind>-]r<N>-verdict….md`; no kind is "review"), the
    latest file's first line, PASS, FAIL or unreadable;
  - `exchange`: `clean`, the number of `changed` and untracked paths, and those
    `underHandoff` (its folder and its out/ records);
  - `text`, `shortText` and `leadText`: the three recipes' answers.

  The method's `text` is the entries' `text`; with nothing found it is "No
  handoff by that name or request number in the exchange." and there is no
  `status`. Reasons write the exchange's path as "the exchange" and your home
  folder as `~`. How it reads each part is in
  [ADR-0017](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0017-one-handoffs-status-read-only.md).

  ```bash
  swamp behavior run agent-exchange-model status --repo-dir ~/dev/puddleworks-desk \
    --input handoff=request-791-v1
  swamp behavior run agent-exchange-model status --repo-dir ~/dev/puddleworks-desk \
    --input handoff=791 --literal-inputs
  ```

### Run a review round (`reviewRound`)

A review round asks one fresh reviewer to look at one exact commit of a repo,
and keeps a record of the question and the answer in the exchange. Use it each
time a candidate is ready for review; if the reviewer finds problems, fix them
in a new commit and run the next round on that commit.

`reviewRound(request, round, repo, commit, prompt)` does three things, in order:

1. It commits a **review request record** by itself, before any reviewer starts:
   `workspaces/<sender>/out/<sender>/<request>-round-<n>-review-request.md`. It
   holds the request name, the round, the repo, the commit, the reviewer
   template, the time and your prompt.
2. It runs the review through `invokeAndParse` with the instance's reviewer
   template, unchanged. The reviewer's prompt is yours plus a line naming the
   round, the repo, the commit and the record. The verdict file it commits
   starts `verdict: PASS` or `verdict: FAIL`, as every reviewer verdict does,
   and lists the request record, the repo and the commit.
3. It checks that hc no longer has the reviewer's terminal.

**It refuses before writing or starting anything** when the commit isn't a full
40-character commit ID (a short ID such as `06a1cea` or a branch name such as
`main`), the request name isn't lowercase letters, digits, `.`, `_` or `-`, the
round isn't a whole number from 1, the repo is empty or runs over more than one
line, the prompt is empty, or the instance's `agentTemplate` isn't a reviewer.
It also refuses a round that already has a request record, on disk or in the
exchange's last commit, so each round runs once.

**A repo name with credentials in it is refused**, so none reach the record or
the reviewer. These forms are caught:

- a URL, such as one starting `https://`, with a user name before the @ and the
  host, with or without a colon and a password after the user name (a token
  given as the user name counts too);
- a repo with no scheme that has a user name, a colon and a password before the
  @ and the host, whether the host ends the name or an scp-style address goes on
  with a colon and a path;
- a query or fragment key whose name contains `token`, `secret`, `password` or
  `passwd`, `api_key` (or `api-key`, `apikey`), `auth` (but not `author`),
  `signature` or `credential`, in any case, or is exactly `sig` (an Azure SAS
  signature): so `token=`, `access_token=`, `private_token=`, `client_secret=`,
  `password=`, `api_key=`, `authorization=`, `X-Amz-Signature=` and `sig=` are
  caught. A key whose name is percent-encoded is not decoded first.

A plain SSH address such as `git@github.com:puddle-works/agent-exchange.git` has
no password and is accepted. Its URL form
`ssh://git@github.com/puddle-works/agent-exchange.git` is refused, because it
has a user name before the @: give the plain SSH address or an `https://` URL
instead. A secret in any other shape, such as one in the path, is not detected,
so no refusal repeats the repo name it was given.

**A failed round keeps its record and commits no verdict.** A reviewer that
`hc wait` reports as `blocked` fails the round within 47 s at worst, as long as
each hc call stops at its bound: the turn's 44 s (see `invokeAndParse`) plus the
round's 3 s check that the reviewer is gone. A reviewer stuck at a dialog before
its first message fails the round once `hc run` answers, which can take the rest
of the turn's time. If the reviewer's reply fails or isn't JSON, or its verdict
can't be committed, the answer says why and the record stays. Run the next round
number to try again. If hc still has the reviewer afterwards, the answer says so
and gives the `hc kill` and `hc rm` that end it; if hc can't be asked, it says
that instead of claiming the reviewer is gone.

The `result` resource's `round` holds `request`, `round`, `repo`, `commit`,
`requestRecord`, `requestCommit`, `terminal`, then `verdict`, `verdictFile` and
`verdictCommit`, or `failed`, and `reviewerGone` (true, false, or null when hc
couldn't be asked). `verdict` is taken from the reply with the same mapping the
committed file starts with. The verdict file's name is built from the round's
labels and cut at 80 characters before its time, so it may end part way through
the commit ID; `round.verdictFile` in the result is its exact path. Run it on a
reviewer instance, such as Capture's `agent-exchange-reviewer`:

```bash
swamp behavior run agent-exchange-reviewer reviewRound --repo-dir ~/dev/puddleworks-desk \
  --input request=agent-exchange-765 --input round=1 \
  --input repo=puddle-works/agent-exchange \
  --input commit=06a1cea81069979086d207936d5684cb3a0f5b96 \
  --input prompt="Review the reviewRound change against issue #765. Reply with JSON: verdict and findings."
```

A passing round answers:

```text
The review round 1 of agent-exchange-765: verdict PASS, in workspaces/capture/out/capture/review-request-agent-exchange-765-round-1-commit-06a1cea81069979086d207936d5684c-<time>-verdict.md (exchange commit <id>). It names the request record workspaces/capture/out/capture/agent-exchange-765-round-1-review-request.md (exchange commit <id>), puddle-works/agent-exchange and 06a1cea81069979086d207936d5684cb3a0f5b96.
The reviewer t9 was ended and removed.
```

The prompt is written into the record as given, so put no credentials in it. Why
the round is a method here, why it runs one round at a time, and when it was
built are in
[ADR-0012](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0012-a-review-round-wraps-invokeandparse.md),
[ADR-0013](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0013-one-review-round-per-run.md)
and
[ADR-0014](https://github.com/puddle-works/agent-exchange/blob/main/docs/adr/0014-review-rounds-built-after-757-and-233.md).

### Create the instances

The recipes run the definition `agent-exchange-model`. Create it in the desk:

```bash
swamp model create @puddleworks/agent-exchange agent-exchange-model \
  --global-arg exchangeDir=$HOME/git/agent-exchange \
  --global-arg captureRepoDir=$HOME/dev/puddleworks-desk \
  --global-arg captureAs=<your email in Capture> \
  --global-arg sender=capture \
  --global-arg hcBin=hc \
  --global-arg agentTemplate=claude-reviewer \
  --global-arg agentCwd=$HOME/dev/puddleworks-desk \
  --global-arg leadTemplate=claude-lead \
  --global-arg leadCwd=$HOME/dev/builder-workbench
```

On a desk that already has `agent-exchange-model`, add the two lead settings
with `swamp behavior edit agent-exchange-model` (under `globalArguments`). Add
`startTimeoutMs` there too only if 60 s for a lead's start doesn't suit you.

Capture's review and stand-in workflows take the agent behavior as an input.
Give them their own instances, `agent-exchange-reviewer`
(`agentTemplate=claude-reviewer`) and `agent-exchange-agent`
(`agentTemplate=claude-worker`), created the same way. They stay apart from the
recipes' `agent-exchange-model`, so a long `invokeAndParse` never holds the lock
a recipe needs:

```bash
swamp workflow run @puddleworks/capture-review-spec \
  --input id=42 --input reviewer=agent-exchange-reviewer --input reviewerAs=<reviewer's email>
swamp workflow run @puddleworks/capture-stand-in \
  --input id=42 --input agent=agent-exchange-agent --input standInAs=<stand-in's email>
```

### The close step

When a request that came through the exchange is built, and
`record_build_result` has accepted its build result, close its handoff with the
name the pick-up answer gave:

```bash
swamp behavior run agent-exchange-model close --repo-dir ~/dev/puddleworks-desk \
  --input to=factory --input handoff=request-42-v1 \
  --input buildResult=<absolute path of the build result>
```

Success is an `ack.md` beside the handoff's `syn.md`, committed, and
`git -C ~/git/agent-exchange status --porcelain` empty.

### Test it

```bash
DENO=$(swamp doctor extensions --json | jq -r '.denoPath')
$DENO check extensions/models/agent_exchange.ts extensions/models/queue.ts
$DENO test --allow-read --allow-write --allow-run --allow-env extensions/models/
```

The tests run real `git` in temp repos, each with its own identity, and fake
swamp, hc and herdr-app. The hook tests plant hooks in a temp home and need git
2.55 or newer, which first runs hooks set in config; set `TEST_GIT` to its path
if the git on `PATH` is older, or they stop with a message saying so. The
queue's tests run its steps on a fixed clock with no swamp at all, and check
that each queue workflow passes the run's login.

CI (`.github/workflows/ci.yml`) runs the tests and a publish dry run. The dry
run needs two repository secrets, `SWAMP_API_KEY` and `SWAMP_SIGNIN_TOKEN`:
`swamp auth token create` prints both.
