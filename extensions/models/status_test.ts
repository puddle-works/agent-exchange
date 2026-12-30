/**
 * Tests for `status` (request 2773c288, version 1, #960): one handoff's
 * stage and records, its notes, its lead's liveness, its out/ records with
 * their latest verdicts and the exchange's working tree, read from a temp
 * exchange repo with a fake hc, and the three recipes that answer it.
 *
 * Run with: make test
 *
 * @module
 */
import { assert, assertEquals, assertMatch } from "jsr:@std/assert@1.0.19";
import { parse } from "jsr:@std/yaml@1.3.0";
import {
  behaviour,
  type Deps,
  exchangeGit,
  type Exec,
  type GlobalArgs,
  HandoffStatusSchema,
  model,
  ResultSchema,
  status,
  StatusArgsSchema,
} from "./agent_exchange.ts";

const WHEN_EMPTY = "No handoff by that name or request number in the exchange.";
const IN = "workspaces/factory/in";
const OUT = "workspaces/factory/out/factory";
const handoffPath = (name: string, from = "capture") =>
  `${IN}/from-${from}/${name}`;

// ---------------------------------------------------------------- helpers

/** Plain git in `dir`, with no hooks from any config, at a fixed date. */
async function sh(
  dir: string,
  args: string[],
  when = "2026-12-29T15:40:00+00:00",
): Promise<string> {
  const out = await new Deno.Command("git", {
    args: ["-C", dir, "-c", "core.hooksPath=/dev/null", ...args],
    stdout: "piped",
    stderr: "piped",
    env: { GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when },
  }).output();
  if (out.code !== 0) {
    throw new Error(
      `git ${args.join(" ")}: ${new TextDecoder().decode(out.stderr)}`,
    );
  }
  return new TextDecoder().decode(out.stdout);
}

const exchanges: string[] = [];
globalThis.addEventListener("unload", () => {
  for (const dir of exchanges) {
    try {
      Deno.removeSync(dir, { recursive: true });
    } catch { /* already gone */ }
  }
});

/** A temp exchange with its own identity and one first commit. */
async function exchange(): Promise<string> {
  const dir = await Deno.makeTempDir({ prefix: "ax-status-" });
  exchanges.push(dir);
  await sh(dir, ["init", "-q", "-b", "main"]);
  await sh(dir, ["config", "user.name", "Test Desk"]);
  await sh(dir, ["config", "user.email", "desk@invalid"]);
  await sh(dir, ["config", "commit.gpgsign", "false"]);
  await Deno.writeTextFile(`${dir}/README.md`, "exchange\n");
  await sh(dir, ["add", "README.md"]);
  await sh(dir, ["commit", "-q", "-m", "start"], "2026-12-01T09:00:00+00:00");
  return dir;
}

/** Write a file (making its folders) without committing it. */
async function put(dir: string, rel: string, text: string): Promise<void> {
  await Deno.mkdir(`${dir}/${rel.split("/").slice(0, -1).join("/")}`, {
    recursive: true,
  });
  await Deno.writeTextFile(`${dir}/${rel}`, text);
}

/** Write and commit one file at `when`; returns the commit's short id. */
async function commitAt(
  dir: string,
  rel: string,
  text: string,
  when: string,
): Promise<string> {
  await put(dir, rel, text);
  await sh(dir, ["add", rel], when);
  await sh(dir, ["commit", "-q", "-m", `add ${rel}`], when);
  return (await sh(dir, ["rev-parse", "--short", "HEAD"])).trim();
}

const settings = (dir: string): GlobalArgs => ({
  exchangeDir: dir,
  captureRepoDir: "/desk",
  captureAs: "the-owner",
  sender: "capture",
  hcBin: "hc",
  agentTemplate: "claude-reviewer",
  agentCwd: "/work",
});

const never: Exec = (args) => {
  throw new Error(`unexpected command: ${args.join(" ")}`);
};

type Out = { code: number; stdout: string; stderr: string };
const ok = (body: unknown): Out => ({
  code: 0,
  stdout: JSON.stringify(body),
  stderr: "",
});
const NOT_FOUND: Out = {
  code: 3,
  stdout: "",
  stderr: JSON.stringify({
    error: { kind: "not_found", message: 'no terminal "t?"' },
  }),
};
/** What `hc get --json` gives for a terminal, as hc 0.x shows it. */
const terminal = (
  address: string,
  argv: string[] | null,
  state = "working",
  title = "",
): Out =>
  ok({
    address,
    state: "live",
    status: { app: "claude-code", state },
    title,
    foreground: argv ? { argv, cwd: "/builder", name: argv[0], pid: 1 } : null,
  });
const CLAUDE = ["claude"];

/** An hc whose `get` answers from `get`, recording every call. */
function fakeHc(get: Record<string, Out> = {}) {
  const calls: string[][] = [];
  const hc: Exec = (args) => {
    calls.push(args);
    if (args[0] === "get" && args[1] in get) {
      return Promise.resolve(get[args[1]]);
    }
    if (args[0] === "get") return Promise.resolve(NOT_FOUND);
    return Promise.resolve({ code: 1, stdout: "", stderr: "unexpected" });
  };
  return { hc, calls };
}

function deps(dir: string, hc: Exec = never): Deps {
  return {
    git: exchangeGit(dir),
    swamp: never,
    hc,
    herdrApp: never,
    now: () => new Date("2026-12-30T16:00:00.000Z"),
    suffix: () => "k3x9q2",
    limits: { waitSeconds: 1, totalMs: 2000 },
  };
}

const T1 = "2026-12-29T15:40:00+00:00";
const T2 = "2026-12-29T15:58:00+00:00";
const T3 = "2026-12-30T09:12:00+00:00";
const T4 = "2026-12-30T10:05:00+00:00";

/** A handoff in `stage`, each record committed at its own time. */
async function handoff(
  dir: string,
  name: string,
  stage: "open" | "claimed" | "closed" | "cancelled",
  from = "capture",
): Promise<Record<string, string>> {
  const base = handoffPath(name, from);
  const ids: Record<string, string> = {};
  ids["syn.md"] = await commitAt(dir, `${base}/syn.md`, "brief\n", T1);
  if (stage === "claimed" || stage === "closed" || stage === "cancelled") {
    ids["syn-ack.md"] = await commitAt(dir, `${base}/syn-ack.md`, "ok\n", T2);
  }
  if (stage === "closed") {
    ids["ack.md"] = await commitAt(dir, `${base}/ack.md`, "done\n", T3);
  }
  if (stage === "cancelled") {
    ids["cancel.md"] = await commitAt(dir, `${base}/cancel.md`, "no\n", T4);
  }
  return ids;
}

