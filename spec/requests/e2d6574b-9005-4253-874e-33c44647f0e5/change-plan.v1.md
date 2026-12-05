# Change plan: agent-exchange, for another request

Request: Start a factory lead from Capture for a claimed handoff (version 1)

http://127.0.0.1:3002/requests/e2d6574b-9005-4253-874e-33c44647f0e5

agent-exchange is already built. This request changes it; it does not replace it, and everything the app does for the requests before this one must keep working.

## What the request asks for

Problem: After a Capture request is handed to factory and the handoff is claimed, nothing starts the factory lead. "hand #N to factory" and "pick up the last thing from capture" (@puddleworks/agent-exchange, request #228) write syn.md and syn-ack.md in the agent exchange and stop. The claimed handoff waits until the owner opens a Herdr terminal and runs /lead factory, or types the hc run ... claude-lead command by hand with the exchange and the brief's path filled in.

Desired outcome: One phrase in Capture starts the factory lead on a claimed handoff. "start a factory lead for #42" starts a lead from the hc lead template in a new Herdr terminal in the builder's folder, with the handoff's syn.md as its brief, records the lead's terminal in the exchange and says which terminal to attach to. The owner still chooses when a lead starts, and the lead's questions and the /factory-build decisions still come to the owner at that terminal.

In scope:

- A new method, startLead(number), in @puddleworks/agent-exchange. It finds the claimed handoff workspaces/factory/in/from-<sender>/request-<N>-v<V>/ for request #N and starts a lead on it with hc run in the background, with no parent terminal.
- The lead's first task names the recipient (factory), the exchange's path, the brief's path (the handoff's syn.md) and factory as the project name under out/, as the hand-typed command does today.
- A lead record: workspaces/factory/out/factory/request-<N>-v<V>-lead.md, first line "terminal: <address>", committed to the exchange by itself as soon as the lead has started, in the form /lead writes.
- Refusals that start nothing: no handoff for #N, a handoff that is open (not yet claimed) or closed, a handoff for a version Capture no longer has agreed, and a handoff whose lead record names a terminal that is still live.
- Two new settings: the lead template (such as claude-lead) and the builder's folder the lead starts in (such as ~/dev/builder-workbench expanded).
- The recipe that answers "start a factory lead for #N", and the README's account of the new method and settings.

Out of scope:

- Starting a lead as part of handing or picking up. It stays its own step that the owner chooses.
- Any Capture step on the request (start_building, record_build_result and the rest). The lead takes those with the owner's yes, as today.
- Answering a dialog the new agent waits at, such as Claude Code's folder-trust prompt, or attaching to its terminal for the owner.
- Leads for any recipient other than factory.
- Any change to Capture, to the hc role templates, to /lead or to the Nightwire Exchange panel.
- Changes to what open, claim, close, list, run and invokeAndParse do today.

Constraints:

- The lead must outlive the session and the method run that started it: it is started with no parent terminal, and startLead does not wait for it or end it.
- hc is called with an argument array, never through a shell. No credentials go into the task, the lead record or any commit.
- Records are added as new commits holding only that record. The exchange's history is never rewritten. A lead record that names a lead that is no longer live is replaced by a new commit of the same file.
- If the lead record can't be committed, the lead that was just started is ended and removed, and the answer says nothing was started.
- If hc reports that the first message was not sent (the agent waits at a dialog), the lead is left running, its terminal is recorded, and the answer says what it waits for and that the owner must answer it.
- A lead is live as /lead tests it: hc get finds the terminal, its state is live and its foreground program is not a bare shell.
- npm and jsr dependencies are pinned.

Assumptions:

- @puddleworks/agent-exchange 2026.12.03.1 is the base: its settings (exchangeDir, captureRepoDir, captureAs, sender, hcBin) and its handoff layout stay as they are.
- hc (herdr-core) and the lead template are installed on the machine that runs the behavior. A terminal started with hc run --bg --no-parent keeps running after the process that started it exits (checked on this machine on 2026-12-04).
- The builder's folder is a trusted folder for Claude Code, so the lead normally gets its first message without a dialog.
- Recipes ask for a yes before a write method runs, so the phrase alone never starts an agent.
- Request #228 listed starting the build automatically as out of scope. Starting a lead is not start_building: the lead still asks the owner before each Capture step. This request is the agreement to add it.

