/**
 * Tests for the work queue, @puddleworks/agent-exchange/queue.
 *
 * Run with: make test
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertThrows,
} from "jsr:@std/assert@1.0.19";
import { parse } from "jsr:@std/yaml@1";
import {
  claim,
  ClaimArgsSchema,
  close,
  CloseArgsSchema,
  heartbeat,
  HeartbeatArgsSchema,
  type Job,
  list,
  ListArgsSchema,
  model,
  open,
  OpenArgsSchema,
  readJobs,
  runStep,
  statusAt,
} from "./queue.ts";

const T0 = new Date("2026-12-23T10:00:00.000Z");
const at = (seconds: number) => new Date(T0.getTime() + seconds * 1000);

/** Ids in the order they're handed out, so tests can name them. */
function ids() {
  let n = 0;
  return () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
}

/** Applies each change to the stored jobs, as saving them would. */
function store(jobs: Job[], changed: Job[]): Job[] {
  const next = new Map(jobs.map((j) => [j.id, j]));
  for (const j of changed) next.set(j.id, j);
  return [...next.values()];
}

function opened(
  queue: string,
  title: string,
  when: Date,
  newId: () => string,
  jobs: Job[] = [],
) {
  const o = open(
    jobs,
    OpenArgsSchema.parse({ by: "user:capture", queue, title }),
    when,
    newId,
  );
  return store(jobs, o.changed);
}

Deno.test("claim takes the oldest free job in its own queue, skipping live claims", () => {
  const newId = ids();
  let jobs = opened("factory", "second", at(5), newId);
  jobs = opened("factory", "first", at(1), newId, jobs);
  jobs = opened("review", "other queue", at(0), newId, jobs);

  const a = claim(
    jobs,
    ClaimArgsSchema.parse({ by: "user:mac-desk", queue: "factory" }),
    at(10),
    newId,
  );
  assertEquals(a.items[0].title, "first");
  jobs = store(jobs, a.changed);

  const b = claim(
    jobs,
    ClaimArgsSchema.parse({ by: "user:amp", queue: "factory" }),
    at(11),
    newId,
  );
  assertEquals(b.items[0].title, "second");
  jobs = store(jobs, b.changed);

  const c = claim(
    jobs,
    ClaimArgsSchema.parse({ by: "user:amp", queue: "factory" }),
    at(12),
    newId,
  );
  assertEquals(c.items, []);
  assertEquals(c.text, "Nothing to claim in factory.");
});

Deno.test("a lease is stale from the instant it runs out, not a moment before", () => {
  const newId = ids();
  let jobs = opened("factory", "build", T0, newId);
  const c = claim(
    jobs,
    ClaimArgsSchema.parse({
      by: "user:mac-desk",
      queue: "factory",
      leaseSeconds: 60,
    }),
    T0,
    newId,
  );
  jobs = store(jobs, c.changed);
  assertEquals(statusAt(jobs[0], new Date(at(60).getTime() - 1)), "claimed");
  assertEquals(statusAt(jobs[0], at(60)), "stale");
  assertThrows(
    () =>
      claim(
        jobs,
        ClaimArgsSchema.parse({
          by: "user:amp",
          queue: "factory",
          job: jobs[0].id,
        }),
        at(59),
        newId,
      ),
    Error,
    "is held by user:mac-desk until 2026-12-23T10:01:00.000Z",
  );
});

Deno.test("after a lease runs out and another claims the job, the old holder is refused", () => {
  const newId = ids();
  let jobs = opened("factory", "build", T0, newId);
  const first = claim(
    jobs,
    ClaimArgsSchema.parse({
      by: "user:mac-desk",
      queue: "factory",
      leaseSeconds: 60,
    }),
    T0,
    newId,
  );
  jobs = store(jobs, first.changed);
  const oldClaim = jobs[0].claim!.id;

  const second = claim(
    jobs,
    ClaimArgsSchema.parse({
      by: "user:amp",
      queue: "factory",
      worker: "T-123",
    }),
    at(61),
    newId,
  );
  jobs = store(jobs, second.changed);
  assertEquals(jobs[0].attempts, 2);
  assert(jobs[0].claim!.id !== oldClaim);
  assert(second.text.includes("It was user:mac-desk's"));

  const job = jobs[0].id;
  assertThrows(
    () =>
      heartbeat(
        jobs,
        HeartbeatArgsSchema.parse({
          by: "user:mac-desk",
          job,
          claim: oldClaim,
          liveness: "alive",
        }),
        at(62),
      ),
    Error,
    "held by another claim, user:amp's",
  );
  assertThrows(
    () =>
      close(
        jobs,
        CloseArgsSchema.parse({
          by: "user:mac-desk",
          job,
          claim: oldClaim,
          outcome: "done",
        }),
        at(62),
      ),
    Error,
    "held by another claim",
  );
});