// ---------------------------------------------------------------- AC1

Deno.test("AC1: each stage is reported with each record's commit and date", async () => {
  const dir = await exchange();
  const ids = {
    open: await handoff(dir, "request-1-v1", "open"),
    claimed: await handoff(dir, "request-2-v1", "claimed"),
    closed: await handoff(dir, "request-3-v1", "closed"),
    cancelled: await handoff(dir, "request-4-v1", "cancelled"),
  };
  const { hc, calls } = fakeHc();
  const at = (stage: keyof typeof ids, file: string, when: string) =>
    `${file} ${when} (${ids[stage][file]})`;
  const cases: Array<[string, keyof typeof ids, string]> = [
    ["request-1-v1", "open", at("open", "syn.md", "2026-12-29 15:40")],
    [
      "request-2-v1",
      "claimed",
      [
        at("claimed", "syn.md", "2026-12-29 15:40"),
        at("claimed", "syn-ack.md", "2026-12-29 15:58"),
      ].join(", "),
    ],
    [
      "request-3-v1",
      "closed",
      [
        at("closed", "syn.md", "2026-12-29 15:40"),
        at("closed", "syn-ack.md", "2026-12-29 15:58"),
        at("closed", "ack.md", "2026-12-30 09:12"),
      ].join(", "),
    ],
    [
      "request-4-v1",
      "cancelled",
      [
        at("cancelled", "syn.md", "2026-12-29 15:40"),
        at("cancelled", "syn-ack.md", "2026-12-29 15:58"),
        at("cancelled", "cancel.md", "2026-12-30 10:05"),
      ].join(", "),
    ],
  ];
  for (const [name, stage, records] of cases) {
    const answer = await status(
      { handoff: name },
      settings(dir),
      deps(dir, hc),
    );
    assertEquals(answer.status?.length, 1, name);
    const s = answer.status![0];
    assertEquals(s.stage, stage, name);
    assertEquals(s.path, handoffPath(name), name);
    assertEquals(s.from, "capture", name);
    assertEquals(
      s.records.map((r) => [r.name, r.commit, r.uncommitted]),
      Object.entries(ids[stage]).map(([file, id]) => [file, id, false]),
      name,
    );
    assertEquals(
      s.text,
      [
        `factory/${name}: ${stage}`,
        `- ${records}`,
        "- questions 0, decisions 0, unanswered none",
        "- lead: no lead record",
        "- out/ records 0",
        "- exchange: clean",
      ].join("\n"),
    );
    assertEquals(answer.text, s.text, name);
    assertEquals(answer.items.map((i) => [i.name, i.state]), [[name, stage]]);
    assertEquals(HandoffStatusSchema.safeParse(s).success, true, name);
  }
  // No lead record: hc is never asked.
  assertEquals(calls, []);
});

Deno.test("AC1: a record not yet committed is marked uncommitted, and the stage reads the working tree", async () => {
  const dir = await exchange();
  await handoff(dir, "request-1-v1", "open");
  await put(dir, `${handoffPath("request-1-v1")}/syn-ack.md`, "ok\n");
  const answer = await status(
    { handoff: "request-1-v1" },
    settings(dir),
    deps(dir),
  );
  const s = answer.status![0];
  assertEquals(s.stage, "claimed");
  assertEquals(s.records.at(-1), {
    name: "syn-ack.md",
    path: `${handoffPath("request-1-v1")}/syn-ack.md`,
    commit: null,
    date: null,
    uncommitted: true,
  });
  assertMatch(
    s.text.split("\n")[1],
    /^- syn\.md 2026-12-29 15:40 \([0-9a-f]+\), syn-ack\.md uncommitted$/,
  );
});

Deno.test("AC1: questions, decisions and receipts are counted, and unanswered questions listed by number", async () => {
  const dir = await exchange();
  await handoff(dir, "request-1-v1", "claimed");
  const base = handoffPath("request-1-v1");
  await commitAt(dir, `${base}/question-1.md`, "question 1\n\nWhy?\n", T3);
  await commitAt(dir, `${base}/question-2.md`, "question 2\n\nHow?\n", T3);
  await commitAt(
    dir,
    `${base}/decision-1.md`,
    "decision 1\nanswers: question-1.md\n\nBecause.\n",
    T3,
  );
  await commitAt(dir, `${base}/question-3.md`, "question 3\n\nWho?\n", T3);
  // Words in the text answer nothing: only the second line does.
  await commitAt(
    dir,
    `${base}/decision-2.md`,
    "decision 2\n\nanswers: question-3.md\n",
    T3,
  );
  // An uncommitted decision is read too, and marked.
  await put(
    dir,
    `${base}/decision-3.md`,
    "decision 3\nanswers: question-2.md\n\nSo.\n",
  );
  const s =
    (await status({ handoff: "request-1-v1" }, settings(dir), deps(dir)))
      .status![0];
  assertEquals(s.notes, {
    questions: 3,
    decisions: 3,
    receipts: 0,
    unanswered: [3],
    uncommitted: ["decision-3.md"],
  });
  assertEquals(
    s.text.split("\n")[2],
    "- questions 3, decisions 3, unanswered 3; uncommitted: decision-3.md",
  );
  await commitAt(dir, `${base}/receipt-1.md`, "receipt 1\n\nGot it.\n", T4);
  await commitAt(dir, `${base}/receipt-2.md`, "receipt 2\n\nGot it.\n", T4);
  await sh(dir, ["add", "."]);
  await sh(dir, ["commit", "-q", "-m", "decision 3"]);
  const again =
    (await status({ handoff: "request-1-v1" }, settings(dir), deps(dir)))
      .status![0];
  assertEquals(
    again.text.split("\n")[2],
    "- questions 3, decisions 3, receipts 2, unanswered 3",
  );
});

// ---------------------------------------------------------------- AC2