## Acceptance criteria

- L1: "start a factory lead for #42" is answered by a recipe, with no LLM call, as the recipe's example describes.
- L2: With a claimed handoff for request #N at Capture's agreed version, startLead starts one terminal from the lead template in the builder's folder, labelled role=lead, with no parent. Its task names factory, the exchange's path and the handoff's syn.md.
- L3: After a start, the exchange holds workspaces/factory/out/factory/request-<N>-v<V>-lead.md with the first line "terminal: <address>", committed by itself, and the exchange has nothing uncommitted. The answer gives the terminal's address and name, how to attach to it (hc attach), the handoff's path and the exchange commit.
- L4: startLead starts nothing and says why when there is no handoff for #N, when the handoff is open and not yet claimed, when it is closed, and when Capture's agreed version of #N is no longer the handoff's version.
- L5: When the lead record names a terminal that is still live, startLead starts nothing and names that terminal. When the recorded terminal is finished, missing or back at a bare shell, it starts a new lead and commits the record again with the new terminal.
- L6: The lead is still running after the method run and the session that started it have ended. startLead returns without waiting for the lead's work.
- L7: When hc reports the first message as not sent, the lead is not ended, its terminal is recorded, and the answer shows the last lines of its screen and says the owner must answer the dialog.
- L8: When hc fails to start the terminal, or the lead record can't be committed, no terminal is left running, no record is left in the exchange and the answer says so.
- L9: open, claim, close, list, run and invokeAndParse behave as in 2026.12.03.1: their existing tests pass unchanged.
- L10: The new version of @puddleworks/agent-exchange is published to the registry, and the desk uses the released version with the two new settings filled in.

## Phrases to answer

- "start a factory lead for #42": A factory lead is started on request #42's claimed handoff: the answer names the lead's Herdr terminal and how to attach to it, the handoff's path and the lead record's exchange commit. If a lead is already live on it, the answer names that terminal and starts nothing.

With nothing to show, the answer is: No claimed handoff to factory for that request. Hand it to factory and pick it up first.

## The app as it is

Purpose: Hand work between Capture, Factory and herdr agents as handoffs committed to the agent exchange, and run fresh herdr reviewers or workers whose replies are recorded there.

Out of scope today:

- Any change to Capture itself. herdr agents connect through the existing invokeAndParse seam.
- Starting the build automatically. start_building stays a separate step that the owner chooses.
- Changes to the hc role templates or to the Nightwire Exchange panel.
- A remote for the exchange, or pushing it anywhere.

## What it affects

- Agree with the user any change to the purpose, inputs, settings, output, out of scope or delivery in spec/app-spec.json; do not guess. Something this request puts in scope may be on the app's out-of-scope list today: agree taking it off.
- Write a test (or a manual check) for each acceptance criterion first. The reviewer maps them in spec/requests/e2d6574b-9005-4253-874e-33c44647f0e5/acceptance.json; the requests before this one keep their own maps.
- A phrase needs a recipe that answers it: a recipe workflow of its own for a new method, listed in the manifest, or a wider pattern on one that is there. Readiness checks this request's phrases, and its build result reports the recipes that answer them.
- Update the app's section of CLAUDE.md (purpose, inputs, settings, out of scope) and the README to match.
- Keep agent-exchange.app-definition.json, at the repo's root, in step with the app's settings: it lists each one and whether it is secret, ships in the package (the manifest's additionalFiles), and readiness checks it against the type. An app built before app definitions has none: write it as docs/contracts/app-definition.md in the Factory says, and list it in additionalFiles.
- Bump the manifest's version.
- Change the finished code only where this request needs it; keep everything else as it is.
