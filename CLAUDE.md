<!-- BEGIN swamp managed section - DO NOT EDIT -->
# Swamp

This repository is managed with [swamp](https://github.com/swamp-club/swamp).

## Rules

1. **Search before you build.** To use a behavior the repo already has, run it — `swamp behavior list <keyword> --json` shows its methods and arguments. When building new automation for AWS, APIs, or any external service: (a) search community extensions with `swamp extension search <query>` — prefer `@swamp/*` official extensions first, (b) search local/installed types with `swamp behavior type search <query>`, (c) if a community extension exists, install it with `swamp extension pull <package>` instead of building from scratch, (d) extend an existing type if it covers the domain but lacks the method you need, (e) only create a custom extension behavior in `extensions/models/` as a last resort. Use the `swamp` skill for guidance. The `command/shell` behavior is ONLY for ad-hoc one-off shell commands, NEVER for wrapping CLI tools or building integrations.
2. **Extend, don't be clever.** When a behavior covers the domain but lacks the method you need, extend it with `export const extension` — don't bypass it with shell scripts, CLI tools, or multi-step hacks. One method, one purpose. Use `swamp behavior type describe <type> --json` to check available methods.
3. **Use the data model.** Once data exists in a behavior (via `lookup`, `start`, `sync`, etc.), reference it with CEL expressions. Don't re-fetch data that's already available.
4. **CEL expressions everywhere.** Wire behaviors together with CEL expressions. Always prefer `data.latest("<name>", "<dataName>").attributes.<field>` over the deprecated `model.<name>.resource.<spec>.<instance>.attributes.<field>` pattern.
5. **Verify before destructive operations.** Always `swamp behavior get <name> --json` and verify resource IDs before running delete/stop/destroy methods.
6. **Prefer fan-out methods over loops.** When operating on multiple targets, use a single method that handles all targets internally (factory pattern) rather than looping N separate `swamp behavior run` calls against the same behavior. Multiple parallel calls against the same behavior contend on the per-behavior lock, causing timeouts. A single fan-out method acquires the lock once and produces all outputs in one execution. Check `swamp behavior type describe` for methods that accept filters or produce multiple outputs.
7. **Extension npm deps are bundled; pin them.** Swamp's bundler inlines all npm packages (except zod) into extension bundles at bundle time. When the extension has a `deno.json`, the `deno.lock` beside it decides which versions are bundled; otherwise the registry's current release does. Always pin explicit versions in `npm:` and `jsr:` import specifiers (e.g., `npm:lodash-es@4.17.21`) — `swamp extension push` warns on unpinned and range specifiers.
8. **Reports for reusable data pipelines.** When the task involves building a repeatable pipeline to transform, aggregate, or analyze behavior output (security reports, cost analysis, compliance checks, summaries), create a report extension. Use the `swamp` skill for guidance.
9. **"Workflow" means a swamp workflow.** In this repository the word "workflow" (and "create/run/execute/validate/debug workflow", "automate", "orchestrate", "automated/nightly job") refers to a swamp workflow — a declarative YAML DAG of behavior-method steps authored via `swamp workflow create`. Load and follow the `swamp` skill for these requests. Do NOT interpret these as a request to build an agent task list, spin up worktrees, or schedule a cron/remote agent. Only use those orchestration mechanisms when the user explicitly names one (e.g. "task list", "subagent", "worktree", "cron", "remote agent") or explicitly asks you to do the work yourself step by step rather than author a swamp workflow.
10. **Use swamp, don't bypass it.** Always work through swamp commands — don't go around them with raw shell tools. Use `swamp data query` to find data, not `grep`/`find` on `.swamp/` files. Use behavior methods to interact with resources, not `curl`/`aws`/`gcloud`/`kubectl` when a behavior type already wraps that API — check with `swamp behavior type search`. Learn a behavior's methods and arguments from `swamp behavior list <keyword> --json` or `swamp behavior type describe <type> --compact --json`; use `swamp help` for a flag you have not seen or when a command is rejected, not guesswork. Composing with swamp output is fine (e.g. piping `--json` through `jq`) — the anti-pattern is bypassing swamp entirely.
11. **Inspect reports after failures.** When a behavior method or workflow run fails, inspect its generated reports before retrying or changing definitions. Reports run even on failure and capture structured diagnostics — error messages, execution status, arguments, and data output pointers. Use `swamp report get @swamp/method-summary --model <model> --json` for method failures or `swamp report get @swamp/workflow-summary --workflow <workflow> --json` for workflow failures. Run `swamp help report get` to confirm current retrieval syntax.

## Skills

**IMPORTANT:** Always load swamp skills, even when in plan mode. The skills provide
essential context for working with this repository.

- `swamp` - Swamp CLI — behaviors, workflows, data, vaults, extensions, publishing, repos, reports, issues, and troubleshooting
- `swamp-getting-started` - Interactive onboarding for new swamp users

## Getting Started

If you were asked to read a task brief under `tasks/` (a file whose first
line is `<!-- swamp start brief v1 -->`), read that brief, then invoke the
`swamp-getting-started` skill and follow it from its brief entry point.

If the user is new to swamp or asks to get started, or a swamp command you
run shows this repository has no behaviors yet, invoke the
`swamp-getting-started` skill. It checks for existing behaviors itself and walks
new users through an interactive onboarding tutorial.

Otherwise, use the `swamp` skill to work with swamp behaviors.

## Commands

Use `swamp --help` to see available commands. For a machine-readable JSON
schema of the CLI (commands, options, arguments) intended for agent
consumption, run `swamp help [<command>...]` — e.g. `swamp help` returns
the full tree, and `swamp help behavior run` scopes to a subtree.

Behaviors (formerly models) are managed with `swamp behavior` — e.g.
`swamp behavior run <name> <method>` (or
`swamp behavior run @<type> <method> <name>` to run against a type
directly). Every `swamp model …` spelling remains supported.
<!-- END swamp managed section -->

## Puddle repo

This repo is a puddle made from `puddle-works/puddle-template` ([ADR-004][adr]).
It holds one puddle: one extension with one bounded purpose.

- `make test` runs every test in `extensions/models/`. One of them checks that
  each workflow is a `workflow-*.yaml` file with its own UUID `id`; swamp skips
  any other file without a word.
- `make contracts-check` and `make guardrails-check` run the shared checks from
  puddle-tooling. Every workflow in `workflows/` needs `maxReruns` and
  `maxWallClock` tags, and a workflow that reads another model's data with
  `data.latest` needs an entry in `contracts.ts`.
- `make publish VISIBILITY=private DRY_RUN=1` runs the publish dry run. Never
  push with `--yes`; `VISIBILITY` must equal `visibility:` in `manifest.yaml`.
- Review reports live in `swamp-extension-review/` and are committed with the
  version they review. `.claude/settings.json` asks before each adversarial
  review round starts, since a round costs a fresh agent: a build has two at
  most, publish included, as Factory's `round` counts them.
- `example.ts`, its test and `workflows/workflow-example.yaml` are
  placeholders. Replace them; do not extend them.
- A web UI is Preact rendered on the server, written with `h()` in `.ts`,
  because the swamp registry rejects `.tsx`. Capture's page works this way
  ([ADR-006][ui]).

[adr]: https://github.com/puddle-works/puddleworks-apps/blob/main/docs/adr/ADR-004-one-repo-per-puddle.md
[ui]: https://github.com/puddle-works/puddleworks-capture/blob/main/docs/adr/ADR-006-preact-on-the-server.md

<!-- BEGIN puddleworks-factory app section -->
# agent-exchange

Hand work between Capture, Factory and herdr agents through the agent exchange. Built by puddleworks-factory from the app spec `agent-exchange`;
the specification below was agreed before it was handed over.

Spec: [where it was agreed](http://127.0.0.1:3002/requests/44e19b0f-c032-454e-818b-b9902c14860e), version 1, hash `8bcb2d14c64c23c316767614411ec36ac06d301c866b3cb9e9f67a1a718dc71d`.

## Bounded purpose

Hand work between Capture, Factory and herdr agents as handoffs committed to the agent exchange, start a factory lead on a claimed handoff, and run fresh herdr reviewers or workers whose replies are recorded there.

## Inputs (the run form)

- `number` (integer, `0`) — The Capture request to hand to factory, such as 42. Leave it at 0 to pick up the last thing instead: the newest open handoff to factory, or else the most recently agreed request you are on.

## Settings (set once per model instance)

- `exchangeDir` — Absolute path of the agent exchange Git repo, such as ~/git/agent-exchange expanded.
- `captureRepoDir` — Absolute path of the swamp repo that runs Capture (the desk).
- `captureAs` — Your email in Capture's people list; Capture commands act as this person.
- `sender` — The exchange name handoffs come from, such as capture: they are written under in/from-<sender>/.
- `hcBin` — The herdr-core binary or its hc alias.
- `agentTemplate` — The hc template invokeAndParse starts: claude-reviewer (its verdict is committed to the exchange) or claude-worker.
- `agentCwd` — Working directory the herdr agent starts in.
- `leadTemplate` — The hc lead template startLead starts, such as claude-lead. Leave it unset if you don't start leads; startLead then refuses and names it.
- `leadCwd` — The builder's folder the factory lead starts in, such as ~/dev/builder-workbench expanded. Leave it unset if you don't start leads; startLead then refuses and names it.

## Output

The handoff it opened or claimed, as text: its path in the exchange, the request number and title, the outcome spec path and the exchange commit, or the whenEmpty line when there is nothing to pick up. For startLead, the factory lead it started on a claimed handoff: the lead's terminal and how to attach to it, the handoff's path and the lead record's exchange commit, or why it started nothing.

## Out of scope

- Any change to Capture itself. herdr agents connect through the existing invokeAndParse seam.
- Starting the build automatically. start_building stays a separate step that the owner chooses; a factory lead started with startLead still asks the owner before each Capture step.
- Starting a lead as part of handing or picking up: startLead is its own step that the owner chooses.
- Answering a dialog a new agent waits at, such as Claude Code's folder-trust prompt, or attaching to its terminal for the owner.
- Leads for any recipient other than factory.
- Changes to the hc role templates or to the Nightwire Exchange panel.
- A remote for the exchange, or pushing it anywhere.

Anything on this list, or anything beyond the purpose above, needs a new
spec. Do not add it here, and do not add permissions or secrets the
settings above do not name.

## Finishing the draft

1. Replace the `run` stub in `extensions/models/agent_exchange.ts` with the
   real behaviour. Keep the argument names: the workflow and the run form
   depend on them.
2. Give `ResultSchema.items` the shape of the output above, and add tests for
   the behaviour to `extensions/models/agent_exchange_test.ts`. Leave the
   generated tests as they are: they stub `run`, so they keep passing. Tests
   of the behaviour call `run` directly with working settings.
3. If the tests need permissions (`--allow-read`, `--allow-net`, …), add the
   same flags to the "Test it" command in `README.md` and to the test commands
   in `.github/workflows/ci.yml`, and, if the repo has a `Makefile`, to its
   `test` target.
4. `deno check` and `deno test` must pass before review.

A web UI is Preact rendered on the server, written with `h()` in `.ts`,
because the swamp registry rejects `.tsx`. The Factory's viewer works this
way.

## Recipe

These phrases were agreed for this app:

- "pick up the last thing from capture": The newest open handoff addressed to factory, now claimed: its request number, title and the outcome spec's path. If there is no handoff, the most recently agreed request the owner is on, picked up the same way.
- "hand #42 to factory": Request #42's agreed outcome spec is exported, and a handoff to factory is opened with its path. The answer gives the handoff's path and names start_building as the next step.
- "start a factory lead for #42" (request [e2d6574b](http://127.0.0.1:3002/requests/e2d6574b-9005-4253-874e-33c44647f0e5), version 1): A factory lead is started on request #42's claimed handoff: the answer names the lead's Herdr terminal and how to attach to it, the handoff's path and the lead record's exchange commit. If a lead is already live on it, the answer names that terminal and starts nothing.

Each phrase has its own recipe workflow, listed in `manifest.yaml` (labelled
`puddlerouter-recipe`): `workflow-agent-exchange-recipe.yaml` ("hand #N to
factory", `run` with the number), `workflow-agent-exchange-recipe-pick-up.yaml`
("pick up the last thing from capture", `run` with 0) and
`workflow-agent-exchange-recipe-start-lead.yaml` ("start a factory lead for
#N", `startLead`; when there is no claimed handoff it answers "No claimed
handoff to factory for that request. Hand it to factory and pick it up
first.").

<!-- END puddleworks-factory app section -->

File bugs and follow-ups as GitHub issues in this repo; don't run bd.