Deno.test("AC2: a request number means that request's handoff with the highest version", async () => {
  const dir = await exchange();
  await handoff(dir, "request-7-v1", "closed");
  await handoff(dir, "request-7-v2", "claimed");
  await handoff(dir, "request-70-v5", "open");
  await handoff(dir, "request-17-v9", "open");
  for (const handoff of ["7", 7]) {
    const answer = await status({ handoff }, settings(dir), deps(dir));
    assertEquals(answer.status?.map((s) => s.name), ["request-7-v2"]);
    assertEquals(answer.text.split("\n")[0], "factory/request-7-v2: claimed");
  }
  // From another sender, a higher version wins.
  await handoff(dir, "request-7-v3", "open", "mark");
  const answer = await status({ handoff: "7" }, settings(dir), deps(dir));
  assertEquals(answer.status?.map((s) => [s.name, s.from]), [
    ["request-7-v3", "mark"],
  ]);
});

Deno.test("AC2: a number or name with no handoff gives the whenEmpty answer", async () => {
  const dir = await exchange();
  await handoff(dir, "request-7-v1", "open");
  for (const handoff of ["99", 99, "0", "request-8-v1", "request-7"]) {
    const answer = await status({ handoff }, settings(dir), deps(dir));
    assertEquals(answer.text, WHEN_EMPTY, String(handoff));
    assertEquals(answer.items, []);
    assertEquals(answer.status, undefined);
  }
  // An exchange with no inbox at all.
  const bare = await exchange();
  assertEquals(
    (await status({ handoff: "7" }, settings(bare), deps(bare))).text,
    WHEN_EMPTY,
  );
});

Deno.test("AC2: a name in capitals is read in lowercase, and to defaults to factory", async () => {
  const dir = await exchange();
  await handoff(dir, "request-7-v1", "open");
  const answer = await status(
    { handoff: "Request-7-V1" },
    settings(dir),
    deps(dir),
  );
  assertEquals(answer.status?.map((s) => [s.to, s.name]), [
    ["factory", "request-7-v1"],
  ]);
});

Deno.test("AC2: the same handoff name from two senders gets one block each", async () => {
  const dir = await exchange();
  await handoff(dir, "request-7-v1", "open");
  await handoff(dir, "request-7-v1", "claimed", "mark");
  const answer = await status(
    { handoff: "request-7-v1" },
    settings(dir),
    deps(dir),
  );
  assertEquals(answer.status?.map((s) => [s.from, s.stage]), [
    ["capture", "open"],
    ["mark", "claimed"],
  ]);
  assertEquals(
    answer.text.split("\n").filter((l) => !l.startsWith("- ")),
    [
      "factory/request-7-v1 (from capture): open",
      "factory/request-7-v1 (from mark): claimed",
    ],
  );
});

Deno.test("AC2: the handoff argument takes a name or a whole number, and nothing else", () => {
  assertEquals(StatusArgsSchema.parse({ handoff: 791 }), {
    to: "factory",
    handoff: 791,
  });
  assertEquals(StatusArgsSchema.parse({ handoff: "791" }).handoff, "791");
  assertEquals(
    StatusArgsSchema.parse({ to: "desk", handoff: "request-1-v1" }),
    { to: "desk", handoff: "request-1-v1" },
  );
  for (const bad of [{}, { handoff: undefined }, { handoff: 1.5 }]) {
    assertEquals(StatusArgsSchema.safeParse(bad).success, false);
  }
});

// ---------------------------------------------------------------- AC3

/** A claimed handoff whose lead record names `terminals`, one line each. */
async function withLead(dir: string, name: string, terminals: string[]) {
  await handoff(dir, name, "claimed");
  await commitAt(
    dir,
    `${OUT}/${name}-lead.md`,
    `${terminals.map((t) => `terminal: ${t}`).join("\n")}\nclaude-lead\n`,
    T3,
  );
}

Deno.test("AC3: live, not live, not found and hc failing are reported as live, not live, not found and unknown", async () => {
  const dir = await exchange();
  await withLead(dir, "request-1-v1", ["t1"]);
  await withLead(dir, "request-2-v1", ["t2"]);
  await withLead(dir, "request-3-v1", ["t3"]);
  await withLead(dir, "request-4-v1", ["t4"]);
  await withLead(dir, "request-5-v1", ["t5"]);
  const { hc, calls } = fakeHc({
    t1: terminal("t1", CLAUDE, "working", "request 1 build"),
    t2: terminal("t2", ["-zsh"], "idle", "request 2 build"),
    t4: { code: 1, stdout: "", stderr: "server busy" },
    t5: { code: 0, stdout: "not json", stderr: "" },
  });
  const cases: Array<[string, string, string, string]> = [
    [
      "request-1-v1",
      "live",
      '- lead t1: live, working, "request 1 build"',
      'factory/request-1-v1: lead t1 is live (working, "request 1 build").',
    ],
    [
      "request-2-v1",
      "not live",
      "- lead t2: not live",
      "factory/request-2-v1: lead t2 is not live.",
    ],
    [
      "request-3-v1",
      "not found",
      "- lead t3: not found",
      "factory/request-3-v1: lead t3 is not found.",
    ],
    [
      "request-4-v1",
      "unknown",
      "- lead t4: unknown (hc get failed: server busy)",
      "factory/request-4-v1: lead t4 is unknown (hc get failed: server busy).",
    ],
    [
      "request-5-v1",
      "unknown",
      "- lead t5: unknown (hc get did not answer in JSON)",
      "factory/request-5-v1: lead t5 is unknown (hc get did not answer in JSON).",
    ],
  ];
  for (const [name, said, line, leadText] of cases) {
    const s = (await status({ handoff: name }, settings(dir), deps(dir, hc)))
      .status![0];
    assertEquals(s.leads.map((l) => l.status), [said], name);
    assertEquals(s.leadRecord, `${OUT}/${name}-lead.md`, name);
    assertEquals(s.text.split("\n")[3], line, name);
    assertEquals(s.shortText.split("\n")[1], line, name);
    assertEquals(s.leadText, leadText, name);
    // The rest is still given.
    assertEquals(s.text.split("\n")[0], `factory/${name}: claimed`, name);
    assertEquals(s.text.split("\n").at(-1), "- exchange: clean", name);
  }
  const t1 =
    (await status({ handoff: "request-1-v1" }, settings(dir), deps(dir, hc)))
      .status![0].leads[0];
  assertEquals(t1, {
    terminal: "t1",
    status: "live",
    state: "working",
    title: "request 1 build",
  });
  assert(calls.every((c) => c[0] === "get" && c[2] === "--json"));
});