Deno.test("a heartbeat on a lapsed lease nobody took renews it, keeping the claim's lease length", () => {
  const newId = ids();
  let jobs = opened("factory", "build", T0, newId);
  jobs = store(
    jobs,
    claim(
      jobs,
      ClaimArgsSchema.parse({
        by: "user:mac-desk",
        queue: "factory",
        leaseSeconds: 120,
      }),
      T0,
      newId,
    ).changed,
  );
  const { id: job, claim: c } = { id: jobs[0].id, claim: jobs[0].claim!.id };

  const h = heartbeat(
    jobs,
    HeartbeatArgsSchema.parse({
      by: "user:mac-desk",
      job,
      claim: c,
      liveness: "blocked",
      detail: "Waiting at the folder-trust prompt",
      leaseSeconds: "",
    }),
    at(300),
  );
  const saved = h.changed[0];
  assertEquals(saved.claim!.leaseExpiresAt, at(420).toISOString());
  assertEquals(saved.claim!.liveness, "blocked");
  assertEquals(saved.claim!.detail, "Waiting at the folder-trust prompt");
  assertEquals(h.items[0].status, "claimed");
  assertEquals(saved.rev, jobs[0].rev + 1);
});

Deno.test("a claim id is refused from a different login", () => {
  const newId = ids();
  let jobs = opened("factory", "build", T0, newId);
  jobs = store(
    jobs,
    claim(
      jobs,
      ClaimArgsSchema.parse({ by: "user:mac-desk", queue: "factory" }),
      T0,
      newId,
    ).changed,
  );
  assertThrows(
    () =>
      heartbeat(
        jobs,
        HeartbeatArgsSchema.parse({
          by: "user:amp",
          job: jobs[0].id,
          claim: jobs[0].claim!.id,
          liveness: "alive",
        }),
        at(1),
      ),
    Error,
    "held by another claim",
  );
});

Deno.test("opening with a key returns the job until it closes, and only in its own queue", () => {
  const newId = ids();
  const args = {
    by: "user:capture",
    queue: "factory",
    title: "Build #12",
    key: "mac-desk/request-12-v2",
  };
  let jobs: Job[] = [];
  const a = open(jobs, OpenArgsSchema.parse(args), T0, newId);
  jobs = store(jobs, a.changed);
  const again = open(jobs, OpenArgsSchema.parse(args), at(1), newId);
  assertEquals(again.changed, []);
  assertEquals(again.items[0].id, a.items[0].id);

  const elsewhere = open(
    jobs,
    OpenArgsSchema.parse({ ...args, queue: "review" }),
    at(2),
    newId,
  );
  assertEquals(elsewhere.changed.length, 1);

  jobs = store(
    jobs,
    close(
      jobs,
      CloseArgsSchema.parse({
        by: "user:capture",
        job: a.items[0].id,
        outcome: "cancelled",
      }),
      at(3),
    ).changed,
  );
  const reopened = open(jobs, OpenArgsSchema.parse(args), at(4), newId);
  assertEquals(reopened.changed.length, 1);
  assert(reopened.items[0].id !== a.items[0].id);
});

