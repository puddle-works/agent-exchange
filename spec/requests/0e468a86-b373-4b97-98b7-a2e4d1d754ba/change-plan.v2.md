# Change plan: agent-exchange, for another request

Request: One phrase hands a request to factory and starts a visible factory lead building (version 2)

http://127.0.0.1:3002/requests/0e468a86-b373-4b97-98b7-a2e4d1d754ba

agent-exchange is already built. This request changes it; it does not replace it, and everything the app does for the requests before this one must keep working.

## What the request asks for

Problem: Getting an agreed Capture request built takes three phrases in their exact wording: "hand #N to factory" opens the handoff, "pick up the last thing from capture" claims the newest open handoff (not necessarily #N), and "start a factory lead for #N" starts the lead. Other wordings, such as "start a factory lead looking at request 9", go to the LLM. startLead runs the lead with hc run --bg --no-parent, so its terminal has no pane and doesn't show in the Herdr window; only hc ls or hc attach find it. And the brief run writes tells the lead that start_building is a separate step the owner chooses, so the lead stops and asks before building. On 2026-12-07 request #9's lead (t5m) finished its checks at 11:54 and then waited about 40 minutes for a "start" the owner couldn't see, and later waited again on a spec question in the same unseen terminal.

Desired outcome: While looking at Capture, the owner says one phrase, such as "start a factory lead looking at request 42" or "hand #42 to factory", and the request is handed, claimed and given a factory lead that is already building, in its own tab in the Herdr window. Saying the phrase is the go-ahead to build: the lead runs start_building and goes on into the build without asking first. Its questions on the spec and its approvals before merge, push, release or publish still come to the owner in that tab.

In scope:

- One method in @puddleworks/agent-exchange, called by the recipe, that for request #N: exports the agreed spec and opens the handoff request-<N>-v<V> to factory (as run(N) does today, unless that handoff is already open), claims that handoff (unless already claimed), and starts the factory lead on it as startLead does today (lead template, builder's folder, labels role=lead and handoff=request-<N>-v<V>, no parent, lead record committed).
- Showing the lead's terminal in the Herdr window: once the lead has started, it is given its own tab with herdr-app do terminal.keep (place "tab"), so it appears as a session rather than running with no pane.
- The go-ahead in the brief: syn.md no longer says "Starting the build (start_building) is a separate step that the owner chooses". It says the owner has asked for the build to start, and that the lead runs start_building (when the request is agreed; one already building is fine) and goes on into the build without asking first.
- startLead on its own ("start a factory lead for #N") also gives the lead its tab, and a lead started on a handoff with the old wording in its syn.md gets the go-ahead in its first task.
- The pick-up answer ("pick up the last thing from capture") names the start-lead phrase as the next step, in place of only the close command.
- The recipe that answers "hand #N to factory", "start a factory lead on #N", "start a factory lead for #N" and "start a factory lead looking at request N" (with or without "#" and "request"), and the README's account of the changed behaviour.

Out of scope:

- Any Capture step after start_building (record_build_result and the rest): the lead takes those with the owner's yes, as today.
- Merging, pushing, releasing or publishing without the owner's approval of the exact commit ID: unchanged by the go-ahead.
- Answering a dialog the new lead waits at, such as Claude Code's folder-trust prompt.
- Leads for any recipient other than factory.
- Any change to Capture, to the hc role templates, to /lead, to Herdr or to the Nightwire mods.
- Choosing which Herdr space the tab goes in beyond what terminal.keep does.

Constraints:

- hc and herdr-app are called with argument arrays, never through a shell. No credentials go into the task, the brief, a record or a commit.
- Each record (spec, syn.md, syn-ack.md, lead record) is committed by itself as it is written, and the exchange's history is never rewritten, as today.
- If any step fails, the steps already done stay done and recorded, nothing later runs, and the answer says which step failed and what is left; the existing phrases can finish it.
- A handoff whose lead is live (as startLead tests it today) starts nothing: the answer names that terminal and gives it a tab if it has none.
- If the Herdr window isn't open or terminal.keep fails, the lead still runs and its record stays; the answer gives the hc attach line instead of a tab.
- The whole phrase stays within puddlerouter's time limit for a recipe; the method never waits for the lead's work.
- npm and jsr dependencies are pinned.

Assumptions:

- @puddleworks/agent-exchange 2026.12.05.1 is the base: its settings, handoff layout, refusals and lead record stay as they are.
- herdr-app 0.1.20's terminal.keep gives a running terminal without a pane its own tab, and herdr-app reaches the open window from a plain shell. Tried on 2026-12-07 on request #9's lead (t5m): the tab opened in the space shown at the time, named after the terminal's hc name, and the window switched to it.
- Recipes ask for a yes before a write method runs, so the phrase alone never starts an agent.
- The factory lead knows how to run start_building and the build from the brief and the factory-build skill, as request #9's lead did.
- This request is the owner's agreement to change two earlier choices: in #267 starting a lead was its own step, and #228 and #267 left start_building to the owner.

## Acceptance criteria

- R1: "start a factory lead on #42", "start a factory lead for #42", "start a factory lead looking at request 42" and "hand #42 to factory" are each answered by a recipe, with no LLM call, as the recipe's examples describe.
- R2: For an agreed request #N with no handoff, one phrase leaves the exchange with the exported spec, syn.md and syn-ack.md for request-<N>-v<V>, and a committed lead record naming the new lead's terminal, and nothing uncommitted.
- R3: The same phrase on a handoff that is already open claims it and starts the lead; on one already claimed with no live lead it starts the lead; it never opens a second handoff for the same version.
- R4: After a start, herdr-app ls shows the lead's terminal in a tab of the Herdr window, and the answer names the terminal and its tab.
- R5: syn.md for a new handoff says the owner has asked for the build to start, and does not say start_building is a separate step the owner chooses. The lead's first task says the same.
- R6: When #N isn't agreed (or building), nothing is opened, claimed or started, and the answer says so.
- R7: When a lead is already live on the handoff, nothing is started; the answer names that terminal, and the terminal is given a tab if it had none.
- R8: With the Herdr window closed, the lead still starts and is recorded, and the answer gives the hc attach line.
- R9: "pick up the last thing from capture" still claims as today, and its answer names the start-lead phrase as the next step. "start a factory lead for #N" on a claimed handoff starts the lead with its tab and the go-ahead.
- R10: open, claim, close, list and invokeAndParse behave as in 2026.12.05.1: their existing tests pass unchanged.
- R11: The new version of @puddleworks/agent-exchange is published to the registry, and the desk uses the released version.

## Phrases to answer

- "hand #42 to factory": Request #42 is handed and claimed, and a factory lead is building it: the answer names the lead's terminal and its tab in the Herdr window, the handoff's path and the lead record's exchange commit. If a lead is already live on it, the answer names that lead's terminal and tab and starts nothing.
- "start a factory lead looking at request 42": As for "hand #42 to factory".
- "start a factory lead on #42": As for "hand #42 to factory".
- "start a factory lead for #42": As for "hand #42 to factory".

With nothing to show, the answer is: Nothing was started: request #N isn't agreed, so it can't be handed to factory.

## The app as it is

Purpose: Hand work between Capture, Factory and herdr agents as handoffs committed to the agent exchange, start a factory lead on a claimed handoff, and run fresh herdr reviewers or workers whose replies are recorded there.

Out of scope today:

- Any change to Capture itself. herdr agents connect through the existing invokeAndParse seam.
- Starting the build automatically. start_building stays a separate step that the owner chooses; a factory lead started with startLead still asks the owner before each Capture step.
- Starting a lead as part of handing or picking up: startLead is its own step that the owner chooses.
- Answering a dialog a new agent waits at, such as Claude Code's folder-trust prompt, or attaching to its terminal for the owner.
- Leads for any recipient other than factory.
- Changes to the hc role templates or to the Nightwire Exchange panel.
- A remote for the exchange, or pushing it anywhere.

## What it affects

- Agree with the user any change to the purpose, inputs, settings, output, out of scope or delivery in spec/app-spec.json; do not guess. Something this request puts in scope may be on the app's out-of-scope list today: agree taking it off.
- Write a test (or a manual check) for each acceptance criterion first. The reviewer maps them in spec/requests/0e468a86-b373-4b97-98b7-a2e4d1d754ba/acceptance.json; the requests before this one keep their own maps.
- A phrase needs a recipe that answers it: a recipe workflow of its own for a new method, listed in the manifest, or a wider pattern on one that is there. Readiness checks this request's phrases, and its build result reports the recipes that answer them.
- Update the app's section of CLAUDE.md (purpose, inputs, settings, out of scope) and the README to match.
- Keep agent-exchange.app-definition.json, at the repo's root, in step with the app's settings: it lists each one and whether it is secret, ships in the package (the manifest's additionalFiles), and readiness checks it against the type. An app built before app definitions has none: write it as docs/contracts/app-definition.md in the Factory says, and list it in additionalFiles.
- Bump the manifest's version.
- Change the finished code only where this request needs it; keep everything else as it is.