Deno.test("AC3: a lead record naming two terminals gets one lead line each", async () => {
  const dir = await exchange();
  await withLead(dir, "request-1-v1", ["t1", "t6"]);
  const { hc } = fakeHc({ t6: terminal("t6", CLAUDE, "idle", "resumed") });
  const s =
    (await status({ handoff: "request-1-v1" }, settings(dir), deps(dir, hc)))
      .status![0];
  assertEquals(s.text.split("\n").slice(3, 5), [
    "- lead t1: not found",
    '- lead t6: live, idle, "resumed"',
  ]);
  assertEquals(
    s.leadText,
    'factory/request-1-v1: lead t1 is not found; lead t6 is live (idle, "resumed").',
  );
});

Deno.test("AC3: hc missing is unknown, with the reason and no home path", async () => {
  const dir = await exchange();
  await withLead(dir, "request-1-v1", ["t1"]);
  const home = await Deno.makeTempDir({ prefix: "ax-status-home-" });
  exchanges.push(home);
  const before = Deno.env.get("HOME");
  Deno.env.set("HOME", home);
  try {
    // The real deps: the real exec of a missing absolute hcBin.
    const real = { ...settings(dir), hcBin: `${home}/bin/hc` };
    const answer = await status({ handoff: "request-1-v1" }, real);
    const s = answer.status![0];
    assertEquals(s.leads.map((l) => l.status), ["unknown"]);
    const line = s.text.split("\n")[3];
    assertMatch(line, /^- lead t1: unknown \(hc get failed: ~\/bin\/hc: .+\)$/);
    assertEquals(answer.text.includes(home), false);
    assertEquals(JSON.stringify(answer).includes(home), false);
    assertEquals(JSON.stringify(answer).includes(dir), false);
    assertEquals(s.text.split("\n")[0], "factory/request-1-v1: claimed");
  } finally {
    if (before === undefined) Deno.env.delete("HOME");
    else Deno.env.set("HOME", before);
  }
});

Deno.test("AC3: a lead's title is written without home or exchange paths, on one line", async () => {
  const dir = await exchange();
  await withLead(dir, "request-1-v1", ["t1"]);
  const home = (Deno.env.get("HOME") ?? "/home/someone").replace(/\/+$/, "");
  const { hc } = fakeHc({
    t1: terminal(
      "t1",
      CLAUDE,
      "working",
      `build in ${home}/dev/x and ${dir}\nnext`,
    ),
  });
  const s =
    (await status({ handoff: "request-1-v1" }, settings(dir), deps(dir, hc)))
      .status![0];
  const want = "build in ~/dev/x and the exchange next";
  assertEquals(s.leads[0].title, want);
  assertEquals(s.text.split("\n")[3], `- lead t1: live, working, "${want}"`);
  assertEquals(s.text.includes(home + "/"), false, s.text);
  assertEquals(s.leadText.includes(home + "/"), false, s.leadText);
});

Deno.test("AC5: a failing working-tree read names git status", async () => {
  const dir = await exchange();
  await handoff(dir, "request-1-v1", "open");
  const real = deps(dir);
  const failing: Deps = {
    ...real,
    git: (args, ms) =>
      args.includes("status")
        ? Promise.resolve({ code: 128, stdout: "", stderr: "broken" })
        : real.git(args, ms),
  };
  let said = "";
  try {
    await status({ handoff: "request-1-v1" }, settings(dir), failing);
  } catch (e) {
    said = (e as Error).message;
  }
  assertMatch(said, /^git status failed in the exchange: broken/);
});

Deno.test("AC3: a git refusal names the exchange, not its path", async () => {
  const dir = await exchange();
  await handoff(dir, "request-1-v1", "open");
  await sh(dir, ["config", "core.hooksPath", `${dir}/.git/hooks`]);
  let said = "";
  try {
    await status({ handoff: "request-1-v1" }, settings(dir), deps(dir));
  } catch (e) {
    said = (e as Error).message;
  }
  assertMatch(said, /the exchange/);
  assertEquals(said.includes(dir), false, said);
});

// ---------------------------------------------------------------- AC4

Deno.test("AC4: the handoff's out/ records are listed, others' are not, with the latest verdict per kind and round", async () => {
  const dir = await exchange();
  await handoff(dir, "request-5-v1", "claimed");
  const P = `${OUT}/request-5-v1`;
  const plan = await commitAt(dir, `${P}-plan.md`, "the plan\n", T2);
  await commitAt(dir, `${P}-plan-r1-verdict.md`, "verdict: FAIL\n", T2);
  await commitAt(dir, `${P}-plan-r2-verdict.md`, "verdict: PASS\n\nok\n", T3);
  await commitAt(dir, `${P}-code-r1-verdict.md`, "verdict: FAIL\n", T3);
  // A later file for the same kind and round wins, by its commit's date.
  // Kinds are shown in the order of their first verdict, then by name.
  await commitAt(dir, `${P}-code-r2-verdict.md`, "verdict: FAIL\n", T3);
  await commitAt(dir, `${P}-code-r2-verdict-again.md`, "verdict: PASS\n", T4);
  await commitAt(dir, `${P}-r1-verdict.md`, "verdict: PASS\r\n", T4);
  await commitAt(dir, `${P}-after-publish-verdict.md`, "Looks fine\n", T4);
  // Other handoffs' records.
  for (
    const other of [
      `${OUT}/request-5-v10-plan.md`,
      `${OUT}/request-55-v1-plan.md`,
      `${OUT}/request-5-v2-plan.md`,
      "workspaces/capture/out/capture/request-5-v1-plan.md",
    ]
  ) {
    await commitAt(dir, other, "other\n", T4);
  }
  const s =
    (await status({ handoff: "request-5-v1" }, settings(dir), deps(dir)))
      .status![0];
  assertEquals(s.outRecords.map((r) => r.name), [
    "request-5-v1-after-publish-verdict.md",
    "request-5-v1-code-r1-verdict.md",
    "request-5-v1-code-r2-verdict-again.md",
    "request-5-v1-code-r2-verdict.md",
    "request-5-v1-plan-r1-verdict.md",
    "request-5-v1-plan-r2-verdict.md",
    "request-5-v1-plan.md",
    "request-5-v1-r1-verdict.md",
  ]);
  const planRecord = s.outRecords.find((r) =>
    r.name === "request-5-v1-plan.md"
  );
  assertEquals(planRecord, {
    name: "request-5-v1-plan.md",
    path: `${P}-plan.md`,
    commit: plan,
    date: "2026-12-29 15:58",
    uncommitted: false,
  });
  assertEquals(s.verdicts, [
    {
      kind: "plan",
      round: 1,
      verdict: "FAIL",
      file: `${P}-plan-r1-verdict.md`,
    },
    {
      kind: "plan",
      round: 2,
      verdict: "PASS",
      file: `${P}-plan-r2-verdict.md`,
    },
    {
      kind: "code",
      round: 1,
      verdict: "FAIL",
      file: `${P}-code-r1-verdict.md`,
    },
    {
      kind: "code",
      round: 2,
      verdict: "PASS",
      file: `${P}-code-r2-verdict-again.md`,
    },
    {
      kind: "after-publish",
      round: null,
      verdict: "unreadable",
      file: `${P}-after-publish-verdict.md`,
    },
    { kind: "review", round: 1, verdict: "PASS", file: `${P}-r1-verdict.md` },
  ]);
  assertEquals(
    s.text.split("\n")[4],
    "- out/ records 8; latest verdicts: plan r2 PASS, code r2 PASS, after-publish unreadable, review r1 PASS",
  );
});