Deno.test("only the holder closes as done; the opener can cancel without a claim; a closed job stays closed", () => {
  const newId = ids();
  let jobs = opened("factory", "build", T0, newId);
  jobs = store(
    jobs,
    claim(
      jobs,
      ClaimArgsSchema.parse({ by: "user:mac-desk", queue: "factory" }),
      T0,
      newId,
    ).changed,
  );
  const job = jobs[0].id;

  assertThrows(
    () =>
      close(
        jobs,
        CloseArgsSchema.parse({ by: "user:mac-desk", job, outcome: "done" }),
        at(1),
      ),
    Error,
    "Pass the claim id",
  );
  assertThrows(
    () =>
      close(
        jobs,
        CloseArgsSchema.parse({ by: "user:amp", job, outcome: "cancelled" }),
        at(1),
      ),
    Error,
    "Only user:capture, who opened job",
  );
  const cancelled = close(
    jobs,
    CloseArgsSchema.parse({
      by: "user:capture",
      job,
      outcome: "cancelled",
      result: "withdrawn",
      claim: "",
    }),
    at(2),
  );
  jobs = store(jobs, cancelled.changed);
  assertEquals(jobs[0].outcome, "cancelled");
  assertEquals(jobs[0].closedBy, "user:capture");

  assertThrows(
    () =>
      close(
        jobs,
        CloseArgsSchema.parse({
          by: "user:capture",
          job,
          outcome: "cancelled",
        }),
        at(3),
      ),
    Error,
    "already closed as cancelled",
  );
  assertThrows(
    () =>
      heartbeat(
        jobs,
        HeartbeatArgsSchema.parse({
          by: "user:mac-desk",
          job,
          claim: jobs[0].claim!.id,
          liveness: "alive",
        }),
        at(3),
      ),
    Error,
    "already closed",
  );
});

Deno.test("list shows each job's state now and filters by state and queue", () => {
  const newId = ids();
  let jobs = opened("factory", "a", at(0), newId);
  jobs = opened("factory", "b", at(1), newId, jobs);
  jobs = opened("factory", "c", at(2), newId, jobs);
  jobs = opened("review", "d", at(3), newId, jobs);
  const [a, b, c] = jobs.filter((j) => j.queue === "factory").sort((x, y) =>
    x.openedAt.localeCompare(y.openedAt)
  );
  jobs = store(
    jobs,
    claim(
      jobs,
      ClaimArgsSchema.parse({
        by: "user:x",
        queue: "factory",
        job: a.id,
        leaseSeconds: 60,
      }),
      at(10),
      newId,
    ).changed,
  );
  jobs = store(
    jobs,
    claim(
      jobs,
      ClaimArgsSchema.parse({
        by: "user:y",
        queue: "factory",
        job: b.id,
        leaseSeconds: 600,
      }),
      at(10),
      newId,
    ).changed,
  );
  jobs = store(
    jobs,
    close(
      jobs,
      CloseArgsSchema.parse({
        by: "user:capture",
        job: c.id,
        outcome: "cancelled",
      }),
      at(11),
    ).changed,
  );

  const now = at(100);
  const show = (args: Record<string, unknown>) =>
    list(jobs, ListArgsSchema.parse({ by: "user:z", ...args }), now).items.map((
      i,
    ) => `${i.title}:${i.status}`);
  assertEquals(show({ queue: "factory" }), ["a:stale", "b:claimed"]);
  assertEquals(show({ queue: "factory", state: "stale" }), ["a:stale"]);
  assertEquals(show({ state: "closed" }), ["c:closed"]);
  assertEquals(show({ state: "all", queue: "" }), [
    "a:stale",
    "b:claimed",
    "c:closed",
    "d:open",
  ]);
  const capped = list(
    jobs,
    ListArgsSchema.parse({ by: "user:z", state: "all", max: 3 }),
    now,
  );
  assertEquals(capped.items.length, 3);
  assertEquals(
    capped.text,
    "4 all jobs in every queue (1 more left out; raise max).",
  );
});

Deno.test("a step reads the newest copy of each job and saves only what changed", async () => {
  const newId = ids();
  const jobs = opened("factory", "build", T0, newId);
  const older = { ...jobs[0], title: "old copy", rev: 0 };
  const writes: [string, string, Record<string, unknown>][] = [];
  const context = {
    definition: { name: "agent-exchange-queue" },
    readModelData: (name: string, spec?: string) => {
      assertEquals([name, spec], ["agent-exchange-queue", "job"]);
      // One copy as a JSON string, as some swamp versions hand it over.
      return Promise.resolve([
        { attributes: older },
        { content: JSON.stringify(jobs[0]) },
        { attributes: { not: "a job" } },
      ]);
    },
    writeResource: (
      spec: string,
      name: string,
      data: Record<string, unknown>,
    ) => {
      writes.push([spec, name, data]);
      return Promise.resolve({ name });
    },
  };
  assertEquals((await readJobs(context)).map((j) => j.title), ["build"]);

  const out = await runStep(
    context,
    "claim",
    "user:amp",
    (js, now) =>
      claim(
        js,
        ClaimArgsSchema.parse({ by: "user:amp", queue: "factory" }),
        now,
        newId,
      ),
    at(5),
  );
  assertEquals(writes.map(([spec, name]) => `${spec}/${name}`), [
    `job/job-${jobs[0].id}`,
    "result/result-claim",
  ]);
  assertEquals(out.dataHandles.length, 2);
  assertEquals(
    (writes[1][2] as { items: { status: string }[] }).items[0].status,
    "claimed",
  );

  writes.length = 0;
  await runStep(
    context,
    "list",
    "user:amp",
    (js, now) => list(js, ListArgsSchema.parse({ by: "user:amp" }), now),
    at(6),
  );
  assertEquals(writes.map(([spec]) => spec), ["result"]);
});

