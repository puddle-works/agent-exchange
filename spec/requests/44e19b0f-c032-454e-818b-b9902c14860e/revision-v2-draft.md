# Draft: version 2 of request 44e19b0f, adding the work queue

**Status: draft, not on the Desk.** Capture Desk writes are parked until 26 Dec
2026 while Mark's Mac is away. On or after 26 Dec, someone pastes this into
`revise_specification` on request 44e19b0f ("Hand work between Capture, Factory
and herdr agents through the agent exchange"), and Mark agrees version 2 before
2026.12.23.1 is released. Under ADR-0014 a revision of an agreed spec needs a
reason; it is the first section below.

Request #233 stays separate. It asks for Herdr's side: noticing that an agent is
alive or stuck at a question. This revision covers only the queue, which records
what herdr-agent and amp-thread-control report and acts on none of it.

## Reason for the revision

On 23 Dec 2026 Mark chose HUB-SHAPE (a): one swamp serve hub runs Capture's
request cache and agent-exchange as a work queue that knows no tool, with Herdr
and Amp at the edges. Version 1 describes only the Git exchange on the Mac,
which an Amp thread in an orb can't reach. The queue was built in agent-exchange
9fa7b48 (ADR-0002) and released as part of 2026.12.23.1 only once this version
is agreed.

## Changed fields

Each item below is added to version 1. Nothing in version 1 is removed.

### Desired outcome (one sentence added at the end)

> Work can also be handed through a queue on a shared swamp serve hub, so Herdr
> on the Mac and Amp threads, on the Mac or in an orb, take jobs from one place,
> only one of them holds a job at a time, and a stuck agent shows there with
> what it waits for.

### In scope (added)

- A second type in the same package, `@puddleworks/agent-exchange/queue`, for a
  swamp serve hub. It opens a job in a named queue, claims the oldest free job
  or a named one with a lease, renews the lease with a heartbeat that says
  whether the agent is alive or blocked and why, closes a job as done, failed or
  cancelled with a result, and lists jobs with their state now.
- One hub workflow per step, each passing the run's own login as the actor, and
  an example grants file for an opener and two tools.
- The README section and ADR-0002 that explain the queue.

### Out of scope (added)

- Answering, unblocking or ending an agent the queue shows as blocked.
- Any Capture, Herdr or Amp code in the queue type. Opening jobs for Capture
  requests is loop-exchange's; heartbeats are herdr-agent's and
  amp-thread-control's.
- Running the hub on the Box, and creating hub logins or tokens: each needs
  Mark's yes.
- Moving the Git exchange's handoffs, recipes or leads onto the queue.

### Constraints (added)

- The queue's type has no settings and no secrets. Jobs must not carry secrets,
  because every login with `read` on the queue's data can read every job.
- The actor is always the hub run's login (`run.initiatedBy`); no step takes it
  as an input a caller can choose.
- The Git exchange type, its settings and its recipes are unchanged.

### Acceptance criteria (added)

- **Q1.** Two claims sent to the hub at the same moment by different logins get
  different jobs, or one gets "Nothing to claim".
- **Q2.** When a claim's lease runs out without a heartbeat, the job lists as
  `stale`, the next claim takes it with a new claim id, and the old holder's
  heartbeat or close is refused with who holds it now.
- **Q3.** A claim id is refused from any login but the one that claimed it.
- **Q4.** A heartbeat with `blocked` and a reason is shown by `list` as that
  job's liveness and reason, and keeps the lease.
- **Q5.** Only the current claim closes a job as done or failed; its opener or
  holder can close it as cancelled; a closed job can't be claimed, renewed or
  closed again.
- **Q6.** Opening twice with the same key, by the same login, while the job
  isn't closed, returns the first job.
- **Q7.** A login with grants only on the queue workflows is refused when it
  runs the queue behavior directly.
- **Q8.** The queue is published with the package; a hub runs it only once Mark
  approves the hub.

Q1 to Q7 were shown on a local swamp serve in an orb on 23 Dec 2026 (the
end-to-end log is kept with the hub build thread,
https://ampcode.com/threads/T-01a2a261-cc79-7264-a0f4-46881fc5eebb).