Deno.test("AC4: an uncommitted verdict counts as the newest and is marked", async () => {
  const dir = await exchange();
  await handoff(dir, "request-5-v1", "claimed");
  const P = `${OUT}/request-5-v1`;
  await commitAt(dir, `${P}-code-r1-verdict.md`, "verdict: PASS\n", T4);
  await put(dir, `${P}-code-r1-verdict-zz.md`, "verdict: FAIL\n");
  const s =
    (await status({ handoff: "request-5-v1" }, settings(dir), deps(dir)))
      .status![0];
  assertEquals(s.verdicts.map((v) => [v.kind, v.round, v.verdict]), [
    ["code", 1, "FAIL"],
  ]);
  assertEquals(
    s.outRecords.map((r) => [r.name, r.uncommitted]),
    [
      ["request-5-v1-code-r1-verdict-zz.md", true],
      ["request-5-v1-code-r1-verdict.md", false],
    ],
  );
});

Deno.test("AC4: only a verdict's first line is read", async () => {
  const dir = await exchange();
  await handoff(dir, "request-5-v1", "claimed");
  const P = `${OUT}/request-5-v1`;
  await commitAt(
    dir,
    `${P}-code-r1-verdict.md`,
    `verdict: PASS\n${"x".repeat(100_000)}\nverdict: FAIL\n`,
    T4,
  );
  const opened: string[] = [];
  const realOpen = Deno.open;
  const reads: number[] = [];
  // deno-lint-ignore no-explicit-any
  (Deno as any).open = async (path: string, options?: Deno.OpenOptions) => {
    opened.push(String(path));
    const file = await realOpen(path, options);
    const read = file.read.bind(file);
    file.read = async (p: Uint8Array) => {
      const n = await read(p);
      reads.push(n ?? 0);
      return n;
    };
    return file;
  };
  let s;
  try {
    s = (await status({ handoff: "request-5-v1" }, settings(dir), deps(dir)))
      .status![0];
  } finally {
    // deno-lint-ignore no-explicit-any
    (Deno as any).open = realOpen;
  }
  assertEquals(s.verdicts.map((v) => v.verdict), ["PASS"]);
  assertEquals(opened.filter((p) => p.endsWith("verdict.md")).length, 1);
  assert(reads.reduce((a, b) => a + b, 0) < 1024, String(reads));
});

// ---------------------------------------------------------------- AC5

Deno.test("AC5: a clean exchange is clean; changes are counted and those under the handoff named", async () => {
  const dir = await exchange();
  await handoff(dir, "request-6-v1", "claimed");
  const say = async () =>
    (await status({ handoff: "request-6-v1" }, settings(dir), deps(dir)))
      .status![0];
  let s = await say();
  assertEquals(s.exchange, { clean: true, changed: 0, underHandoff: [] });
  assertEquals(s.text.split("\n").at(-1), "- exchange: clean");
  assertEquals(s.shortText.split("\n").at(-1), "- exchange: clean");

  const under = `${handoffPath("request-6-v1")}/note.txt`;
  await put(dir, under, "draft\n");
  await put(dir, "scratch/elsewhere.txt", "draft\n");
  s = await say();
  assertEquals(s.exchange, { clean: false, changed: 2, underHandoff: [under] });
  assertEquals(
    s.text.split("\n").at(-1),
    `- exchange: 2 changed paths, under this handoff: ${under}`,
  );

  // A changed tracked file elsewhere, and this handoff's own out/ record.
  await Deno.writeTextFile(`${dir}/README.md`, "changed\n");
  const record = `${OUT}/request-6-v1-plan.md`;
  await put(dir, record, "plan\n");
  await put(dir, `${OUT}/request-66-v1-plan.md`, "plan\n");
  s = await say();
  assertEquals(s.exchange.changed, 5);
  assertEquals(s.exchange.underHandoff, [under, record].sort());
});

Deno.test("AC5: a rename counts as one changed path; with none under the handoff it says so", async () => {
  const dir = await exchange();
  await handoff(dir, "request-6-v1", "claimed");
  await sh(dir, ["mv", "README.md", "README2.md"]);
  const s =
    (await status({ handoff: "request-6-v1" }, settings(dir), deps(dir)))
      .status![0];
  assertEquals(s.exchange, { clean: false, changed: 1, underHandoff: [] });
  assertEquals(
    s.text.split("\n").at(-1),
    "- exchange: 1 changed path, none under this handoff",
  );
});

// ---------------------------------------------------------------- AC6

/** The index file's bytes and modification time. */
async function index(dir: string) {
  const path = `${dir}/.git/index`;
  return {
    bytes: Array.from(await Deno.readFile(path)).join(","),
    mtime: (await Deno.stat(path)).mtime?.getTime(),
  };
}