Deno.test("each queue workflow runs its method as the run's login, with inputs the method takes", async () => {
  const dir = new URL("../../workflows/", import.meta.url);
  const methods = model.methods as Record<
    string,
    { arguments: { shape: Record<string, unknown> } }
  >;
  const seen: string[] = [];
  for await (const entry of Deno.readDir(dir)) {
    if (!entry.name.startsWith("workflow-queue-")) continue;
    const wf = parse(await Deno.readTextFile(new URL(entry.name, dir))) as {
      name: string;
      inputs: { properties: Record<string, unknown> };
      jobs: {
        steps: {
          task: {
            modelIdOrName: string;
            methodName: string;
            inputs: Record<string, string>;
          };
        }[];
      }[];
    };
    const task = wf.jobs[0].steps[0].task;
    seen.push(task.methodName);
    assertEquals(
      wf.name,
      `@puddleworks/agent-exchange-queue-${task.methodName}`,
    );
    assertEquals(task.modelIdOrName, "agent-exchange-queue");
    assertEquals(
      task.inputs.by,
      "${{ run.initiatedBy }}",
      `${entry.name} must pass the login as by`,
    );
    assert(
      !("by" in wf.inputs.properties),
      `${entry.name} must not take by as an input`,
    );
    assertEquals(
      Object.keys(task.inputs).sort(),
      Object.keys(methods[task.methodName].arguments.shape).sort(),
      `${entry.name} passes exactly the method's arguments`,
    );
  }
  assertEquals(seen.sort(), Object.keys(model.methods).sort());
});

Deno.test("a key only finds the same opener's job", () => {
  const newId = ids();
  const args = {
    queue: "factory",
    title: "Build #12",
    key: "mac-desk/request-12-v2",
  };
  let jobs = store(
    [],
    open([], OpenArgsSchema.parse({ ...args, by: "user:other" }), T0, newId)
      .changed,
  );
  const mine = open(
    jobs,
    OpenArgsSchema.parse({ ...args, by: "user:capture" }),
    at(1),
    newId,
  );
  assertEquals(mine.changed.length, 1);
  assertEquals(mine.items[0].openedBy, "user:capture");
  jobs = store(jobs, mine.changed);
  assertEquals(
    open(
      jobs,
      OpenArgsSchema.parse({ ...args, by: "user:capture" }),
      at(2),
      newId,
    ).items[0].id,
    mine.items[0].id,
  );
});

Deno.test("the opener can only cancel, and closed or other-queue jobs can't be claimed", () => {
  const newId = ids();
  let jobs = opened("factory", "build", T0, newId);
  jobs = opened("review", "other", T0, newId, jobs);
  const [build, other] = jobs;
  assertThrows(
    () =>
      close(
        jobs,
        CloseArgsSchema.parse({
          by: "user:capture",
          job: build.id,
          outcome: "done",
        }),
        at(1),
      ),
    Error,
    "Pass the claim id",
  );
  assertThrows(
    () =>
      claim(
        jobs,
        ClaimArgsSchema.parse({
          by: "user:amp",
          queue: "factory",
          job: other.id,
        }),
        at(1),
        newId,
      ),
    Error,
    "is in review, not factory",
  );
  jobs = store(
    jobs,
    close(
      jobs,
      CloseArgsSchema.parse({
        by: "user:capture",
        job: build.id,
        outcome: "cancelled",
      }),
      at(2),
    ).changed,
  );
  assertThrows(
    () =>
      claim(
        jobs,
        ClaimArgsSchema.parse({
          by: "user:amp",
          queue: "factory",
          job: build.id,
        }),
        at(3),
        newId,
      ),
    Error,
    "already closed as cancelled",
  );
  assertEquals(
    claim(
      jobs,
      ClaimArgsSchema.parse({ by: "user:amp", queue: "factory" }),
      at(3),
      newId,
    ).items,
    [],
  );
});

