# 0002: agent-exchange adds a work queue that knows no tool, for a swamp hub

## Status

Decided 2026-12-23 in commit 9fa7b48: agent-exchange adds the work queue type
`@puddleworks/agent-exchange/queue` for a swamp serve hub, on Mark's choices
below. Released in agent-exchange 2026.12.23.1 on 23 Dec 2026; not on any real
hub.

**The queue's spec.** This package was built from an agreed spec (Capture
request 44e19b0f, version 1), and CLAUDE.md says anything beyond it needs a new
spec. On 24 Dec 2026 Mark chose QSPEC (a): the queue needs its own version of
that spec, and his HUB-SHAPE (a) answer is not its agreement. Version 2 of
request 44e19b0f, which adds the queue, is described in
[`spec/requests/44e19b0f-c032-454e-818b-b9902c14860e/revision-v2.md`](../../spec/requests/44e19b0f-c032-454e-818b-b9902c14860e/revision-v2.md).
It was agreed on Capture's Desk on 26 Dec 2026 at 12:31Z, specHash
`3c2f000e5585b824912c253904b772faa406201f4a7cbe9bbc259fec5c694ff8`, and Mark
chose to keep that agreement (Y458 keep). The committed copy,
`outcome-spec.v2-draft.json`, had a stray `"version": 1` inside its
specification, which Capture's spec content doesn't carry, so its own hash
differed; with that line removed it hashes to the agreed value. (On 23 Dec Mark
had first chosen QSPEC (b), treating HUB-SHAPE (a) as the agreement; he reopened
it and changed it to (a).)

Mark chose HUB-SHAPE (a), HUB-UNPARK (b) and HUB-NOW (b) on 23 Dec 2026, in his
Puck thread (T-01a2a24b-f0a9-7684-808b-7cd991c77ed8). The whole hub design is
Capture's
[ADR-0038](https://github.com/puddle-works/puddleworks-capture/blob/main/docs/adr/0038-reservoir-hub-cache-and-queue.md).
This record covers only what it means for agent-exchange.

## Context

Mark works with agents in Herdr on his Mac and in Amp, on the Mac and in orbs.
He wants the shared part to belong to neither: "While the endpoints can be amp
and herdr specific the central stuff should be independent. Use swamp".

agent-exchange's handoffs live in a Git folder on the Mac with no remote, so an
Amp thread in an orb can't see them. The same behavior also holds Capture's
wiring and the code that starts Herdr agents. The 5 Dec split plan already moves
those out, into loop-exchange and herdr-agent, and leaves agent-exchange as the
generic part.

Capture request #233, agreed on 22 Dec, asks for checks that an agent is still
alive and for agents stuck on a question to be spotted, and reported, never
unblocked.

## Decision

agent-exchange gains a second type, `@puddleworks/agent-exchange/queue`, meant
to run on a shared swamp serve hub (Reservoir). It has five methods, each also a
`@puddleworks/agent-exchange-queue-*` workflow: `open`, `claim`, `heartbeat`,
`close` and `list`.

- **A job knows no tool.** It is a queue name, a title, a body, up to 20 named
  values, an optional key from its opener, a claim and a result. Nothing in the
  type mentions Capture, Factory, Herdr or Amp.
- **A claim is a lease.** It lasts 15 minutes unless the claimer asks for
  between 1 minute and a day, and each heartbeat renews it. A lease that runs
  out leaves the job `stale`; the next claim takes it with a new claim id, and
  the old holder is refused from then on. No timer runs: each step checks the
  leases when it runs.
- **Liveness is reported, never fixed (#233).** Each heartbeat says `alive` or
  `blocked`, with a reason. herdr-agent and amp-thread-control decide which,
  from what they can see of their agent. The queue records it and shows it.
- **The login is the actor.** The workflows pass `run.initiatedBy` as `by`, and
  tools get `run` only on the workflows, plus `read` on the queue's data to
  fetch their answers. A claim id is refused from any login but the one that
  claimed.
- **One step at a time.** swamp runs one method at a time per behavior, holding
  a lock on its data, so two claims at once never get the same job.
- **Amp signs in as one login.** Amp threads, on the Mac or in an orb, share one
  hub login, `user:amp`, whose server token is kept as an Amp workspace secret.
  Each thread puts its own link in `worker` when it claims, so the hub shows
  which thread holds a job. Mark chose this (AMPAUTH (a)) on 23 Dec 2026. The
  login and the secret are made only when the hub is deployed, which waits for
  Mark.
- **The Git exchange stays.** The existing `@puddleworks/agent-exchange` type,
  its recipes and leads are unchanged until loop-exchange and herdr-agent take
  them over. A desk keeps whatever version it has pinned.

## Consequences

**Good:**

- Herdr and Amp, wherever they run, take work from one place, and only one of
  them holds a job at a time.
- A stuck agent shows on the hub with what it waits for.
- A new tool needs only its own edge piece and a login.

**Trade-offs:**

- Until loop-exchange and herdr-agent exist, the package holds both the old Git
  exchange and the new queue. Its spec (`spec/app-spec.json`, request 44e19b0f)
  still describes only the first, and the queue was released before its own spec
  version was agreed (see Status).
- Every Amp thread shares `user:amp`, so the hub tells Amp threads apart only by
  the `worker` label they give, and one leaked token lets anyone act as every
  Amp thread until it is revoked.
- The queue needs the hub up. When it is down, nothing can be claimed.
- Each step reads every job, closed ones included. That is fine for hundreds of
  jobs, not for many thousands; closed jobs will need archiving later.
- Any login with `read` on the queue's data can read every job, including claim
  ids. That is safe because a claim id is useless from another login, but jobs
  shouldn't carry secrets.

## Decided since

On 24 Dec 2026 the owner settled where the hub runs and how Amp uses the queue.
Capture's
[ADR-0040](https://github.com/puddle-works/puddleworks-capture/blob/main/docs/adr/0040-amp-reaches-the-hub-on-the-capture-box.md)
records the whole route. For this package it means:

- **Amp threads claim with a 60-minute lease (AMPBEAT (a)).** Each Amp thread
  sends its own `alive` heartbeat between its steps. Nothing on the hub watches
  threads, so a thread that stops frees its job when its lease runs out. How a
  blocked Amp thread is spotted is decided later.
- **Building is the lock until the hub is live (AXSYNC-3 (a)).** This is
  interim. Until then, Capture's Building status is the shared signal between
  Herdr and Amp, and the queue isn't used for real work. Once the hub is live, a
  tool claims the job here first, then marks the request Building.
- **The Git exchange is Herdr's alone** until herdr-agent moves onto the queue.
  Then it retires.
- A job's `title`, `body` and named values (`meta`), a claim's `worker`, a
  heartbeat's `detail` and a close's `result` are data
  (`.meta({ data: true })`), as they are stored as given; see ADR-0010 (Y716
  review F3, F4).
- **The spec copy was edited once.** On 24 Dec 2026 the `recordedBy` value in
  `spec/app-spec.json` was changed to "the owner", under the personal-details
  rule, so the copy no longer matches Capture's export byte for byte, and its
  own hash differs. No spec hash covers that field, and nothing here reads it.