Deno.test("AC6: status leaves HEAD, the index and the working tree as they were, and runs only hc get", async () => {
  const dir = await exchange();
  await withLead(dir, "request-1-v1", ["t1", "t2"]);
  await commitAt(
    dir,
    `${OUT}/request-1-v1-code-r1-verdict.md`,
    "verdict: PASS\n",
    T4,
  );
  await put(dir, "scratch.txt", "draft\n");
  await put(dir, `${handoffPath("request-1-v1")}/question-1.md`, "question\n");
  // A tracked file touched with the same content: a plain `git status`
  // would refresh the index and write it again.
  const later = new Date(Date.now() + 5000);
  await Deno.utime(`${dir}/README.md`, later, later);
  const head = () => sh(dir, ["rev-parse", "HEAD"]);
  const tree = () =>
    sh(dir, [
      "--no-optional-locks",
      "status",
      "--porcelain=v1",
      "--untracked-files=all",
    ]);
  const before = {
    head: await head(),
    index: await index(dir),
    tree: await tree(),
  };
  const { hc, calls } = fakeHc({ t1: terminal("t1", CLAUDE) });
  await status({ handoff: "request-1-v1" }, settings(dir), deps(dir, hc));
  await status({ handoff: "1" }, settings(dir), deps(dir, hc));
  assertEquals({
    head: await head(),
    index: await index(dir),
    tree: await tree(),
  }, before);
  assert(calls.length > 0);
  assertEquals(calls.filter((c) => c[0] !== "get"), []);
});

// ---------------------------------------------------------------- the method

Deno.test("status is a method that writes one result its schema accepts", async () => {
  const dir = await exchange();
  await handoff(dir, "request-1-v1", "open");
  const writes: Array<Record<string, unknown>> = [];
  const context = {
    globalArgs: { ...settings(dir), hcBin: "/nonexistent/hc" },
    writeResource: (
      _spec: string,
      name: string,
      data: Record<string, unknown>,
    ) => {
      writes.push(data);
      return Promise.resolve({ name });
    },
  };
  await model.methods.status.execute({ handoff: "request-1-v1" }, context);
  await model.methods.status.execute({ handoff: 404 }, context);
  assertEquals(writes.length, 2);
  for (const data of writes) {
    assertEquals(ResultSchema.safeParse(data).success, true);
  }
  assertEquals(writes[0].args, { handoff: "request-1-v1" });
  assertEquals((writes[0].status as unknown[]).length, 1);
  assertEquals(writes[1].text, WHEN_EMPTY);
  assertEquals("status" in writes[1], false);
  assertEquals(model.version, "2026.12.30.1");
  assertEquals(model.upgrades.at(-1)?.toVersion, "2026.12.30.1");
});

// ---------------------------------------------------------------- AC7

/** The recipe tag and steps of a recipe workflow. */
async function recipe(file: string) {
  const text = await Deno.readTextFile(
    new URL(`../../workflows/${file}`, import.meta.url),
  );
  const wf = parse(text) as {
    tags: Record<string, string>;
    jobs: Array<{
      steps: Array<{
        task: {
          type: string;
          modelIdOrName: string;
          methodName: string;
          inputs: Record<string, unknown>;
        };
      }>;
    }>;
  };
  const steps = wf.jobs.flatMap((j) => j.steps);
  return {
    file,
    text,
    wf,
    steps,
    tag: JSON.parse(wf.tags.puddlerouterRecipe),
  };
}

/** The four recipes before this request, and their tags exactly as shipped. */
const EXISTING: Record<string, string> = {
  "workflow-agent-exchange-recipe.yaml":
    `{"id":"agent-exchange-hand","extension":"@puddleworks/agent-exchange","pattern":"^hand (?:request )?#?([1-9][0-9]*) to factory(?: ?[?.!]+)?$","dataName":"result","inputs":{"number":{"capture":1,"as":"int"}},"template":"{text}","empty":"Nothing was started: request #N isn't agreed, so it can't be handed to factory.","source":{"url":"http://127.0.0.1:3002/requests/0e468a86-b373-4b97-98b7-a2e4d1d754ba","version":2}}`,
  "workflow-agent-exchange-recipe-pick-up.yaml":
    `{"id":"agent-exchange-pick-up","extension":"@puddleworks/agent-exchange","pattern":"^pick up the last thing from capture(?: ?[?.!]+)?$","dataName":"result","inputs":{},"each":{"path":"items","line":"{name} #{number} {title}"},"template":"{text}","empty":"Nothing to pick up: no open handoff for factory and no agreed request you're on.","source":{"url":"http://127.0.0.1:3002/requests/44e19b0f-c032-454e-818b-b9902c14860e","version":1}}`,
  "workflow-agent-exchange-recipe-start-lead.yaml":
    `{"id":"agent-exchange-start-lead","extension":"@puddleworks/agent-exchange","pattern":"^start a factory lead (?:on|for|looking at) (?:request )?#?([1-9][0-9]*)(?: ?[?.!]+)?$","dataName":"result","inputs":{"number":{"capture":1,"as":"int"}},"template":"{text}","empty":"Nothing was started: request #N isn't agreed, so it can't be handed to factory.","source":{"url":"http://127.0.0.1:3002/requests/0e468a86-b373-4b97-98b7-a2e4d1d754ba","version":2}}`,
  "workflow-agent-exchange-recipe-leads-alive.yaml":
    `{"id":"agent-exchange-leads-alive","extension":"@puddleworks/agent-exchange","pattern":"^are the leads(?: and helpers)? alive(?: ?[?.!]+)?$","dataName":"result","inputs":{},"template":"{text}","empty":"No lead or helper terminals."}`,
};

const STATUS = "workflow-agent-exchange-recipe-status.yaml";
const STATUS_REQUEST = "workflow-agent-exchange-recipe-status-request.yaml";
const LEAD_LIVE = "workflow-agent-exchange-recipe-lead-live.yaml";
const NEW = [STATUS, STATUS_REQUEST, LEAD_LIVE];
const SOURCE = {
  url: "http://127.0.0.1:3002/requests/2773c288-90fb-493f-8443-928bfc3dae40",
  version: 1,
};