Deno.test("the heartbeat workflow's default lease of 0 keeps the claim's lease", () => {
  const newId = ids();
  let jobs = opened("factory", "build", T0, newId);
  jobs = store(
    jobs,
    claim(
      jobs,
      ClaimArgsSchema.parse({
        by: "user:mac-desk",
        queue: "factory",
        leaseSeconds: 600,
      }),
      T0,
      newId,
    ).changed,
  );
  const h = heartbeat(
    jobs,
    HeartbeatArgsSchema.parse({
      by: "user:mac-desk",
      job: jobs[0].id,
      claim: jobs[0].claim!.id,
      liveness: "alive",
      leaseSeconds: 0,
    }),
    at(10),
  );
  assertEquals(h.changed[0].claim!.leaseExpiresAt, at(610).toISOString());
});

Deno.test("a saved job this version can't read stops the step instead of vanishing", async () => {
  const context = {
    definition: { name: "agent-exchange-queue" },
    readModelData: () =>
      Promise.resolve([{
        attributes: {
          format: "puddleworks.dev/agent-exchange-job/v1",
          id: "x",
        },
      }]),
    writeResource: () => Promise.reject(new Error("nothing should be written")),
  };
  await assertRejects(
    () => readJobs(context),
    Error,
    "A saved job can't be read",
  );
});

Deno.test("named values take the keys the docs give, such as specHash, but not spaces", () => {
  const base = { by: "user:capture", queue: "factory", title: "Build #12" };
  const ok = OpenArgsSchema.parse({
    ...base,
    meta: { request: "12", specHash: "8bcb2d14" },
  });
  assertEquals(ok.meta.specHash, "8bcb2d14");
  assertEquals(
    OpenArgsSchema.safeParse({ ...base, meta: { "spec hash": "x" } }).success,
    false,
  );
});

/** One claim as `by`, optionally with a claim key. */
function claimed(
  jobs: Job[],
  by: string,
  when: Date,
  newId: () => string,
  claimKey?: string,
) {
  return claim(
    jobs,
    ClaimArgsSchema.parse({ by, queue: "factory", claimKey: claimKey ?? "" }),
    when,
    newId,
  );
}

Deno.test("#24: a retried claim with the same claimKey returns the job it holds, not a second one", () => {
  const newId = ids();
  let jobs = opened("factory", "a", at(0), newId);
  jobs = opened("factory", "b", at(1), newId, jobs);
  const first = claimed(jobs, "user:amp", at(10), newId, "thread-1");
  jobs = store(jobs, first.changed);
  const again = claimed(jobs, "user:amp", at(20), newId, "thread-1");
  assertEquals(again.changed, []);
  assertEquals(again.items[0].id, first.items[0].id);
  assertEquals(again.items[0].claim!.id, first.items[0].claim!.id);
  assert(again.text.startsWith("Already claimed"), again.text);
  // Another key, or the same key from another login, is another claim.
  const other = claimed(jobs, "user:amp", at(20), newId, "thread-2");
  assertEquals(other.items[0].title, "b");
  const login = claimed(jobs, "user:mac", at(20), newId, "thread-1");
  assertEquals(login.items[0].title, "b");
  // Without a key, a retry claims a second job, as before.
  const bare = claimed(jobs, "user:amp", at(20), newId);
  assertEquals(bare.items[0].title, "b");
});

Deno.test("#24: a claimKey whose claim has lapsed claims afresh", () => {
  const newId = ids();
  let jobs = opened("factory", "a", at(0), newId);
  const first = claimed(jobs, "user:amp", at(10), newId, "k");
  jobs = store(jobs, first.changed);
  const later = claimed(jobs, "user:amp", at(10 + 901), newId, "k");
  assertEquals(later.changed.length, 1);
  assert(later.items[0].claim!.id !== first.items[0].claim!.id);
});

