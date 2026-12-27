/**
 * @puddleworks/agent-exchange/queue — a work queue on a swamp serve hub.
 *
 * Jobs move from open to claimed to closed. A claim holds a lease that its
 * holder renews with heartbeats; a lease that runs out frees the job for the
 * next claim, which gets a new claim id, so the old holder's late heartbeat or
 * close is refused. Each heartbeat says whether the holder's agent is alive or
 * blocked, and why. The queue records that and never acts on it.
 *
 * The queue knows nothing about Capture, Factory, Herdr or Amp: a job is a
 * title, a body, named values and a result. Tools reach it through the hub's
 * agent-exchange-queue-* workflows, which pass the run's own login (`run.initiatedBy`) as
 * `by`, so a caller can't act under another login. See docs/adr/0002 and
 * Capture's ADR-0038.
 *
 * swamp runs one method at a time on a behavior, holding a lock on its data,
 * so two claims sent at once never get the same job.
 *
 * @module
 */
import { z } from "npm:zod@4.6.7";

export const JOB_FORMAT = "puddleworks.dev/agent-exchange-job/v1";
export const RESULT_FORMAT = "puddleworks.dev/agent-exchange-queue-result/v1";
export const JOB_SPEC = "job";

/** A claim lasts this long unless the claimer asks for another length. */
export const DEFAULT_LEASE_SECONDS = 900;

const Name = z.string().regex(
  /^[a-z0-9][a-z0-9._-]{0,63}$/,
  "Use 1 to 64 lower-case letters, digits, '.', '_' or '-', starting with a letter or digit.",
);
/** A named value's key: letters of either case, digits, '.', '_' or '-'. */
const MetaKey = z.string().regex(
  /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,
  "Use 1 to 64 letters, digits, '.', '_' or '-', starting with a letter or digit.",
);
const By = z.string().min(1).max(200).describe(
  "Who is acting: the hub's agent-exchange-queue-* workflows pass the run's login (run.initiatedBy).",
);
const JobId = z.string().uuid().describe("The job's id, from open or list.");
const ClaimId = z.string().uuid().describe("The claim id claim handed back.");
const LeaseSeconds = z.coerce.number().int().min(60).max(86_400);

/** Optional, where a workflow passes "" (or 0, or "0") for a value left out. */
const unsetIfBlank = <T extends z.ZodType>(schema: T) =>
  z.preprocess(
    (v) => (v === "" || v === null || v === 0 || v === "0" ? undefined : v),
    schema.optional(),
  );

export const OpenArgsSchema = z.object({
  by: By,
  queue: Name.describe("The queue to add the job to, such as factory."),
  // title, body, meta, worker, detail and result are free text stored as
  // given, so they are data: on a swamp that honours data: true, `${{ ... }}`
  // in them is never evaluated (AX716-F3, F4, ADR-0010).
  title: z.string().min(1).max(200).describe("What the job is, in one line.")
    .meta({ data: true }),
  body: z.string().max(20_000).default("").describe(
    "What the holder needs to do it.",
  ).meta({ data: true }),
  meta: z.record(MetaKey, z.string().max(500)).refine(
    (m) => Object.keys(m).length <= 20,
    "At most 20 named values.",
  ).default({}).describe(
    "Named values a tool reads, such as request or specHash. The queue doesn't read them.",
  ).meta({ data: true }),
  key: unsetIfBlank(z.string().min(1).max(200)).describe(
    "The opener's own key for this job. Opening again with a key the same login used for a job not yet closed in the same queue returns that job instead of a second one.",
  ),
});
export type OpenArgs = z.infer<typeof OpenArgsSchema>;

export const ClaimArgsSchema = z.object({
  by: By,
  queue: Name.describe("The queue to claim from."),
  job: unsetIfBlank(JobId).describe(
    "Claim this job. Leave it out to claim the oldest free job in the queue.",
  ),
  worker: z.string().max(500).default("").describe(
    "Which of the caller's agents holds it, such as a Herdr terminal or an Amp thread link.",
  ).meta({ data: true }),
  claimKey: unsetIfBlank(z.string().min(1).max(200)).describe(
    "The claimer's own key for this claim, such as its thread link. Claiming again with a key the same login holds a live claim under in this queue returns that job instead of a second one.",
  ),
  leaseSeconds: LeaseSeconds.default(DEFAULT_LEASE_SECONDS).describe(
    "How long the claim lasts without a heartbeat: 60 seconds to a day.",
  ),
});
export type ClaimArgs = z.infer<typeof ClaimArgsSchema>;

