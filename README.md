# Herdr agent exchange: hand work between Capture, Factory and Herdr agents

A Herdr agent exchange: hand work between Capture, Factory and Herdr agents as
handoffs committed to a Git exchange, and run fresh Herdr reviewers or workers
whose replies are recorded there.

Starting agents (`invokeAndParse`) needs Herdr: set `hcBin` to its `hc` CLI
(herdr-core), and install the `claude-reviewer` and `claude-worker` role
templates from [Nightwire](https://github.com/jpisgeek/nightwire) with
`sh extras/deploy-templates.sh`, as its `INSTALL.md` says. Nightwire's Exchange
panel shows the exchange.

## For the user

Two phrases, answered by recipes through puddlerouter with no model call:

- **"pick up the last thing from capture"**: the newest open handoff addressed
  to factory, now claimed: its request number, title and the outcome spec's
  path, and the handoff's name for the close step. If there is no handoff, the
  most recently agreed request you're on, handed and picked up the same way.
  With neither, the answer is "Nothing to pick up: no open handoff for factory
  and no agreed request you're on."
- **"hand #42 to factory"**: request #42's agreed outcome spec is exported, and
  a handoff to factory is opened with its path. The answer gives the handoff's
  path and names `start_building` as the next step. If #42 is not agreed, it
  says so and opens nothing.

Starting the build stays your choice: neither phrase runs `start_building`.

## The exchange

The exchange is a local Git repo (`exchangeDir`). This extension writes:

- `workspaces/<to>/in/from-<sender>/<handoff>/syn.md`: a handoff, open. A
  Capture handoff is named `request-<number>-v<version>` and starts with front
  matter (`request`, `number`, `title`, `version`, `specHash`, `spec`, `page`),
  each value written as JSON.
- `syn-ack.md` beside it: claimed. `ack.md`: closed, holding the build result's
  path.
- `workspaces/<sender>/out/<sender>/outcome-spec-<id>.v<version>.json`: the
  exported spec, with every email address left out.
- `workspaces/<sender>/out/<sender>/<tags>-<time>-verdict.md`: a reviewer's
  verdict, starting `verdict: PASS` or `verdict: FAIL`.

Each record is a new file, refused if the path exists, and is committed by
itself as soon as it is written (`git add` and `git commit -- <paths>`, so
nothing else staged is swept in). If a commit fails, the files it wrote are
unstaged and removed unless they are already in `HEAD`, so the exchange is left
as it was. History is only added to: no amend, reset or rebase.

**Whose name is on the commits.** Commits use the exchange's own git identity,
`user.name` and `user.email` in the exchange repo: the person whose desk runs
the phrase. No `--author` is forced, even when puddlerouter runs a phrase inside
a Claude Code session. The tool acts for its user, so it commits as them.

## For the builder

Built by puddleworks-factory from the app spec `agent-exchange`. See
[CLAUDE.md](CLAUDE.md) for the bounded purpose and what is out of scope.

Spec:
[where it was agreed](http://127.0.0.1:3002/requests/44e19b0f-c032-454e-818b-b9902c14860e),
version 1, hash
`8bcb2d14c64c23c316767614411ec36ac06d301c866b3cb9e9f67a1a718dc71d`.

- Extension: `@puddleworks/agent-exchange` in
  `extensions/models/agent_exchange.ts`
- Workflows: `@puddleworks/agent-exchange` (`run` with a number),
  `@puddleworks/agent-exchange-recipe` ("hand #N to factory") and
  `@puddleworks/agent-exchange-recipe-pick-up` ("pick up the last thing from
  capture"). puddlerouter reads each recipe workflow's `puddlerouterRecipe` tag
  and runs the method itself.
- Delivery method: `packaged_script`

### Settings

| Setting          | What it is                                                                                                                                                        |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exchangeDir`    | Absolute path of the agent exchange Git repo, such as `~/git/agent-exchange` expanded.                                                                            |
| `captureRepoDir` | Absolute path of the swamp repo that runs Capture (the desk).                                                                                                     |
| `captureAs`      | Your email in Capture's people list; Capture's `export_outcome_spec` and `list_requests` run as this person. It is never written to the exchange.                 |
| `sender`         | The exchange name handoffs come from, such as `capture`: they are written under `in/from-<sender>/`, and other records under `workspaces/<sender>/out/<sender>/`. |
| `hcBin`          | The herdr-core binary or its `hc` alias.                                                                                                                          |
| `agentTemplate`  | The hc template `invokeAndParse` starts: `claude-reviewer` (its verdict is committed to the exchange) or `claude-worker`.                                         |
| `agentCwd`       | Working directory the Herdr agent starts in.                                                                                                                      |

### Methods

Every method but `invokeAndParse` writes one `result` resource:
`{args, items, text, ranAt}`, where `items` are handoffs (`to`, `from`, `name`,
`path`, `state`, and `number`, `title`, `spec`, `commit` when known) and `text`
is the answer.

- `run(number)`, what both recipes call. `number > 0`: hand that request to
  factory. It reads Capture's stored requests, refuses one that is not agreed,
  runs Capture's `export_outcome_spec`, and commits the spec and the handoff's
  `syn.md` together. `number == 0`: pick up the last thing. It claims the newest
  open `request-<N>-v<V>` handoff from `sender` to factory whose request is
  still agreed at that version. Handoffs of any other shape, such as a person's
  brief in `in/from-mark/`, are never claimed. With none, it runs Capture's
  `list_requests scope=mine status=agreed`, takes the request agreed most
  recently that has no handoff for that version yet, hands it and claims it.
  `number < 0` is refused.
- `open(to, handoff, body)`: write and commit `syn.md`. Refuses a handoff that
  exists, a name with `/` or `..`, or an empty body.
- `claim(to, handoff)`: write and commit `syn-ack.md`. Refuses one that is not
  open.
- `close(to, handoff, buildResult)`: write and commit `ack.md` holding the build
  result's absolute path (`~/` is expanded). Refuses one that is not claimed, or
  a path that does not exist.
- `list(to)`: the open handoffs for `to` (a `syn.md` and no `syn-ack.md`), from
  any sender, newest first by the commit that added the `syn.md`.
- `invokeAndParse(prompt, tags)`: start a fresh Herdr agent
  (`hc run --bg --no-parent --name ax-<random> --cwd <agentCwd> <agentTemplate>`),
  asking it to write its JSON reply to a temp file outside every repo with one
  shell command. It waits with `hc wait`, parses the reply (from the file, or
  else the last JSON in the agent's history), and always ends the agent
  (`hc kill`, `hc rm`). It writes a `response` resource with `parsedResponse`,
  `rawResponse`, `terminal` and `tags`. It fails if the agent is stuck at a
  dialog before its first message or waiting at a prompt, or gives no JSON reply
  in 25 minutes.

  With a reviewer template (its name holds `reviewer`) it also commits a verdict
  file. **The verdict mapping:** a reply whose `verdict` is `ready`,
  `minor_revision` or `pass` is `verdict: PASS`, because Capture only asks for
  changes on `major_revision` and `not_safe`. Anything else is `verdict: FAIL`.
  If that commit fails, the reply is still returned, and `commitError` says what
  went wrong, so a Capture review is not lost to an exchange hiccup.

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
  --global-arg agentCwd=$HOME/dev/puddleworks-desk
```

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
$DENO check extensions/models/agent_exchange.ts
$DENO test --allow-read --allow-write --allow-run --allow-env extensions/models/
```

The tests run real `git` in temp repos, each with its own identity, and fake
swamp and hc.

CI (`.github/workflows/ci.yml`) runs the tests and a publish dry run. The dry
run needs two repository secrets, `SWAMP_API_KEY` and `SWAMP_SIGNIN_TOKEN`:
`swamp auth token create` prints both.