/** puddlerecipes' capture shapes (`_lib/config.ts`). */
const SHAPES: Record<string, RegExp> = {
  int: /^\d{1,6}$/,
  repo: /^[\w.-]+\/[\w.-]+$/,
  word: /^[\w.-]{1,64}$/,
};

/**
 * puddlerecipes' render (`_lib/config.ts`, `compile`): `each` fills its line
 * per item of the list at its path, with `empty` for an empty list, then the
 * template is filled with the answer plus `count` and `lines`.
 */
function render(tag: Record<string, unknown>, attrs: unknown): string {
  const pick = (value: unknown, path: string): unknown => {
    let v = value;
    for (const key of path.split(".")) {
      if (typeof v !== "object" || v === null) return undefined;
      v = (v as Record<string, unknown>)[key];
    }
    return v;
  };
  const fill = (template: string, data: unknown) =>
    template.replace(/\{([\w.]+)\}/g, (_whole, path) => {
      const v = pick(data, path);
      return v === undefined || v === null ? "" : String(v);
    });
  const each = tag.each as { path: string; line: string } | undefined;
  let lines = "";
  let count = 0;
  if (each) {
    const items = pick(attrs, each.path);
    const list = Array.isArray(items) ? items : [];
    count = list.length;
    if (count === 0 && tag.empty !== undefined) return String(tag.empty);
    lines = list.slice(0, 20).map((item) => fill(each.line, item))
      .concat(count > 20 ? [`… and ${count - 20} more`] : []).join("\n");
  }
  return fill(String(tag.template), {
    ...(attrs as Record<string, unknown>),
    count,
    lines,
  });
}

/** Which recipes match a phrase, and what each captures, as puddlerouter does. */
async function reach(phrase: string) {
  const all = await Promise.all([...Object.keys(EXISTING), ...NEW].map(recipe));
  return all.flatMap((r) => {
    const m = new RegExp(`^(?:${r.tag.pattern})$`, "i").exec(phrase);
    return m ? [{ file: r.file, captures: m.slice(1) }] : [];
  });
}

Deno.test("AC7: each example phrase reaches only its own new recipe, with its capture", async () => {
  const cases: Array<[string, string, string]> = [
    ["status of handoff request-791-v1", STATUS, "request-791-v1"],
    ["Status of handoff request-791-v1?", STATUS, "request-791-v1"],
    ["what's the status of handoff request-791-v1", STATUS, "request-791-v1"],
    [
      "what is the status of the handoff request-791-v1?",
      STATUS,
      "request-791-v1",
    ],
    ["status of handoff 791", STATUS, "791"],
    ["status of handoff request-791-v1.", STATUS, "request-791-v1"],
    ["status of handoff request-791-v1...", STATUS, "request-791-v1"],
    ["status of handoff 791.", STATUS, "791"],
    ["how is request 791's handoff doing", STATUS_REQUEST, "791"],
    ["How’s request #791’s handoff doing?", STATUS_REQUEST, "791"],
    ["how is 791s handoff doing", STATUS_REQUEST, "791"],
    ["how's #791 handoff doing", STATUS_REQUEST, "791"],
    ["is the lead on request 791 live", LEAD_LIVE, "791"],
    ["Is the lead for #791 alive?", LEAD_LIVE, "791"],
    ["is the lead on 791 live", LEAD_LIVE, "791"],
  ];
  for (const [phrase, file, capture] of cases) {
    const found = await reach(phrase);
    assertEquals(found.map((f) => f.file), [file], phrase);
    assertEquals(found[0].captures, [capture], phrase);
    const r = await recipe(file);
    const [[, input]] = Object.entries(r.tag.inputs) as Array<
      [string, { capture: number; as: string }]
    >;
    assert(SHAPES[input.as].test(capture), `${phrase}: ${input.as}`);
  }
  for (
    const phrase of [
      "status of handoff",
      "status of the build",
      "how is request 0's handoff doing",
      "is the lead on request 791 dead",
      "is the lead live",
      "are the leads alive",
      "hand #791 to factory",
      "start a factory lead on #791",
      "pick up the last thing from capture",
    ]
  ) {
    const found = (await reach(phrase)).map((f) => f.file);
    assertEquals(found.filter((f) => NEW.includes(f)), [], phrase);
  }
});

Deno.test("AC7: the existing recipes' tags are byte for byte as before", async () => {
  for (const [file, tag] of Object.entries(EXISTING)) {
    const r = await recipe(file);
    assertEquals(r.wf.tags.puddlerouterRecipe, tag, file);
  }
  // And each existing phrase still reaches only its own recipe.
  const phrases: Array<[string, string]> = [
    ["hand #42 to factory", "workflow-agent-exchange-recipe.yaml"],
    [
      "pick up the last thing from capture",
      "workflow-agent-exchange-recipe-pick-up.yaml",
    ],
    [
      "start a factory lead for #42",
      "workflow-agent-exchange-recipe-start-lead.yaml",
    ],
    ["are the leads alive", "workflow-agent-exchange-recipe-leads-alive.yaml"],
  ];
  for (const [phrase, file] of phrases) {
    assertEquals((await reach(phrase)).map((f) => f.file), [file], phrase);
  }
});