export const HeartbeatArgsSchema = z.object({
  by: By,
  job: JobId,
  claim: ClaimId,
  liveness: z.enum(["alive", "blocked"]).describe(
    "alive while the agent works; blocked when it waits on something only a person can answer.",
  ),
  detail: z.string().max(500).default("").describe(
    "What the agent is doing or waiting for, such as the question on its screen.",
  ).meta({ data: true }),
  leaseSeconds: unsetIfBlank(LeaseSeconds).describe(
    "A new lease length. Leave it out to keep the claim's.",
  ),
});
export type HeartbeatArgs = z.infer<typeof HeartbeatArgsSchema>;

export const CloseArgsSchema = z.object({
  by: By,
  job: JobId,
  claim: unsetIfBlank(ClaimId).describe(
    "The current claim. Needed for done and failed; the opener can cancel without one.",
  ),
  outcome: z.enum(["done", "failed", "cancelled"]),
  result: z.string().max(20_000).default("").describe(
    "What came of it, such as a build result's address or why it failed.",
  ).meta({ data: true }),
});
export type CloseArgs = z.infer<typeof CloseArgsSchema>;

export const ListArgsSchema = z.object({
  by: By,
  queue: unsetIfBlank(Name).describe("Only this queue. Leave it out for all."),
  state: z.enum(["active", "open", "claimed", "stale", "closed", "all"])
    .default("active").describe(
      "active is every job not closed. stale is a claim whose lease ran out.",
    ),
  max: z.coerce.number().int().min(1).max(500).default(100),
  full: z.preprocess(
    (v) => (v === "true" ? true : v === "false" || v === "" ? false : v),
    z.boolean().default(false),
  ).describe(
    "Include each job's body, named values and result. Off by default: list answers with a summary of each job.",
  ),
});
export type ListArgs = z.infer<typeof ListArgsSchema>;

const ClaimSchema = z.object({
  id: z.string(),
  by: z.string(),
  worker: z.string(),
  /** The claimer's claimKey; null for one without, or saved by 2026.12.23.1. */
  key: z.string().nullable().default(null),
  claimedAt: z.string(),
  leaseSeconds: z.number().int(),
  leaseExpiresAt: z.string(),
  lastSeenAt: z.string(),
  liveness: z.enum(["unknown", "alive", "blocked"]),
  detail: z.string(),
});

export const JobSchema = z.object({
  format: z.literal(JOB_FORMAT),
  id: z.string(),
  queue: z.string(),
  key: z.string().nullable(),
  title: z.string(),
  body: z.string(),
  meta: z.record(z.string(), z.string()),
  openedBy: z.string(),
  openedAt: z.string(),
  state: z.enum(["open", "claimed", "closed"]),
  claim: ClaimSchema.nullable(),
  attempts: z.number().int(),
  closedAt: z.string().nullable(),
  closedBy: z.string().nullable(),
  outcome: z.enum(["done", "failed", "cancelled"]).nullable(),
  result: z.string().nullable(),
  updatedAt: z.string(),
  /** Counts every save, so a reader keeps the newest copy of a job. */
  rev: z.number().int(),
});
export type Job = z.infer<typeof JobSchema>;

/** A job as list and the other answers show it: with its state right now. */
export const ItemSchema = JobSchema.extend({
  status: z.enum(["open", "claimed", "stale", "closed"]),
});
export type Item = z.infer<typeof ItemSchema>;

/** A job as list shows it by default: without its body, named values or result. */
export const SummarySchema = ItemSchema.omit({
  body: true,
  meta: true,
  result: true,
});
export type Summary = z.infer<typeof SummarySchema>;

export const ResultSchema = z.object({
  format: z.literal(RESULT_FORMAT),
  method: z.enum(["open", "claim", "heartbeat", "close", "list"]),
  by: z.string(),
  at: z.string(),
  items: z.array(z.union([ItemSchema, SummarySchema])),
  text: z.string(),
});
export type Result = z.infer<typeof ResultSchema>;