Deno.test("#24: list answers with summaries unless full is set", () => {
  const newId = ids();
  let jobs = store(
    [],
    open(
      [],
      OpenArgsSchema.parse({
        by: "user:capture",
        queue: "factory",
        title: "a",
        body: "a long brief",
        meta: { request: "r1" },
      }),
      at(0),
      newId,
    ).changed,
  );
  jobs = store(jobs, claimed(jobs, "user:amp", at(5), newId, "k").changed);
  const short = list(jobs, ListArgsSchema.parse({ by: "user:x" }), at(10));
  const s = short.items[0] as Record<string, unknown>;
  assertEquals(["body", "meta", "result"].filter((k) => k in s), []);
  assertEquals(s.title, "a");
  assertEquals(s.status, "claimed");
  assertEquals((s.claim as { by: string }).by, "user:amp");
  const full = list(
    jobs,
    ListArgsSchema.parse({ by: "user:x", full: "true" }),
    at(10),
  );
  assertEquals((full.items[0] as { body: string }).body, "a long brief");
  assertEquals(
    ListArgsSchema.parse({ by: "user:x", full: "false" }).full,
    false,
  );
  assertEquals(short.text, full.text);
});

Deno.test("#24: a holder's own claim id in upper case is its own", () => {
  const newId = ids();
  let jobs = opened("factory", "a", at(0), newId);
  // A claim id with letters, so upper case differs from it.
  const hexId = () => "abcdef12-3456-4789-8abc-def123456789";
  jobs = store(jobs, claimed(jobs, "user:amp", at(1), hexId).changed);
  const h = heartbeat(
    jobs,
    HeartbeatArgsSchema.parse({
      by: "user:amp",
      job: jobs[0].id,
      claim: jobs[0].claim!.id.toUpperCase(),
      liveness: "alive",
    }),
    at(2),
  );
  assertEquals(h.changed.length, 1);
});

Deno.test('#24: a heartbeat lease of the string "0" keeps the claim\'s lease', () => {
  assertEquals(
    HeartbeatArgsSchema.parse({
      by: "user:amp",
      job: "00000000-0000-4000-8000-000000000001",
      claim: "00000000-0000-4000-8000-000000000002",
      liveness: "alive",
      leaseSeconds: "0",
    }).leaseSeconds,
    undefined,
  );
});

Deno.test("#24: a job saved by 2026.12.23.1, whose claim has no key, still reads", async () => {
  const newId = ids();
  let jobs = opened("factory", "a", at(0), newId);
  jobs = store(jobs, claimed(jobs, "user:amp", at(1), newId).changed);
  const old = structuredClone(jobs[0]) as Record<string, unknown>;
  delete (old.claim as Record<string, unknown>).key;
  const read = await readJobs({
    definition: { name: "agent-exchange-queue" },
    readModelData: () => Promise.resolve([{ attributes: old }]),
    writeResource: () => Promise.reject(new Error("nothing")),
  });
  assertEquals(read[0].claim!.key, null);
});

Deno.test("N3: one claimKey in two queues is two claims", () => {
  const newId = ids();
  let jobs = opened("factory", "a", at(0), newId);
  jobs = opened("review", "b", at(1), newId, jobs);
  jobs = store(jobs, claimed(jobs, "user:amp", at(10), newId, "k").changed);
  const other = claim(
    jobs,
    ClaimArgsSchema.parse({ by: "user:amp", queue: "review", claimKey: "k" }),
    at(20),
    newId,
  );
  assertEquals(other.changed.length, 1);
  assertEquals(other.items[0].title, "b");
  assertEquals(other.items[0].queue, "review");
});

Deno.test("AX716-F3, F4: every free text a job keeps as given is data: title, body, named values, worker, liveness detail and result", () => {
  for (
    const [name, field] of [
      ["open", "title"],
      ["open", "body"],
      ["open", "meta"],
      ["claim", "worker"],
      ["heartbeat", "detail"],
      ["close", "result"],
    ] as const
  ) {
    const shape = (model.methods[name].arguments as unknown as {
      shape: Record<
        string,
        { meta: () => Record<string, unknown> | undefined }
      >;
    }).shape;
    const meta = shape[field].meta();
    assertEquals(meta?.data, true, `${name}.${field}`);
    assert(String(meta?.description).length > 0, `${name}.${field}`);
  }
  // Names, ids and keys stay evaluated, so a definition can still fill them.
  for (
    const [name, field] of [
      ["open", "queue"],
      ["open", "key"],
      ["claim", "claimKey"],
    ] as const
  ) {
    const shape = (model.methods[name].arguments as unknown as {
      shape: Record<
        string,
        { meta: () => Record<string, unknown> | undefined }
      >;
    }).shape;
    assertEquals(shape[field].meta()?.data, undefined, `${name}.${field}`);
  }
});