Deno.test("AC7: the new recipes call status, read only, and answer the whenEmpty line when nothing is found", async () => {
  const manifest = parse(
    await Deno.readTextFile(new URL("../../manifest.yaml", import.meta.url)),
  ) as { version: string; workflows: string[] };
  const ids = new Set<string>();
  const lines: Record<string, string> = {
    [STATUS]: "{text}",
    [STATUS_REQUEST]: "{shortText}",
    [LEAD_LIVE]: "{leadText}",
  };
  for (const file of NEW) {
    const r = await recipe(file);
    ids.add(r.tag.id);
    assertEquals(r.steps.length, 1, file);
    assertEquals(r.steps[0].task.type, "model_method", file);
    assertEquals(r.steps[0].task.modelIdOrName, "agent-exchange-model", file);
    assertEquals(r.steps[0].task.methodName, "status", file);
    assertEquals(r.steps[0].task.inputs, { handoff: "${{ inputs.handoff }}" });
    assertEquals(r.tag.extension, "@puddleworks/agent-exchange", file);
    assertEquals(r.tag.dataName, "result", file);
    assertEquals(r.tag.each, { path: "status", line: lines[file] }, file);
    assertEquals(r.tag.template, "{lines}", file);
    assertEquals(r.tag.empty, WHEN_EMPTY, file);
    assertEquals(r.tag.source, SOURCE, file);
    assertEquals(Object.keys(r.tag.inputs), ["handoff"], file);
    assertEquals(r.tag.inputs.handoff.capture, 1, file);
    assertEquals(r.tag.inputs.handoff.as, file === STATUS ? "word" : "int");
    assert(r.wf.tags.maxReruns, file);
    assert(r.wf.tags.maxWallClock, file);
    assert(manifest.workflows.includes(file), file);
    assertEquals(/\/(?:Users|home)\/[^/\s]+\//.test(r.text), false, file);
    // A not-found answer renders as exactly the whenEmpty line.
    assertEquals(render(r.tag, { text: WHEN_EMPTY, items: [] }), WHEN_EMPTY);
    assertEquals(
      render(r.tag, { text: WHEN_EMPTY, items: [], status: [] }),
      WHEN_EMPTY,
    );
  }
  assertEquals(ids.size, 3);
  // puddlerecipes refuses a pattern that matches any of these turns.
  for (const file of NEW) {
    const pattern = new RegExp(
      `^(?:${(await recipe(file)).tag.pattern})$`,
      "i",
    );
    for (
      const probe of [
        "",
        "x",
        "please fix the bug in this file",
        "what should we do next?",
        "Refactor the login page, then run the tests.",
      ]
    ) {
      assertEquals(pattern.test(probe), false, `${file}: ${probe}`);
    }
  }
  assertEquals(manifest.version, model.version);
});

Deno.test("AC7: filled the way puddlerecipes fills them, the recipes give the spec's example answers", async () => {
  // Example 1: request-791-v1 closed, a question and its decision, a lead
  // that is not live, plan r2 and code r4 passed, a clean exchange.
  const dir = await exchange();
  const ids = await handoff(dir, "request-791-v1", "closed");
  const base = handoffPath("request-791-v1");
  await commitAt(dir, `${base}/question-1.md`, "question 1\n\nWhy?\n", T2);
  await commitAt(
    dir,
    `${base}/decision-1.md`,
    "decision 1\nanswers: question-1.md\n\nBecause.\n",
    T2,
  );
  await commitAt(dir, `${OUT}/request-791-v1-lead.md`, "terminal: t1cf\n", T2);
  for (
    const [kind, round, verdict] of [
      ["plan", 1, "FAIL"],
      ["plan", 2, "PASS"],
      ["code", 1, "FAIL"],
      ["code", 2, "FAIL"],
      ["code", 3, "FAIL"],
      ["code", 4, "PASS"],
    ] as const
  ) {
    await commitAt(
      dir,
      `${OUT}/request-791-v1-${kind}-r${round}-verdict.md`,
      `verdict: ${verdict}\n`,
      kind === "plan" ? T2 : T3,
    );
  }
  const notLive = fakeHc({ t1cf: terminal("t1cf", ["-zsh"]) });
  const closed = await status(
    { handoff: "request-791-v1" },
    settings(dir),
    deps(dir, notLive.hc),
  );
  const [status1, statusRequest, leadLive] = await Promise.all(
    NEW.map(recipe),
  );
  assertEquals(
    render(status1.tag, closed),
    [
      "factory/request-791-v1: closed",
      `- syn.md 2026-12-29 15:40 (${
        ids["syn.md"]
      }), syn-ack.md 2026-12-29 15:58 (${
        ids["syn-ack.md"]
      }), ack.md 2026-12-30 09:12 (${ids["ack.md"]})`,
      "- questions 1, decisions 1, unanswered none",
      "- lead t1cf: not live",
      "- out/ records 7; latest verdicts: plan r2 PASS, code r4 PASS",
      "- exchange: clean",
    ].join("\n"),
  );
  assertEquals(
    render(leadLive.tag, closed),
    "factory/request-791-v1: lead t1cf is not live.",
  );

  // Example 2: claimed, the lead live and working, code r1 failed, one
  // change elsewhere in the exchange.
  const two = await exchange();
  await handoff(two, "request-791-v1", "claimed");
  await commitAt(two, `${OUT}/request-791-v1-lead.md`, "terminal: t1cf\n", T2);
  await commitAt(
    two,
    `${OUT}/request-791-v1-plan-r1-verdict.md`,
    "verdict: FAIL\n",
    T2,
  );
  await commitAt(
    two,
    `${OUT}/request-791-v1-plan-r2-verdict.md`,
    "verdict: PASS\n",
    T3,
  );
  await commitAt(
    two,
    `${OUT}/request-791-v1-code-r1-verdict.md`,
    "verdict: FAIL\n",
    T4,
  );
  await put(two, "scratch.txt", "draft\n");
  const live = fakeHc({
    t1cf: terminal("t1cf", CLAUDE, "working", "request 791 build"),
  });
  const claimed = await status(
    { handoff: 791 },
    settings(two),
    deps(two, live.hc),
  );
  assertEquals(
    render(statusRequest.tag, claimed),
    [
      "factory/request-791-v1: claimed",
      '- lead t1cf: live, working, "request 791 build"',
      "- out/ records 4; latest verdicts: plan r2 PASS, code r1 FAIL",
      "- exchange: 1 changed path, none under this handoff",
    ].join("\n"),
  );
  // Example 3.
  assertEquals(
    render(leadLive.tag, claimed),
    'factory/request-791-v1: lead t1cf is live (working, "request 791 build").',
  );
  // Through the method, as puddlerouter reads the result resource.
  const writes: Array<Record<string, unknown>> = [];
  const realDeps = behaviour.deps;
  behaviour.deps = () => deps(two, live.hc);
  try {
    await model.methods.status.execute({ handoff: 791 }, {
      globalArgs: settings(two),
      writeResource: (
        _s: string,
        name: string,
        data: Record<string, unknown>,
      ) => {
        writes.push(data);
        return Promise.resolve({ name });
      },
    });
  } finally {
    behaviour.deps = realDeps;
  }
  assertEquals(
    render(leadLive.tag, writes[0]),
    'factory/request-791-v1: lead t1cf is live (working, "request 791 build").',
  );
});