/** What a method decided: the jobs to save and its answer. */
export interface Outcome {
  changed: Job[];
  items: Array<Item | Summary>;
  text: string;
}

/** The job's state at `now`: a claim whose lease has run out is stale. */
export function statusAt(job: Job, now: Date): Item["status"] {
  if (job.state !== "claimed") return job.state;
  return Date.parse(job.claim!.leaseExpiresAt) <= now.getTime()
    ? "stale"
    : "claimed";
}

const item = (job: Job, now: Date): Item => ({
  ...job,
  status: statusAt(job, now),
});

const plus = (now: Date, seconds: number) =>
  new Date(now.getTime() + seconds * 1000).toISOString();

const saved = (job: Job, now: Date): Job => ({
  ...job,
  updatedAt: now.toISOString(),
  rev: job.rev + 1,
});

function find(jobs: Job[], id: string): Job {
  const job = jobs.find((j) => j.id === id);
  if (!job) throw new Error(`There is no job ${id}.`);
  return job;
}

/** Refuses anyone but the current claim's holder, and says why. */
function checkClaim(job: Job, claim: string | undefined, by: string) {
  if (job.state === "closed") {
    throw new Error(
      `Job ${job.id} is already closed as ${job.outcome} by ${job.closedBy}.`,
    );
  }
  if (job.state !== "claimed" || !job.claim) {
    throw new Error(`Job ${job.id} isn't claimed.`);
  }
  if (
    claim?.toLowerCase() !== job.claim.id.toLowerCase() || by !== job.claim.by
  ) {
    throw new Error(
      `Job ${job.id} is held by another claim, ${job.claim.by}'s since ${job.claim.claimedAt}. Stop work on it.`,
    );
  }
}

export function open(
  jobs: Job[],
  a: OpenArgs,
  now: Date,
  newId: () => string,
): Outcome {
  if (a.key !== undefined) {
    const same = jobs.find((j) =>
      j.queue === a.queue && j.key === a.key && j.openedBy === a.by &&
      j.state !== "closed"
    );
    if (same) {
      return {
        changed: [],
        items: [item(same, now)],
        text: `Already open in ${a.queue}: "${same.title}" (job ${same.id}).`,
      };
    }
  }
  const job: Job = {
    format: JOB_FORMAT,
    id: newId(),
    queue: a.queue,
    key: a.key ?? null,
    title: a.title,
    body: a.body,
    meta: a.meta,
    openedBy: a.by,
    openedAt: now.toISOString(),
    state: "open",
    claim: null,
    attempts: 0,
    closedAt: null,
    closedBy: null,
    outcome: null,
    result: null,
    updatedAt: now.toISOString(),
    rev: 1,
  };
  return {
    changed: [job],
    items: [item(job, now)],
    text: `Opened in ${a.queue}: "${job.title}" (job ${job.id}).`,
  };
}

export function claim(
  jobs: Job[],
  a: ClaimArgs,
  now: Date,
  newId: () => string,
): Outcome {
  if (a.claimKey !== undefined) {
    const held = jobs.find((j) =>
      j.queue === a.queue && statusAt(j, now) === "claimed" &&
      j.claim!.by === a.by && j.claim!.key === a.claimKey
    );
    if (held) {
      return {
        changed: [],
        items: [item(held, now)],
        text: `Already claimed "${held.title}" (job ${held.id}) until ${
          held.claim!.leaseExpiresAt
        }; claim ${held.claim!.id}.`,
      };
    }
  }
  const free = (j: Job) =>
    j.queue === a.queue &&
    (j.state === "open" || statusAt(j, now) === "stale");
  let job: Job | undefined;
  if (a.job !== undefined) {
    job = find(jobs, a.job);
    if (job.queue !== a.queue) {
      throw new Error(`Job ${job.id} is in ${job.queue}, not ${a.queue}.`);
    }
    if (!free(job)) {
      throw new Error(
        job.state === "closed"
          ? `Job ${job.id} is already closed as ${job.outcome}.`
          : `Job ${job.id} is held by ${job.claim!.by} until ${
            job.claim!.leaseExpiresAt
          }.`,
      );
    }
  } else {
    job = jobs.filter(free).sort((x, y) =>
      x.openedAt.localeCompare(y.openedAt)
    )[0];
    if (!job) {
      return {
        changed: [],
        items: [],
        text: `Nothing to claim in ${a.queue}.`,
      };
    }
  }
  const taken = job.claim;
  const next = saved({
    ...job,
    state: "claimed",
    attempts: job.attempts + 1,
    claim: {
      id: newId(),
      by: a.by,
      worker: a.worker,
      key: a.claimKey ?? null,
      claimedAt: now.toISOString(),
      leaseSeconds: a.leaseSeconds,
      leaseExpiresAt: plus(now, a.leaseSeconds),
      lastSeenAt: now.toISOString(),
      liveness: "unknown",
      detail: "",
    },
  }, now);
  const from = taken
    ? ` It was ${taken.by}'s, whose lease ran out at ${taken.leaseExpiresAt}.`
    : "";
  return {
    changed: [next],
    items: [item(next, now)],
    text: `Claimed "${next.title}" (job ${next.id}) until ${
      next.claim!.leaseExpiresAt
    }; claim ${next.claim!.id}.${from}`,
  };
}

export function heartbeat(jobs: Job[], a: HeartbeatArgs, now: Date): Outcome {
  const job = find(jobs, a.job);
  checkClaim(job, a.claim, a.by);
  const lease = a.leaseSeconds ?? job.claim!.leaseSeconds;
  const next = saved({
    ...job,
    claim: {
      ...job.claim!,
      leaseSeconds: lease,
      leaseExpiresAt: plus(now, lease),
      lastSeenAt: now.toISOString(),
      liveness: a.liveness,
      detail: a.detail,
    },
  }, now);
  const why = a.detail ? `: ${a.detail}` : "";
  return {
    changed: [next],
    items: [item(next, now)],
    text: `Job ${next.id} is ${a.liveness}${why}. Held until ${
      next.claim!.leaseExpiresAt
    }.`,
  };
}

export function close(jobs: Job[], a: CloseArgs, now: Date): Outcome {
  const job = find(jobs, a.job);
  const opener = a.outcome === "cancelled" && a.by === job.openedBy &&
    job.state !== "closed";
  if (!opener) {
    if (a.claim === undefined && job.state !== "closed") {
      throw new Error(
        a.outcome === "cancelled"
          ? `Only ${job.openedBy}, who opened job ${job.id}, or its holder can cancel it.`
          : `Pass the claim id to close job ${job.id} as ${a.outcome}.`,
      );
    }
    checkClaim(job, a.claim, a.by);
  }
  const next = saved({
    ...job,
    state: "closed",
    closedAt: now.toISOString(),
    closedBy: a.by,
    outcome: a.outcome,
    result: a.result,
  }, now);
  return {
    changed: [next],
    items: [item(next, now)],
    text: `Closed "${next.title}" (job ${next.id}) as ${a.outcome}.`,
  };
}

export function list(jobs: Job[], a: ListArgs, now: Date): Outcome {
  const wanted = (s: Item["status"]) =>
    a.state === "all" || s === a.state ||
    (a.state === "active" && s !== "closed");
  const found = jobs.map((j) => item(j, now))
    .filter((j) =>
      (a.queue === undefined || j.queue === a.queue) && wanted(j.status)
    )
    .sort((x, y) => x.openedAt.localeCompare(y.openedAt));
  const items = found.slice(0, a.max).map((j) => {
    if (a.full) return j;
    const { body: _b, meta: _m, result: _r, ...summary } = j;
    return summary;
  });
  const where = a.queue ?? "every queue";
  const more = found.length > items.length
    ? ` (${found.length - items.length} more left out; raise max)`
    : "";
  return {
    changed: [],
    items,
    text: `${found.length} ${a.state} job${
      found.length === 1 ? "" : "s"
    } in ${where}${more}.`,
  };
}

/** The part of swamp's method context the queue uses. */
export interface QueueContext {
  definition: { name: string };
  readModelData(
    modelName: string,
    specName?: string,
  ): Promise<{ attributes?: unknown; content?: unknown }[]>;
  writeResource(
    specName: string,
    name: string,
    data: Record<string, unknown>,
  ): Promise<{ name: string }>;
}

/** Every job, newest copy of each, however this swamp hands records over. */
export async function readJobs(context: QueueContext): Promise<Job[]> {
  const newest = new Map<string, Job>();
  for (
    const record of await context.readModelData(
      context.definition.name,
      JOB_SPEC,
    )
  ) {
    let value = record.attributes ?? record.content;
    if (typeof value === "string") {
      try {
        value = JSON.parse(value);
      } catch {
        continue;
      }
    }
    const parsed = JobSchema.safeParse(value);
    if (!parsed.success) {
      // A saved job this version can't read would otherwise vanish: claim
      // would skip it and open would make a second one. Stop instead.
      const format = (value as { format?: unknown } | null)?.format;
      if (format === JOB_FORMAT) {
        throw new Error(
          `A saved job can't be read: ${z.prettifyError(parsed.error)}`,
        );
      }
      continue;
    }
    const job = parsed.data;
    const seen = newest.get(job.id);
    if (!seen || job.rev > seen.rev) newest.set(job.id, job);
  }
  return [...newest.values()];
}

type Method = Result["method"];

/** Runs one queue step against the behavior's own data and saves what changed. */
export async function runStep(
  context: QueueContext,
  method: Method,
  by: string,
  step: (jobs: Job[], now: Date) => Outcome,
  now = new Date(),
): Promise<{ dataHandles: { name: string }[] }> {
  const outcome = step(await readJobs(context), now);
  const handles = [];
  for (const job of outcome.changed) {
    handles.push(await context.writeResource(JOB_SPEC, `job-${job.id}`, job));
  }
  const result: Result = {
    format: RESULT_FORMAT,
    method,
    by,
    at: now.toISOString(),
    items: outcome.items,
    text: outcome.text,
  };
  handles.push(
    await context.writeResource("result", `result-${method}`, result),
  );
  return { dataHandles: handles };
}

const newId = () => crypto.randomUUID();

/** The `@puddleworks/agent-exchange/queue` model. */
export const model = {
  type: "@puddleworks/agent-exchange/queue",
  version: "2026.12.24.2",
  globalArguments: z.object({}),
  upgrades: [
    {
      toVersion: "2026.12.23.1",
      description:
        "The first version of the queue. There is nothing to migrate.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.2",
      description:
        "claim takes an optional claimKey and list answers with summaries unless full is set. Saved jobs read as before; the queue has no settings to change.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
  ],
  resources: {
    job: {
      description:
        "One job, saved again at each step: its queue, title, body, named values, who opened it, its claim with the lease and the last liveness report, and how it closed.",
      schema: JobSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    result: {
      description:
        "A method's answer: the jobs it touched or listed, each with its state now (open, claimed, stale or closed), and a line of text.",
      schema: ResultSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
  },
  methods: {
    open: {
      description:
        "Add a job to a queue. With a key that matches a job not yet closed in that queue, return that job instead.",
      arguments: OpenArgsSchema,
      execute: (a: OpenArgs, c: QueueContext) =>
        runStep(c, "open", a.by, (jobs, now) => open(jobs, a, now, newId)),
    },
    claim: {
      description:
        "Claim the oldest free job in a queue, or a named one, with a lease. A job whose lease ran out is free again. Hands back the claim id. With a claimKey this login already holds a live claim under, returns that job instead.",
      arguments: ClaimArgsSchema,
      execute: (a: ClaimArgs, c: QueueContext) =>
        runStep(c, "claim", a.by, (jobs, now) => claim(jobs, a, now, newId)),
    },
    heartbeat: {
      description:
        "Renew a claim's lease and record whether its agent is alive or blocked, and why. Refused once the job has another claim.",
      arguments: HeartbeatArgsSchema,
      execute: (a: HeartbeatArgs, c: QueueContext) =>
        runStep(c, "heartbeat", a.by, (jobs, now) => heartbeat(jobs, a, now)),
    },
    close: {
      description:
        "Close a job as done or failed with its result; only the current claim can. The opener can also close it as cancelled.",
      arguments: CloseArgsSchema,
      execute: (a: CloseArgs, c: QueueContext) =>
        runStep(c, "close", a.by, (jobs, now) => close(jobs, a, now)),
    },
    list: {
      description:
        "List jobs, oldest first, with each one's state now: open, claimed, stale (lease ran out) or closed. Each is a summary, without body, named values or result, unless full is set.",
      arguments: ListArgsSchema,
      execute: (a: ListArgs, c: QueueContext) =>
        runStep(c, "list", a.by, (jobs, now) => list(jobs, a, now)),
    },
  },
};
