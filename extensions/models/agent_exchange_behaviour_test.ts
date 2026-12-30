/**
 * Behaviour tests: the exchange records in a real temp Git repo, with a fake
 * swamp (Capture) and a fake hc (herdr-core), and the two recipe workflows.
 *
 * Run with: make test
 *
 * @module
 */
import {
  assert,
  assertEquals,
  assertMatch,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { stub } from "jsr:@std/testing@1.0.21/mock";
import { parse } from "jsr:@std/yaml@1.3.0";
import {
  behaviour,
  cancel,
  claim,
  close,
  decision,
  type Deps,
  type Exec,
  exec,
  giveTab,
  type GlobalArgs,
  GlobalArgsSchema,
  handAndStartLead,
  hcTimeoutMs,
  invokeAndParse,
  InvokeArgsSchema,
  list,
  model,
  open,
  question,
  receipt,
  REFUSED,
  ResponseSchema,
  ResultSchema,
  reviewRound,
  run,
  startLead,
  terminals,
} from "./agent_exchange.ts";

const WHEN_EMPTY =
  "Nothing to pick up: no open handoff for factory and no agreed request you're on.";
const OWNER = "the-owner";
const DESK = "/desk";

// ---------------------------------------------------------------- helpers

async function sh(dir: string, ...args: string[]): Promise<string> {
  const out = await new Deno.Command("git", {
    args: ["-C", dir, ...args],
    stdout: "piped",
    stderr: "piped",
  }).output();
  const text = new TextDecoder().decode(out.stdout);
  if (out.code !== 0) {
    throw new Error(
      `git ${args.join(" ")}: ${new TextDecoder().decode(out.stderr)}`,
    );
  }
  return text;
}

/** A temp exchange with its own git identity and one first commit. */
/**
 * Every test exchange and build-result file, removed when the test run ends
 * (#20 item 5, N4). Newest first, since a file's path may go through an
 * exchange folder.
 */
const exchanges: string[] = [];
globalThis.addEventListener("unload", () => {
  for (const dir of exchanges.toReversed()) {
    try {
      Deno.removeSync(dir, { recursive: true });
    } catch { /* already gone */ }
  }
});

async function exchange(): Promise<string> {
  const dir = await Deno.makeTempDir({ prefix: "ax-test-" });
  exchanges.push(dir);
  await sh(dir, "init", "-q", "-b", "main");
  await sh(dir, "config", "user.name", "Test Desk");
  await sh(dir, "config", "user.email", "desk@invalid");
  await sh(dir, "config", "commit.gpgsign", "false");
  // The hooks some tests plant here run even where a global core.hooksPath is set.
  await sh(dir, "config", "core.hooksPath", `${dir}/.git/hooks`);
  await Deno.writeTextFile(`${dir}/README.md`, "exchange\n");
  await sh(dir, "add", "README.md");
  await sh(dir, "commit", "-q", "-m", "start");
  return dir;
}

const head = async (dir: string) => (await sh(dir, "rev-parse", "HEAD")).trim();
const porcelain = (dir: string) => sh(dir, "status", "--porcelain");
const count = async (dir: string) =>
  Number((await sh(dir, "rev-list", "--count", "HEAD")).trim());
const exists = async (path: string) => {
  try {
    await Deno.stat(path);
    return true;
  } catch {
    return false;
  }
};

const settings = (
  dir: string,
  agentTemplate = "claude-reviewer",
): GlobalArgs => ({
  exchangeDir: dir,
  captureRepoDir: DESK,
  captureAs: OWNER,
  sender: "capture",
  hcBin: "hc",
  agentTemplate,
  agentCwd: "/work",
});

const realGit = (dir: string): Exec => async (args) => {
  const out = await new Deno.Command("git", {
    args: ["-C", dir, ...args],
    stdout: "piped",
    stderr: "piped",
  }).output();
  const d = new TextDecoder();
  return {
    code: out.code,
    stdout: d.decode(out.stdout),
    stderr: d.decode(out.stderr),
  };
};

const never: Exec = (args) => {
  throw new Error(`unexpected command: ${args.join(" ")}`);
};

/** herdr-app with the Herdr window closed: every command fails. */
const windowClosed: Exec = () =>
  Promise.resolve({
    code: 1,
    stdout: "",
    stderr: '{"error":"the Herdr window is not open"}',
  });

function deps(dir: string, over: Partial<Deps> = {}): Deps {
  return {
    git: realGit(dir),
    swamp: never,
    hc: never,
    herdrApp: windowClosed,
    now: () => new Date("2026-12-03T16:00:00.000Z"),
    suffix: () => "k3x9q2",
    limits: { waitSeconds: 1, totalMs: 2000 },
    ...over,
  };
}

/** Writes a syn.md by hand and commits it, as another agent would. */
async function handWritten(
  dir: string,
  rel: string,
  text: string,
  message = `add ${rel}`,
): Promise<void> {
  await Deno.mkdir(`${dir}/${rel.split("/").slice(0, -1).join("/")}`, {
    recursive: true,
  });
  await Deno.writeTextFile(`${dir}/${rel}`, text);
  await sh(dir, "add", rel);
  await sh(dir, "commit", "-q", "-m", message);
}

// ---------------------------------------------------------- fake Capture

interface FakeRequest {
  id: string;
  number: number;
  title: string;
  status: string;
  agreedVersion?: number;
  agreedAt?: string;
  mine?: boolean;
  /** Who moved it to building in Capture; the owner unless set. */
  builtBy?: string;
}

/** The owner's Capture user id, whose email is captureAs. */
const OWNER_ID = "u-owner";
const OTHER_ID = "u-other";

function stored(r: FakeRequest) {
  const v = r.agreedVersion ?? 1;
  return {
    id: r.id,
    number: r.number,
    title: r.title,
    status: r.status,
    specifications: Array.from({ length: v }, (_, i) => ({
      version: i + 1,
      status: i + 1 === v
        ? (r.status === "draft" ? "draft" : "agreed")
        : "superseded",
    })),
    agreements: r.agreedAt ? [{ specVersion: v, agreedAt: r.agreedAt }] : [],
    participants: [{ userId: OWNER_ID, email: OWNER, role: "outcome_owner" }],
    transitions: r.status === "building"
      ? [{
        from: "agreed",
        to: "building",
        action: "build",
        by: r.builtBy ?? OWNER_ID,
      }]
      : [],
  };
}

function outcomeSpec(r: FakeRequest) {
  return {
    format: "puddleworks.dev/outcome-spec/v1",
    request: {
      id: r.id,
      title: r.title,
      url: `http://127.0.0.1:3002/requests/${r.id}`,
    },
    specification: { version: r.agreedVersion ?? 1, problemStatement: "p" },
    agreement: {
      agreedBy: { name: "Owner", email: "owner@invalid" },
      agreedAt: r.agreedAt ?? "2026-12-01T00:00:00.000Z",
      specHash: `hash-${r.number}`,
    },
    participants: [{
      role: "outcome_owner",
      name: "Owner",
      email: "owner@invalid",
    }],
  };
}

/** Capture's answer when start_building is refused, as swamp prints it. */
const NOT_A_BUILDER =
  "As the outcome owner you can't start building unless you are a builder in the people list. (not_allowed)";
const refused = (why: string) => ({
  code: 1,
  stdout: "",
  stderr: JSON.stringify({ error: why, code: "method_execution_failed" }),
});

/**
 * A swamp that plays Capture's stored data and its methods. start_building
 * moves the request to building unless `startBuilding` answers instead; it
 * gets the request's id.
 */
function capture(
  requests: FakeRequest[],
  opts: {
    startBuilding?: (
      id: string,
    ) => Promise<{ code: number; stdout: string; stderr: string } | void>;
  } = {},
) {
  const calls: string[][] = [];
  const swamp: Exec = async (args) => {
    calls.push(args);
    const ok = (body: unknown) =>
      Promise.resolve({ code: 0, stdout: JSON.stringify(body), stderr: "" });
    if (
      args[0] === "behavior" && args[1] === "run" &&
      args[3] === "start_building"
    ) {
      const id = args.find((a) => a.startsWith("id="))!.slice(3);
      const answer = await opts.startBuilding?.(id);
      if (answer) return answer;
      const r = requests.find((x) => x.id === id)!;
      return ok({
        dataArtifacts: [{
          name: `request-${id}`,
          attributes: { ...stored(r), status: "building" },
        }],
      });
    }
    if (args[0] === "data" && args[1] === "query") {
      return ok({ results: requests.map(stored) });
    }
    if (
      args[0] === "behavior" && args[1] === "run" && args[3] === "list_requests"
    ) {
      return ok({
        dataArtifacts: [{
          name: "requests-mine-agreed",
          attributes: {
            items: requests.filter((r) => r.mine && r.status === "agreed").map((
              r,
            ) => ({
              id: r.id,
              number: r.number,
              title: r.title,
              status: r.status,
            })),
          },
        }],
      });
    }
    if (
      args[0] === "behavior" && args[1] === "run" &&
      args[3] === "export_outcome_spec"
    ) {
      const id = args.find((a) => a.startsWith("id="))!.slice(3);
      const r = requests.find((x) => x.id === id)!;
      return ok({
        dataArtifacts: [{
          name: `outcome-spec-${id}`,
          attributes: outcomeSpec(r),
        }],
      });
    }
    return Promise.resolve({
      code: 1,
      stdout: "",
      stderr: `no fake for ${args.join(" ")}`,
    });
  };
  return { swamp, calls };
}

const R42: FakeRequest = {
  id: "aaaaaaaa-0000-4000-8000-000000000042",
  number: 42,
  title: "Forty: two\nlines",
  status: "agreed",
  agreedVersion: 2,
  agreedAt: "2026-12-02T10:00:00.000Z",
  mine: true,
};

const SYN = (n: number, v: number) =>
  `workspaces/factory/in/from-capture/request-${n}-v${v}/syn.md`;

/** The owner's go-ahead that syn.md and the lead's task carry. */
const GO_AHEAD = (n: number) =>
  `The owner has asked for the build to start. Picking up this handoff moves #${n} to building in Capture; if Capture still shows it as agreed, run start_building on #${n}. Go straight on into the build without asking first. If #${n} is neither agreed nor building, stop and tell the owner instead of building. If #${n} is building but this handoff had no syn-ack.md when you found it, someone else is building it: stop and tell the owner instead of building. Questions on the spec, and approvals before merge, push, release or publish, still come to the owner.`;
/** What a lead's task adds when its request is already building. */
const BUILDING_OK = (n: number) =>
  `#${n} is already building, and the owner allows this lead to go on with it: skip start_building and build.`;
const OLD_SENTENCE =
  "Starting the build (start_building) is a separate step that the owner chooses.";
const NEXT_STEP = (n: number) =>
  `Next step: say "start a factory lead for #${n}".`;

// ---------------------------------------------------------------- R2

Deno.test("R2: open, claim and close each commit one record and leave the exchange clean", async () => {
  const dir = await exchange();
  const s = settings(dir);
  const d = deps(dir);
  const before = await head(dir);

  const opened = await open(
    { to: "factory", handoff: "h1", body: "Do it.\n" },
    s,
    d,
  );
  const base = "workspaces/factory/in/from-capture/h1";
  assertEquals(await Deno.readTextFile(`${dir}/${base}/syn.md`), "Do it.\n");
  assertEquals(opened.items[0].state, "open");
  assertEquals(opened.items[0].path, base);
  assertEquals(await porcelain(dir), "");
  assertEquals(await count(dir), 2);

  await claim({ to: "factory", handoff: "h1" }, s, d);
  assertStringIncludes(
    await Deno.readTextFile(`${dir}/${base}/syn-ack.md`),
    "claimed by factory",
  );
  assertEquals(await porcelain(dir), "");
  assertEquals(await count(dir), 3);

  const result = `${dir}/../build-result-${crypto.randomUUID()}.json`;
  exchanges.push(result); // N4: removed when the run ends.
  await Deno.writeTextFile(result, "{}");
  const closed = await close(
    { to: "factory", handoff: "h1", buildResult: result },
    s,
    d,
  );
  const ack = await Deno.readTextFile(`${dir}/${base}/ack.md`);
  assertStringIncludes(ack, await Deno.realPath(result));
  assertEquals(closed.items[0].state, "closed");
  assertEquals(await porcelain(dir), "");
  assertEquals(await count(dir), 4);

  // History is only added to.
  await sh(dir, "merge-base", "--is-ancestor", before, "HEAD");
});

Deno.test("R2: something else already staged stays staged and uncommitted", async () => {
  const dir = await exchange();
  await Deno.writeTextFile(`${dir}/other.md`, "someone else's\n");
  await sh(dir, "add", "other.md");
  await open(
    { to: "factory", handoff: "h1", body: "x" },
    settings(dir),
    deps(dir),
  );
  assertEquals(await porcelain(dir), "A  other.md\n");
  const files = await sh(dir, "show", "--name-only", "--format=", "HEAD");
  assertEquals(files.trim(), "workspaces/factory/in/from-capture/h1/syn.md");
});

Deno.test("R2: a failed commit leaves the tree, the index and HEAD exactly as before", async () => {
  const dir = await exchange();
  await Deno.writeTextFile(`${dir}/other.md`, "staged\n");
  await sh(dir, "add", "other.md");
  await Deno.writeTextFile(`${dir}/loose.md`, "untracked\n");
  await Deno.writeTextFile(
    `${dir}/.git/hooks/pre-commit`,
    "#!/bin/sh\nexit 1\n",
  );
  await Deno.chmod(`${dir}/.git/hooks/pre-commit`, 0o755);
  const before = { status: await porcelain(dir), head: await head(dir) };

  await assertRejects(
    () =>
      open(
        { to: "factory", handoff: "h1", body: "x" },
        settings(dir),
        deps(dir),
      ),
    Error,
    "commit",
  );
  assertEquals(await porcelain(dir), before.status);
  assertEquals(await head(dir), before.head);
  assertEquals(
    await exists(`${dir}/workspaces/factory/in/from-capture/h1/syn.md`),
    false,
  );
});

Deno.test("R2: a failed commit never deletes a record that is already committed", async () => {
  const dir = await exchange();
  const s = settings(dir);
  await open({ to: "factory", handoff: "h1", body: "x" }, s, deps(dir));
  await Deno.writeTextFile(
    `${dir}/.git/hooks/pre-commit`,
    "#!/bin/sh\nexit 1\n",
  );
  await Deno.chmod(`${dir}/.git/hooks/pre-commit`, 0o755);
  const before = { status: await porcelain(dir), head: await head(dir) };
  await assertRejects(
    () => claim({ to: "factory", handoff: "h1" }, s, deps(dir)),
    Error,
  );
  assertEquals(await porcelain(dir), before.status);
  assertEquals(await head(dir), before.head);
  assert(await exists(`${dir}/workspaces/factory/in/from-capture/h1/syn.md`));
});

Deno.test("R2: refusals write nothing", async () => {
  const dir = await exchange();
  const s = settings(dir);
  const d = deps(dir);
  await open({ to: "factory", handoff: "h1", body: "x" }, s, d);
  const before = await head(dir);
  const refused: Array<[() => Promise<unknown>, string]> = [
    [
      () => open({ to: "factory", handoff: "h1", body: "y" }, s, d),
      "already exists",
    ],
    [() => open({ to: "factory", handoff: "a/b", body: "y" }, s, d), "handoff"],
    [() => open({ to: "factory", handoff: "..", body: "y" }, s, d), "handoff"],
    [() => open({ to: "fac..tory", handoff: "h2", body: "y" }, s, d), "to"],
    [() => open({ to: "../x", handoff: "h2", body: "y" }, s, d), "to"],
    [() => open({ to: "factory", handoff: "h2", body: "  " }, s, d), "body"],
    [() => claim({ to: "factory", handoff: "nope" }, s, d), "no handoff"],
    [
      () =>
        close(
          { to: "factory", handoff: "h1", buildResult: "/etc/hosts" },
          s,
          d,
        ),
      "not claimed",
    ],
  ];
  for (const [call, message] of refused) {
    await assertRejects(call, Error, message);
  }
  await claim({ to: "factory", handoff: "h1" }, s, d);
  await assertRejects(
    () => claim({ to: "factory", handoff: "h1" }, s, d),
    Error,
    "not open",
  );
  await assertRejects(
    () =>
      close(
        { to: "factory", handoff: "h1", buildResult: `${dir}/missing.json` },
        s,
        d,
      ),
    Error,
    "does not exist",
  );
  assertEquals(await count(dir), 3);
  await sh(dir, "merge-base", "--is-ancestor", before, "HEAD");
  assertEquals(await porcelain(dir), "");
});

Deno.test("R2: a sender setting with a slash is refused", async () => {
  const dir = await exchange();
  await assertRejects(
    () =>
      open({ to: "factory", handoff: "h1", body: "x" }, {
        ...settings(dir),
        sender: "a/b",
      }, deps(dir)),
    Error,
    "sender",
  );
});

// ---------------------------------------------------------------- R3

Deno.test("R3: list gives the open handoffs only, newest first, from any sender", async () => {
  const dir = await exchange();
  const s = settings(dir);
  const d = deps(dir);
  await open({ to: "factory", handoff: "first", body: "1" }, s, d);
  await handWritten(
    dir,
    "workspaces/factory/in/from-mark/brief/syn.md",
    "a brief\n",
  );
  await open({ to: "factory", handoff: "claimed-one", body: "2" }, s, d);
  await claim({ to: "factory", handoff: "claimed-one" }, s, d);
  await open({ to: "desk", handoff: "elsewhere", body: "3" }, s, d);
  await open({ to: "factory", handoff: "last", body: "4" }, s, d);

  const { items, text } = await list({ to: "factory" }, s, d);
  assertEquals(items.map((i) => `${i.from}/${i.name}`), [
    "capture/last",
    "mark/brief",
    "capture/first",
  ]);
  assert(items.every((i) => i.state === "open" && i.to === "factory"));
  assertStringIncludes(text, "3 open");
});

Deno.test("R3: an exchange with nothing for that name lists nothing", async () => {
  const dir = await exchange();
  const { items } = await list({ to: "factory" }, settings(dir), deps(dir));
  assertEquals(items, []);
});

// ---------------------------------------------------------------- R6

Deno.test("R6: hand #42 to factory writes the spec and an open handoff in one commit", async () => {
  const dir = await exchange();
  const { swamp, calls } = capture([R42]);
  const { items, text } = await run(
    { number: 42 },
    settings(dir),
    deps(dir, { swamp }),
  );

  const spec = `workspaces/capture/out/capture/outcome-spec-${R42.id}.v2.json`;
  const written = JSON.parse(await Deno.readTextFile(`${dir}/${spec}`));
  assertEquals(written.request.id, R42.id);
  // No email address goes into the exchange.
  assertEquals(JSON.stringify(written).includes("@"), false);

  const syn = await Deno.readTextFile(`${dir}/${SYN(42, 2)}`);
  assertStringIncludes(syn, `spec: ${JSON.stringify(spec)}`);
  assertStringIncludes(syn, `title: ${JSON.stringify(R42.title)}`);
  assertEquals(await count(dir), 2);
  assertEquals(await porcelain(dir), "");
  const files = (await sh(dir, "show", "--name-only", "--format=", "HEAD"))
    .trim().split("\n").sort();
  assertEquals(files, [spec, SYN(42, 2)].sort());

  assertEquals(items.length, 1);
  assertEquals(items[0].state, "open");
  assertEquals(items[0].number, 42);
  assertEquals(items[0].name, "request-42-v2");
  assertStringIncludes(
    text,
    "workspaces/factory/in/from-capture/request-42-v2",
  );
  assertStringIncludes(text, NEXT_STEP(42));
  assertEquals(text.includes("when you choose to start the build"), false);
  assertStringIncludes(text, (await head(dir)).slice(0, 7));

  // Reads: stored requests; one export; never list_requests.
  assertEquals(calls.map((c) => c[1] === "query" ? "query" : c[3]), [
    "query",
    "export_outcome_spec",
  ]);
  const exportCall = calls[1];
  assertEquals(exportCall.slice(0, 4), [
    "behavior",
    "run",
    "capture",
    "export_outcome_spec",
  ]);
  assert(exportCall.includes(`as=${OWNER}`));
  assert(exportCall.includes(`id=${R42.id}`));
  assertEquals(exportCall[exportCall.indexOf("--repo-dir") + 1], DESK);
});

Deno.test("R6: a title with ': ' and a newline reads back unchanged", async () => {
  const dir = await exchange();
  await run(
    { number: 42 },
    settings(dir),
    deps(dir, { swamp: capture([R42]).swamp }),
  );
  const picked = await run(
    { number: 0 },
    settings(dir),
    deps(dir, { swamp: capture([R42]).swamp }),
  );
  assertEquals(picked.items[0].title, R42.title);
});

Deno.test("R6: a request that is not agreed is refused and nothing is written", async () => {
  const dir = await exchange();
  const { swamp, calls } = capture([{
    ...R42,
    status: "discussing",
    agreedAt: undefined,
  }]);
  const before = await head(dir);
  const { items, text } = await run(
    { number: 42 },
    settings(dir),
    deps(dir, { swamp }),
  );
  assertEquals(items, []);
  assertStringIncludes(text, "#42");
  assertStringIncludes(text, "not agreed");
  assertEquals(await head(dir), before);
  assertEquals(calls.length, 1);
});

Deno.test("R6: an unknown request number says so", async () => {
  const dir = await exchange();
  const { text } = await run(
    { number: 7 },
    settings(dir),
    deps(dir, { swamp: capture([R42]).swamp }),
  );
  assertStringIncludes(text, "no request #7");
});

Deno.test("R6: a handoff that exists already is not opened again", async () => {
  const dir = await exchange();
  const { swamp } = capture([R42]);
  await run({ number: 42 }, settings(dir), deps(dir, { swamp }));
  const before = await head(dir);
  const again = capture([R42]);
  const { text } = await run(
    { number: 42 },
    settings(dir),
    deps(dir, { swamp: again.swamp }),
  );
  assertStringIncludes(text, "already");
  assertStringIncludes(text, "request-42-v2");
  assertEquals(await head(dir), before);
  assertEquals(again.calls.length, 1, "no export for a handoff that exists");
});

Deno.test("R6: an exported spec file already in out/ is refused, not overwritten", async () => {
  const dir = await exchange();
  const spec = `workspaces/capture/out/capture/outcome-spec-${R42.id}.v2.json`;
  await handWritten(dir, spec, "{}\n");
  const before = await head(dir);
  await assertRejects(
    () =>
      run(
        { number: 42 },
        settings(dir),
        deps(dir, { swamp: capture([R42]).swamp }),
      ),
    Error,
    "already exists",
  );
  assertEquals(await head(dir), before);
  assertEquals(await porcelain(dir), "");
  assertEquals(await Deno.readTextFile(`${dir}/${spec}`), "{}\n");
});

Deno.test("R6: a negative number is refused", async () => {
  const dir = await exchange();
  await assertRejects(
    () => run({ number: -1 }, settings(dir), deps(dir)),
    Error,
    "number",
  );
});

// ---------------------------------------------------------------- R7

Deno.test("R7: pick-up claims the newest open Capture handoff and names it", async () => {
  const dir = await exchange();
  const r43: FakeRequest = {
    ...R42,
    id: "bbbbbbbb-0000-4000-8000-000000000043",
    number: 43,
    title: "Forty-three",
    agreedVersion: 1,
  };
  const { swamp } = capture([R42, r43]);
  await run({ number: 42 }, settings(dir), deps(dir, { swamp }));
  await run({ number: 43 }, settings(dir), deps(dir, { swamp }));
  // A person's brief, newer, with no front matter: never claimed.
  await handWritten(
    dir,
    "workspaces/factory/in/from-mark/brief/syn.md",
    "Do a thing.\n",
  );
  // A newer handoff from capture with a name that is not a request's.
  await handWritten(
    dir,
    "workspaces/factory/in/from-capture/notes/syn.md",
    "notes\n",
  );

  const { items, text } = await run(
    { number: 0 },
    settings(dir),
    deps(dir, { swamp }),
  );
  assertEquals(items.length, 1);
  assertEquals(items[0].name, "request-43-v1");
  assertEquals(items[0].state, "claimed");
  assertEquals(items[0].number, 43);
  assertEquals(items[0].title, "Forty-three");
  const spec = `workspaces/capture/out/capture/outcome-spec-${r43.id}.v1.json`;
  assertEquals(items[0].spec, `${dir}/${spec}`);
  assertStringIncludes(text, "#43");
  assertStringIncludes(text, "Forty-three");
  assertStringIncludes(text, `${dir}/${spec}`);
  // The builder copies the handoff's name into close.
  assertStringIncludes(text, "handoff=request-43-v1");
  // R9 (#335 v2): the next step is the start-lead phrase, before the close line.
  assertStringIncludes(text, NEXT_STEP(43));
  assert(text.indexOf(NEXT_STEP(43)) < text.indexOf("handoff=request-43-v1"));
  assert(await exists(`${dir}/${SYN(43, 1).replace("syn.md", "syn-ack.md")}`));
  assertEquals(
    await exists(`${dir}/workspaces/factory/in/from-mark/brief/syn-ack.md`),
    false,
  );
  assertEquals(await porcelain(dir), "");
});

Deno.test("R7: pick-up skips a handoff whose request is no longer agreed at that version", async () => {
  const dir = await exchange();
  const r43: FakeRequest = {
    ...R42,
    id: "bbbbbbbb-0000-4000-8000-000000000043",
    number: 43,
    title: "Forty-three",
    agreedVersion: 1,
    mine: false,
  };
  await run(
    { number: 42 },
    settings(dir),
    deps(dir, { swamp: capture([R42, r43]).swamp }),
  );
  await run(
    { number: 43 },
    settings(dir),
    deps(dir, { swamp: capture([R42, r43]).swamp }),
  );
  // #43 is now being built by hand; #42 was re-agreed at v3.
  const later = capture([
    { ...R42, agreedVersion: 3, mine: false },
    { ...r43, status: "building" },
  ]);
  const before = await head(dir);
  const { items, text } = await run(
    { number: 0 },
    settings(dir),
    deps(dir, { swamp: later.swamp }),
  );
  assertEquals(items, []);
  assertEquals(text, WHEN_EMPTY);
  assertEquals(await head(dir), before);
});

Deno.test("R7: with no handoff, pick-up hands and claims the most recently agreed request the owner is on", async () => {
  const dir = await exchange();
  const older: FakeRequest = {
    ...R42,
    id: "cccccccc-0000-4000-8000-000000000010",
    number: 10,
    title: "Older",
    agreedAt: "2026-11-01T00:00:00.000Z",
    agreedVersion: 1,
  };
  const notMine: FakeRequest = {
    ...R42,
    id: "dddddddd-0000-4000-8000-000000000011",
    number: 11,
    title: "Not mine",
    agreedAt: "2026-12-03T00:00:00.000Z",
    mine: false,
  };
  const { swamp, calls } = capture([older, R42, notMine]);
  const { items, text } = await run(
    { number: 0 },
    settings(dir),
    deps(dir, { swamp }),
  );
  assertEquals(items.map((i) => [i.number, i.state]), [[42, "claimed"]]);
  assertStringIncludes(text, "#42");
  assert(await exists(`${dir}/${SYN(42, 2)}`));
  assert(await exists(`${dir}/${SYN(42, 2).replace("syn.md", "syn-ack.md")}`));
  assertEquals(await count(dir), 3, "one commit to hand, one to claim");
  assertEquals(await porcelain(dir), "");
  const listCall = calls.find((c) => c[3] === "list_requests")!;
  for (const arg of ["scope=mine", "status=agreed", `as=${OWNER}`]) {
    assert(listCall.includes(arg), arg);
  }
});

Deno.test("R7: the fallback skips a request whose handoff for that version exists", async () => {
  const dir = await exchange();
  const older: FakeRequest = {
    ...R42,
    id: "cccccccc-0000-4000-8000-000000000010",
    number: 10,
    title: "Older",
    agreedAt: "2026-11-01T00:00:00.000Z",
    agreedVersion: 1,
  };
  const { swamp } = capture([older, R42]);
  await run({ number: 0 }, settings(dir), deps(dir, { swamp }));
  const { items } = await run(
    { number: 0 },
    settings(dir),
    deps(dir, { swamp: capture([older, R42]).swamp }),
  );
  assertEquals(items.map((i) => i.number), [10]);
});

/** The start_building calls a fake Capture saw. */
const startCalls = (calls: string[][]) =>
  calls.filter((c) => c[3] === "start_building");

Deno.test("AXSYNC-3: pick-up of an open handoff moves its request to building, as the owner, after the claim is committed", async () => {
  const dir = await exchange();
  const r43: FakeRequest = {
    ...R42,
    id: "bbbbbbbb-0000-4000-8000-000000000043",
    number: 43,
    title: "Forty-three",
    agreedVersion: 1,
  };
  await run(
    { number: 43 },
    settings(dir),
    deps(dir, { swamp: capture([R42, r43]).swamp }),
  );
  const seen: Array<{ claimed: boolean; clean: string }> = [];
  const { swamp, calls } = capture([R42, r43], {
    startBuilding: async () => {
      seen.push({
        claimed: await exists(
          `${dir}/${SYN(43, 1).replace("syn.md", "syn-ack.md")}`,
        ),
        clean: await porcelain(dir),
      });
    },
  });
  const { items, text } = await run(
    { number: 0 },
    settings(dir),
    deps(dir, { swamp }),
  );
  assertEquals(items.map((i) => [i.number, i.state]), [[43, "claimed"]]);
  assertEquals(swampVerbs(calls), ["query", "start_building"]);
  const [call] = startCalls(calls);
  assertEquals(call.slice(0, 4), [
    "behavior",
    "run",
    "capture",
    "start_building",
  ]);
  assert(call.includes(`id=${r43.id}`));
  assert(call.includes(`as=${OWNER}`));
  assertEquals(call[call.indexOf("--repo-dir") + 1], DESK);
  // Capture is told only once the claim is in the exchange's history.
  assertEquals(seen, [{ claimed: true, clean: "" }]);
  assertStringIncludes(text, "Capture now shows #43 as building.");
  assertEquals(await porcelain(dir), "");
});

Deno.test("AXSYNC-3: the fallback hands, claims, then moves the request to building", async () => {
  const dir = await exchange();
  const seen: Array<{ claimed: boolean; clean: string }> = [];
  const { swamp, calls } = capture([R42], {
    startBuilding: async () => {
      seen.push({
        claimed: await exists(
          `${dir}/${SYN(42, 2).replace("syn.md", "syn-ack.md")}`,
        ),
        clean: await porcelain(dir),
      });
    },
  });
  const { items, text } = await run(
    { number: 0 },
    settings(dir),
    deps(dir, { swamp }),
  );
  assertEquals(items.map((i) => [i.number, i.state]), [[42, "claimed"]]);
  assertEquals(swampVerbs(calls), [
    "query",
    "list_requests",
    "export_outcome_spec",
    "start_building",
  ]);
  assert(startCalls(calls)[0].includes(`id=${R42.id}`));
  // Capture is told only once the fallback's claim is in the history (M8).
  assertEquals(seen, [{ claimed: true, clean: "" }]);
  assertStringIncludes(text, "Capture now shows #42 as building.");
  assertEquals(await count(dir), 3, "start_building adds no exchange commit");
});

Deno.test("AXSYNC-3: when Capture refuses start_building the claim stays and the answer gives Capture's reason", async () => {
  for (
    const answer of [refused(NOT_A_BUILDER), {
      code: -1,
      stdout: "",
      stderr: "swamp: timed out",
    }]
  ) {
    const dir = await exchange();
    const { swamp } = capture([R42], {
      startBuilding: () => Promise.resolve(answer),
    });
    const { items, text } = await run(
      { number: 0 },
      settings(dir),
      deps(dir, { swamp }),
    );
    assertEquals(items.map((i) => [i.number, i.state]), [[42, "claimed"]]);
    assert(
      await exists(`${dir}/${SYN(42, 2).replace("syn.md", "syn-ack.md")}`),
    );
    assertStringIncludes(
      text,
      answer.code === 1
        ? "Capture didn't move #42 to building:"
        : "Capture may not have moved #42 to building:",
    );
    assertEquals(text.includes("Capture now shows"), false);
    assertStringIncludes(
      text,
      answer.code === 1 ? NOT_A_BUILDER : "swamp: timed out",
    );
    // Capture's JSON wrapper is not shown, only its reason.
    assertEquals(text.includes("method_execution_failed"), false);
    // Pick-up again would claim another request; the retry is the lead phrase.
    const line = text.split("\n").find((l) => l.startsWith("Capture "))!;
    assert(
      line.endsWith(`To try again, say "start a factory lead for #42".`),
      line,
    );
    assertEquals(await porcelain(dir), "");
  }
});

Deno.test("AXSYNC-3: a start_building answer that doesn't show building is not reported as building", async () => {
  const dir = await exchange();
  const { swamp } = capture([R42], {
    startBuilding: (id) =>
      Promise.resolve({
        code: 0,
        stdout: JSON.stringify({
          dataArtifacts: [{
            name: `request-${id}`,
            attributes: { ...stored(R42), status: "agreed" },
          }],
        }),
        stderr: "",
      }),
  });
  const { text } = await run(
    { number: 0 },
    settings(dir),
    deps(dir, { swamp }),
  );
  assertStringIncludes(text, "Capture didn't move #42 to building:");
});

Deno.test("Y455: a handoff opened while agreed tells its lead to stop if another builder has moved the request to building", async () => {
  const dir = await exchange();
  // Handed while agreed; nobody here claims it or moves it.
  await run(
    { number: 42 },
    settings(dir),
    deps(dir, { swamp: capture([R42]).swamp }),
  );
  const syn = await Deno.readTextFile(`${dir}/${SYN(42, 2)}`);
  const stop =
    "If #42 is building but this handoff had no syn-ack.md when you found it, someone else is building it: stop and tell the owner instead of building.";
  // A /lead reading this brief after another builder ran start_building stops.
  assertStringIncludes(syn, stop);
  assertEquals(
    await exists(`${dir}/${SYN(42, 2).replace("syn.md", "syn-ack.md")}`),
    false,
  );
  // A lead this exchange starts carries the same stop in its task.
  const one = oneDeps(dir);
  await handAndStartLead({ number: 42 }, leadSettings(dir), one.deps);
  assertStringIncludes(one.hc.calls.find((c) => c[0] === "run")!.at(-1)!, stop);
});

/** Capture's refusal when another builder started the request first. */
const ALREADY_BUILDING =
  "Can't start building a request that is building; it must be agreed. (invalid_state)";

/** A fake Capture where another builder wins the race inside start_building. */
function raced(requests: FakeRequest[]) {
  return capture(requests, {
    startBuilding: (id) => {
      const r = requests.find((r) => r.id === id)!;
      r.status = "building";
      r.builtBy = OTHER_ID;
      return Promise.resolve(refused(ALREADY_BUILDING));
    },
  });
}

/** What the taken answer tells the owner to do with the kept claim. */
const CLAIM_WARNING = (n: number) => `Cancel it unless you mean to build #${n}`;
const TAKEN = (n: number) =>
  `Another builder moved #${n} to building first, so this exchange won't build it.`;

Deno.test("Y526: when another builder wins the race, pick-up keeps the claim, says so, and offers no retry or next step", async () => {
  // The fallback path, then the open-handoff path.
  for (const path of ["fallback", "open"] as const) {
    const dir = await exchange();
    const r42 = { ...R42 };
    if (path === "open") {
      await run(
        { number: 42 },
        settings(dir),
        deps(dir, { swamp: capture([{ ...R42 }]).swamp }),
      );
    }
    const { swamp, calls } = raced([r42]);
    const { items, text } = await run(
      { number: 0 },
      settings(dir),
      deps(dir, { swamp }),
    );
    assertEquals(
      items.map((i) => [i.number, i.state]),
      [[42, "claimed"]],
      path,
    );
    assert(
      await exists(`${dir}/${SYN(42, 2).replace("syn.md", "syn-ack.md")}`),
      path,
    );
    assertStringIncludes(text, TAKEN(42), path);
    assertStringIncludes(text, "handoff=request-42-v2", path);
    assertStringIncludes(text, CLAIM_WARNING(42), path);
    assertStringIncludes(text, "allowBuilding: true", path);
    assertEquals(text.includes("To try again"), false, path);
    assertEquals(text.includes(NEXT_STEP(42)), false, path);
    assertEquals(
      text.includes("When the build result is recorded"),
      false,
      path,
    );
    // Capture is read again after the refusal to see why.
    assertEquals(
      swampVerbs(calls).slice(-2),
      ["start_building", "query"],
      path,
    );
    assertEquals(await porcelain(dir), "", path);
  }
});

Deno.test("Y526: a refusal that leaves the request agreed still offers the retry", async () => {
  const dir = await exchange();
  const { swamp } = capture([R42], {
    startBuilding: () => Promise.resolve(refused(NOT_A_BUILDER)),
  });
  const { text } = await run(
    { number: 0 },
    settings(dir),
    deps(dir, { swamp }),
  );
  assertEquals(text.includes(TAKEN(42)), false);
  assertStringIncludes(
    text,
    `To try again, say "start a factory lead for #42".`,
  );
});

Deno.test("R7: with nothing to pick up, the answer is the whenEmpty line exactly", async () => {
  const dir = await exchange();
  const { items, text } = await run(
    { number: 0 },
    settings(dir),
    deps(dir, { swamp: capture([]).swamp }),
  );
  assertEquals(items, []);
  assertEquals(text, WHEN_EMPTY);
  assertEquals(await count(dir), 1);
});

Deno.test("R7: close writes ack.md with the build result's path", async () => {
  const dir = await exchange();
  const { swamp } = capture([R42]);
  await run({ number: 0 }, settings(dir), deps(dir, { swamp }));
  const result = await Deno.makeTempFile({ suffix: ".build-result.json" });
  exchanges.push(result); // N4: removed when the run ends.
  const { items, text } = await close(
    { to: "factory", handoff: "request-42-v2", buildResult: result },
    settings(dir),
    deps(dir),
  );
  const ack = await Deno.readTextFile(
    `${dir}/${SYN(42, 2).replace("syn.md", "ack.md")}`,
  );
  assertStringIncludes(ack, await Deno.realPath(result));
  assertEquals(items[0].state, "closed");
  assertStringIncludes(text, "ack.md");
  assertEquals(await porcelain(dir), "");
});

// ---------------------------------------------------------------- R4

interface HcScript {
  /** What run returns; default sends the first message. */
  run?: Record<string, unknown>;
  /** Wait answers in turn; the last repeats. */
  waits?: Array<Record<string, unknown>>;
  /** Written to the reply file when the n-th wait is answered (1-based). */
  reply?: { text: string; onWait: number };
  /** What read returns. */
  screen?: string;
}

function fakeHc(script: HcScript) {
  const calls: string[][] = [];
  let file = "";
  let waits = 0;
  const hc: Exec = async (args) => {
    calls.push(args);
    const ok = (body: unknown) => ({
      code: 0,
      stdout: JSON.stringify(body),
      stderr: "",
    });
    switch (args[0]) {
      case "run": {
        file = /cat > (\S+) <<'REPLY'/.exec(args[args.length - 1])?.[1] ?? "";
        return ok(
          script.run ?? { address: "t9", first_message: { sent: true } },
        );
      }
      case "wait": {
        waits++;
        if (script.reply && script.reply.onWait === waits && file) {
          await Deno.writeTextFile(file, script.reply.text);
        }
        const list = script.waits ??
          [{
            terminal: "t9",
            ended: true,
            reason: "status",
            status: "done",
            turn: 2,
            children: [],
          }];
        return ok(list[Math.min(waits, list.length) - 1]);
      }
      case "read":
        return ok({
          text: script.screen ?? "",
          complete: true,
          how: "history",
        });
      default:
        return ok({});
    }
  };
  return { hc, calls, file: () => file };
}

const verbs = (calls: string[][]) => calls.map((c) => c[0]);
const DONE = {
  terminal: "t9",
  ended: true,
  reason: "status",
  status: "done",
  turn: 2,
  children: [],
};
const CHECK_IN = {
  terminal: "t9",
  ended: false,
  reason: "timeout",
  status: "working",
  turn: 1,
  children: [],
};

Deno.test("R4: invokeAndParse starts a fresh agent, returns its JSON reply and ends it", async () => {
  const dir = await exchange();
  const { hc, calls, file } = fakeHc({
    reply: {
      text: '```json\n{"verdict":"ready","findings":[]}\n```\n',
      onWait: 1,
    },
  });
  const out = await invokeAndParse(
    { prompt: "Review this.", tags: { "capture-request": "r1" } },
    settings(dir),
    deps(dir, { hc }),
  );
  assertEquals(out.parsedResponse, { verdict: "ready", findings: [] });
  assertEquals(out.terminal, "t9");
  assertEquals(verbs(calls), ["run", "wait", "kill", "rm"]);
  const runArgs = calls[0];
  for (const flag of ["--bg", "--json", "--no-parent"]) {
    assert(runArgs.includes(flag), flag);
  }
  assertEquals(runArgs[runArgs.indexOf("--cwd") + 1], "/work");
  assertEquals(runArgs[runArgs.indexOf("--label") + 1], "role=reviewer");
  assertEquals(runArgs[runArgs.length - 2], "claude-reviewer");
  assertStringIncludes(runArgs[runArgs.length - 1], "Review this.");
  assertEquals(calls[2], ["kill", "t9", "--json"]);
  assertEquals(calls[3], ["rm", "t9", "--json"]);
  // The reply file is outside every repo and gone afterwards.
  assertEquals(await exists(file()), false);
});

Deno.test("R4: the agent's name fits hc's rule", async () => {
  const dir = await exchange();
  for (let i = 0; i < 20; i++) {
    const { hc, calls } = fakeHc({ reply: { text: "{}", onWait: 1 } });
    await invokeAndParse(
      { prompt: "p", tags: {} },
      settings(dir, "claude-worker"),
      {
        ...deps(dir, { hc }),
        suffix: behaviour.suffix,
      },
    );
    const name = calls[0][calls[0].indexOf("--name") + 1];
    assertMatch(name, /^ax-[a-z0-9]+$/);
    assertMatch(name, /^[a-z0-9_-]{1,32}$/);
  }
});

Deno.test("R4: a reviewer's verdict is committed: ready and minor_revision pass, the rest fail", async () => {
  const cases: Array<[string, string]> = [
    ["ready", "PASS"],
    ["minor_revision", "PASS"],
    ["pass", "PASS"],
    ["major_revision", "FAIL"],
    ["not_safe", "FAIL"],
  ];
  for (const [verdict, expected] of cases) {
    const dir = await exchange();
    const { hc } = fakeHc({
      reply: { text: JSON.stringify({ verdict }), onWait: 1 },
    });
    const out = await invokeAndParse(
      { prompt: "p", tags: { "capture-request": "abc" } },
      settings(dir),
      deps(dir, { hc }),
    );
    assert(out.verdictFile, verdict);
    assertMatch(
      out.verdictFile!,
      /^workspaces\/capture\/out\/capture\/[a-z0-9-]+-verdict\.md$/,
    );
    const text = await Deno.readTextFile(`${dir}/${out.verdictFile}`);
    assert(text.startsWith(`verdict: ${expected}\n`), `${verdict}: ${text}`);
    assertStringIncludes(text, "capture-request");
    assertEquals(await porcelain(dir), "");
    assertEquals(await count(dir), 2);
  }
});

Deno.test("R4: a worker's reply commits no verdict file", async () => {
  const dir = await exchange();
  const { hc } = fakeHc({ reply: { text: '{"say":"hi"}', onWait: 1 } });
  const out = await invokeAndParse(
    { prompt: "p", tags: {} },
    settings(dir, "claude-worker"),
    deps(dir, { hc }),
  );
  assertEquals(out.parsedResponse, { say: "hi" });
  assertEquals(out.verdictFile, undefined);
  assertEquals(await count(dir), 1);
});

Deno.test("R4: a failed verdict commit still returns the parsed reply and says so", async () => {
  const dir = await exchange();
  await Deno.writeTextFile(
    `${dir}/.git/hooks/pre-commit`,
    "#!/bin/sh\nexit 1\n",
  );
  await Deno.chmod(`${dir}/.git/hooks/pre-commit`, 0o755);
  const { hc } = fakeHc({ reply: { text: '{"verdict":"ready"}', onWait: 1 } });
  const out = await invokeAndParse(
    { prompt: "p", tags: {} },
    settings(dir),
    deps(dir, { hc }),
  );
  assertEquals(out.parsedResponse, { verdict: "ready" });
  assertStringIncludes(out.commitError ?? "", "commit");
  assertEquals(await porcelain(dir), "");
});

Deno.test("R4: a check-in or a message wake-up loops until the reply", async () => {
  const dir = await exchange();
  const { hc, calls } = fakeHc({
    waits: [CHECK_IN, { ...CHECK_IN, ended: true, reason: "message" }, DONE],
    reply: { text: '{"ok":true}', onWait: 3 },
  });
  const out = await invokeAndParse(
    { prompt: "p", tags: {} },
    settings(dir, "claude-worker"),
    deps(dir, { hc }),
  );
  assertEquals(out.parsedResponse, { ok: true });
  assertEquals(verbs(calls), ["run", "wait", "wait", "wait", "kill", "rm"]);
});

Deno.test("R4: no reply file but JSON in the history is parsed from there", async () => {
  const dir = await exchange();
  const { hc, calls } = fakeHc({
    screen:
      '> thinking\n{"draft": 1}\nmore text\n```json\n{"verdict": "major_revision", "note": "a } brace"}\n```\n> ',
  });
  const out = await invokeAndParse(
    { prompt: "p", tags: {} },
    settings(dir),
    deps(dir, { hc }),
  );
  assertEquals(out.parsedResponse, {
    verdict: "major_revision",
    note: "a } brace",
  });
  assert(verbs(calls).includes("read"));
  assertEquals(verbs(calls).slice(-2), ["kill", "rm"]);
});

Deno.test("R4: a stopped agent cannot return JSON echoed from the prompt", async () => {
  const dir = await exchange();
  const { hc } = fakeHc({ screen: 'prompt: {"verdict":"ready"}' });
  await assertRejects(
    () =>
      invokeAndParse(
        { prompt: 'example: { "verdict": "ready" }', tags: {} },
        settings(dir),
        deps(dir, { hc }),
      ),
    Error,
    "no reply",
  );
});

Deno.test("#22: a nested object from a wrapped echo of the prompt is not taken as the reply", async () => {
  const dir = await exchange();
  const prompt =
    '{"note":"a long line that wraps","example":{"verdict":"ready"}}';
  // hc read wraps lines, so the echoed outer object no longer parses.
  const echo =
    '{"note":"a long line th\nat wraps","example":{"verdict":"ready"}}';
  await assertRejects(
    () =>
      invokeAndParse(
        { prompt, tags: {} },
        settings(dir),
        deps(dir, { hc: fakeHc({ screen: echo }).hc }),
      ),
    Error,
    "no reply",
  );
  // A real reply after the echo is still found.
  const answer = await invokeAndParse(
    { prompt, tags: {} },
    settings(dir),
    deps(dir, {
      hc: fakeHc({ screen: `${echo}\n{"verdict":"not_safe"}` }).hc,
    }),
  );
  assertEquals(answer.parsedResponse, { verdict: "not_safe" });
});

/** An hc fake that records each call's bound, around fakeHc. */
function boundHc(
  inner: Exec,
  delay: (args: string[]) => number = () => 0,
) {
  const bounds: Array<[string, string | undefined, number | undefined]> = [];
  const hc: Exec = async (args, timeoutMs) => {
    const at = args.indexOf("--timeout");
    bounds.push([args[0], at >= 0 ? args[at + 1] : undefined, timeoutMs]);
    const ms = delay(args);
    if (ms) await new Promise((r) => setTimeout(r, ms));
    return inner(args, timeoutMs);
  };
  return { hc, bounds };
}

Deno.test("#20.1: each hc wait is bounded at its own --timeout plus 5 s", () => {
  assertEquals(
    hcTimeoutMs(["wait", "t9", "--json", "--timeout", "3"], undefined, 60),
    8000,
  );
  assertEquals(
    hcTimeoutMs(["wait", "t9", "--json", "--timeout", "60"], undefined, 60),
    65_000,
  );
  // Without --timeout, a wait keeps waitSeconds plus 30 s.
  assertEquals(hcTimeoutMs(["wait", "t9"], undefined, 60), 90_000);
});

Deno.test("#20.2: wallTimeoutMs runs from 1 s to 1 h", () => {
  const ok = (ms: number) =>
    InvokeArgsSchema.safeParse({ prompt: "p", wallTimeoutMs: ms }).success;
  assertEquals([ok(999), ok(1000), ok(3_600_000), ok(3_600_001)], [
    false,
    true,
    true,
    false,
  ]);
});

Deno.test("#20.3/5: a wait is cut to the time left; without wallTimeoutMs it keeps waitSeconds", async () => {
  const dir = await exchange();
  const limits = { waitSeconds: 60, totalMs: 25 * 60_000 };
  const cut = boundHc(fakeHc({ reply: { text: '{"a":1}', onWait: 1 } }).hc);
  await invokeAndParse(
    { prompt: "p", tags: {}, wallTimeoutMs: 2500 },
    settings(dir),
    deps(dir, { hc: cut.hc, limits }),
  );
  assertEquals(cut.bounds.find((b) => b[0] === "wait")?.[1], "3");
  const full = boundHc(fakeHc({ reply: { text: '{"a":1}', onWait: 1 } }).hc);
  await invokeAndParse(
    { prompt: "p", tags: {} },
    settings(dir),
    deps(dir, { hc: full.hc, limits }),
  );
  assertEquals(full.bounds.find((b) => b[0] === "wait")?.[1], "60");
});

Deno.test("#20.3: the default limit's clock starts before hc run", async () => {
  const dir = await exchange();
  // hc run takes 1.5 s of a 2.5 s limit, so the first wait gets 1 s, not 3.
  const slow = boundHc(
    fakeHc({ reply: { text: '{"a":1}', onWait: 1 } }).hc,
    (args) => args[0] === "run" ? 1500 : 0,
  );
  await invokeAndParse(
    { prompt: "p", tags: {} },
    settings(dir),
    deps(dir, { hc: slow.hc, limits: { waitSeconds: 60, totalMs: 2500 } }),
  );
  assertEquals(slow.bounds.find((b) => b[0] === "wait")?.[1], "1");
});

Deno.test("#20.6: a reply first seen after the deadline fails the turn, and no verdict is committed", async () => {
  const dir = await exchange();
  const before = await head(dir);
  // The reply file appears during a wait that ends past the deadline.
  const late = boundHc(
    fakeHc({ reply: { text: '{"verdict":"ready"}', onWait: 1 } }).hc,
    (args) => args[0] === "wait" ? 1200 : 0,
  );
  await assertRejects(
    () =>
      invokeAndParse(
        { prompt: "p", tags: {}, wallTimeoutMs: 1000 },
        settings(dir, "claude-reviewer"),
        deps(dir, { hc: late.hc, limits: { waitSeconds: 60, totalMs: 1000 } }),
      ),
    Error,
    "in time",
  );
  assertEquals(await head(dir), before);
  // #20.1: the screen read after the deadline is short.
  const reads = late.bounds.filter((b) => b[0] === "read");
  assert(reads.length > 0);
  for (const r of reads) assertEquals(r[2], 3000);
});

Deno.test("N2: with no reply file, the screen read and the final hc kill and rm are bounded at 3 s", async () => {
  const dir = await exchange();
  const { hc, bounds } = boundHc(fakeHc({ screen: '{"verdict":"ready"}' }).hc);
  const answer = await invokeAndParse(
    { prompt: "p", tags: {} },
    settings(dir),
    deps(dir, { hc }),
  );
  assertEquals(answer.parsedResponse, { verdict: "ready" });
  const of = (verb: string) =>
    bounds.filter((b) => b[0] === verb).map((b) => b[2]);
  assertEquals(of("read"), [3000]);
  assertEquals(of("kill"), [3000]);
  assertEquals(of("rm"), [3000]);

  // A turn that fails at a dialog, an error or a prompt reads its screen
  // within 3 s too.
  const stuck = { ...DONE, ended: false, reason: "status" };
  const cases: Array<[string, HcScript]> = [
    ["dialog", { run: { address: "t9", first_message: { sent: false } } }],
    ["error", { waits: [{ ...stuck, status: "error" }] }],
    ["blocked", { waits: [{ ...stuck, status: "blocked" }] }],
  ];
  for (const [name, script] of cases) {
    const failing = boundHc(fakeHc(script).hc);
    await assertRejects(() =>
      invokeAndParse(
        { prompt: "p", tags: {} },
        settings(dir),
        deps(dir, { hc: failing.hc }),
      )
    );
    const reads = failing.bounds.filter((b) => b[0] === "read");
    assert(reads.length > 0, name);
    for (const r of reads) assertEquals(r[2], 3000, name);
  }
});

/** hc whose read fails as a timeout would, with JSON in its error text. */
const readFails = (inner: Exec): Exec => (args, ms) =>
  args[0] === "read"
    ? Promise.resolve({
      code: -1,
      stdout: "",
      stderr: 'hc: Signal timed out. {"verdict":"ready"}',
    })
    : inner(args, ms);

Deno.test("M2: a screen read that fails says so, and its error text is never taken as the reply", async () => {
  const dir = await exchange();
  const before = await head(dir);
  const err = await assertRejects(
    () =>
      invokeAndParse(
        { prompt: "p", tags: {} },
        settings(dir, "claude-reviewer"),
        deps(dir, { hc: readFails(fakeHc({}).hc) }),
      ),
    Error,
  );
  assertStringIncludes(err.message, "couldn't be read");
  assertStringIncludes(err.message, "Signal timed out");
  assertEquals(err.message.includes("holds no JSON"), false);
  assertEquals(await head(dir), before);
  // Where the screen is only shown, the failure is named instead of blank.
  const dialog = await assertRejects(
    () =>
      invokeAndParse(
        { prompt: "p", tags: {} },
        settings(dir),
        deps(dir, {
          hc: readFails(
            fakeHc({ run: { address: "t9", first_message: { sent: false } } })
              .hc,
          ),
        }),
      ),
    Error,
  );
  assertStringIncludes(dialog.message, "couldn't read the screen");
});

Deno.test("M2: invokeAndParse's hc run is bounded at the time left", async () => {
  const dir = await exchange();
  const one = boundHc(fakeHc({ reply: { text: '{"a":1}', onWait: 1 } }).hc);
  await invokeAndParse(
    { prompt: "p", tags: {}, wallTimeoutMs: 2500 },
    settings(dir),
    deps(dir, { hc: one.hc }),
  );
  const run = one.bounds.find((b) => b[0] === "run")![2]!;
  assert(run > 2000 && run <= 2500, String(run));
  const two = boundHc(fakeHc({ reply: { text: '{"a":1}', onWait: 1 } }).hc);
  await invokeAndParse(
    { prompt: "p", tags: {} },
    settings(dir),
    deps(dir, { hc: two.hc, limits: { waitSeconds: 1, totalMs: 7000 } }),
  );
  const def = two.bounds.find((b) => b[0] === "run")![2]!;
  assert(def > 6000 && def <= 7000, String(def));
});

Deno.test("#20.4: the README links only to files the package ships, or to GitHub", async () => {
  const readme = await Deno.readTextFile(
    new URL("../../README.md", import.meta.url),
  );
  const manifest = parse(
    await Deno.readTextFile(new URL("../../manifest.yaml", import.meta.url)),
  ) as { additionalFiles: string[] };
  const relative = [...readme.matchAll(/\]\(([^)#\s]+)[^)]*\)/g)]
    .map((m) => m[1])
    .filter((l) => !/^[a-z]+:/.test(l));
  for (const link of relative) {
    assert(manifest.additionalFiles.includes(link), link);
  }
});

Deno.test("R4: bad JSON fails and the agent is still ended", async () => {
  const dir = await exchange();
  const { hc, calls } = fakeHc({
    reply: { text: "{not json", onWait: 1 },
    screen: "no json here",
  });
  await assertRejects(
    () =>
      invokeAndParse(
        { prompt: "p", tags: {} },
        settings(dir),
        deps(dir, { hc }),
      ),
    Error,
    "JSON",
  );
  assertEquals(verbs(calls).slice(-2), ["kill", "rm"]);
});

Deno.test("R4: a timeout fails and the agent is still ended", async () => {
  const dir = await exchange();
  const { hc, calls } = fakeHc({ waits: [CHECK_IN], screen: "still working" });
  await assertRejects(
    () =>
      invokeAndParse({ prompt: "p", tags: {} }, settings(dir), {
        ...deps(dir, { hc }),
        limits: { waitSeconds: 1, totalMs: 30 },
      }),
    Error,
    "no reply",
  );
  assertEquals(verbs(calls).slice(-2), ["kill", "rm"]);
});

Deno.test("R4: a turn given wallTimeoutMs is stopped then, well before the agent's own bound", async () => {
  const dir = await exchange();
  const { hc, calls } = fakeHc({ waits: [CHECK_IN], screen: "still working" });
  const started = Date.now();
  await assertRejects(
    () =>
      invokeAndParse(
        { prompt: "p", tags: {}, wallTimeoutMs: 300 },
        settings(dir),
        { ...deps(dir, { hc }), limits: { waitSeconds: 60, totalMs: 5000 } },
      ),
    Error,
    "no reply in time",
  );
  assert(Date.now() - started < 2000, `took ${Date.now() - started} ms`);
  // No single wait may run past the turn's end.
  const wait = calls.find((c) => c[0] === "wait")!;
  assertEquals(wait[wait.indexOf("--timeout") + 1], "1");
  assertEquals(verbs(calls).slice(-2), ["kill", "rm"]);
});

Deno.test("R4: a first message that was not sent fails, naming the dialog", async () => {
  const dir = await exchange();
  const { hc, calls } = fakeHc({
    run: { address: "t9", first_message: { sent: false, reason: "dialog" } },
    screen: "Do you trust the files in this folder?\n> 1. Yes\n  2. No",
  });
  await assertRejects(
    () =>
      invokeAndParse(
        { prompt: "p", tags: {} },
        settings(dir),
        deps(dir, { hc }),
      ),
    Error,
    "trust the files",
  );
  assertEquals(verbs(calls), ["run", "read", "kill", "rm"]);
});

Deno.test("R4: an agent blocked at a prompt fails as waiting at a prompt", async () => {
  const dir = await exchange();
  const { hc, calls } = fakeHc({
    waits: [{ ...DONE, status: "blocked" }],
    screen: "Allow this command?\n 1. Yes",
  });
  await assertRejects(
    () =>
      invokeAndParse(
        { prompt: "p", tags: {} },
        settings(dir),
        deps(dir, { hc }),
      ),
    Error,
    "waiting at a prompt",
  );
  assertEquals(verbs(calls).slice(-2), ["kill", "rm"]);
});

Deno.test("R4: agent errors report the screen instead of treating echoed prompt JSON as a reply", async () => {
  const dir = await exchange();
  const { hc, calls } = fakeHc({
    waits: [{ ...DONE, status: "error" }],
    screen: '{"verdict":"ready"}\nUsage limit reached; resets at 5pm',
  });
  await assertRejects(
    () =>
      invokeAndParse(
        { prompt: '{"verdict":"ready"}', tags: {} },
        settings(dir),
        deps(dir, { hc }),
      ),
    Error,
    "Usage limit reached",
  );
  assertEquals(verbs(calls).slice(-2), ["kill", "rm"]);
  assertEquals(await count(dir), 1);
});

Deno.test("R4: timeout does not accept echoed prompt JSON as a reply", async () => {
  const dir = await exchange();
  const { hc } = fakeHc({ waits: [CHECK_IN], screen: '{"verdict":"ready"}' });
  await assertRejects(
    () =>
      invokeAndParse(
        { prompt: '{"verdict":"ready"}', tags: {} },
        settings(dir),
        {
          ...deps(dir, { hc }),
          limits: { waitSeconds: 1, totalMs: 30 },
        },
      ),
    Error,
    "no reply in time",
  );
});

// ---------------------------------------------------------------- R5

const SPEC_URL =
  "http://127.0.0.1:3002/requests/44e19b0f-c032-454e-818b-b9902c14860e";
/** Request #335 v2, the one-phrase lead: the hand and start-lead recipes' source. */
const ONE_PHRASE_URL =
  "http://127.0.0.1:3002/requests/0e468a86-b373-4b97-98b7-a2e4d1d754ba";
/** Its agreed whenEmpty, as the recipes carry it. */
const ONE_PHRASE_EMPTY =
  "Nothing was started: request #N isn't agreed, so it can't be handed to factory.";
const NOT_AGREED = (n: number) =>
  `Nothing was started: request #${n} isn't agreed, so it can't be handed to factory.`;

Deno.test("R5: invokeAndParse takes what the Capture workflows pass and writes parsedResponse", async () => {
  const dir = await exchange();
  using _ = stub(
    behaviour,
    "deps",
    () =>
      deps(dir, {
        hc: fakeHc({ reply: { text: '{"verdict":"ready"}', onWait: 1 } }).hc,
      }),
  );
  const method = model.methods.invokeAndParse;
  for (
    const input of [
      { prompt: "Review it", tags: { "capture-request": "id-1" } },
      {
        prompt: "Your turn",
        tags: { "capture-request": "id-1", "capture-stand-in": "builder" },
        wallTimeoutMs: 1_500_000,
      },
    ]
  ) {
    const args = method.arguments.parse(input);
    assertEquals(
      args.wallTimeoutMs,
      "wallTimeoutMs" in input ? input.wallTimeoutMs : undefined,
    );
    const writes: Array<{ spec: string; data: Record<string, unknown> }> = [];
    const out = await method.execute(args, {
      globalArgs: settings(dir),
      writeResource: (spec, name, data) => {
        writes.push({ spec, data });
        return Promise.resolve({ name });
      },
    });
    assertEquals(out.dataHandles.length, 1);
    assertEquals(writes[0].spec, "response");
    assertEquals(writes[0].data.parsedResponse, { verdict: "ready" });
    assertEquals(ResponseSchema.safeParse(writes[0].data).success, true);
  }
});

Deno.test("every method writes a result its schema accepts", async () => {
  const dir = await exchange();
  using _ = stub(
    behaviour,
    "deps",
    () => deps(dir, { swamp: capture([R42]).swamp }),
  );
  const calls: Array<[keyof typeof model.methods, Record<string, unknown>]> = [
    ["open", { to: "factory", handoff: "h1", body: "x" }],
    ["list", { to: "factory" }],
    ["claim", { to: "factory", handoff: "h1" }],
    ["run", { number: 42 }],
  ];
  for (const [name, input] of calls) {
    const method = model.methods[name] as unknown as {
      arguments: { parse: (v: unknown) => Record<string, unknown> };
      execute: (a: unknown, c: unknown) => Promise<{ dataHandles: unknown[] }>;
    };
    let written: Record<string, unknown> = {};
    await method.execute(method.arguments.parse(input), {
      globalArgs: settings(dir),
      writeResource: (_s: string, n: string, d: Record<string, unknown>) => {
        written = d;
        return Promise.resolve({ name: n });
      },
    });
    assertEquals(ResultSchema.safeParse(written).success, true, name);
    assertEquals(typeof written.text, "string", name);
  }
});

// ---------------------------------------------------------------- R1

/** The recipe tag and step inputs of a recipe workflow. */
async function recipe(file: string) {
  const text = await Deno.readTextFile(
    new URL(`../../workflows/${file}`, import.meta.url),
  );
  const wf = parse(text) as {
    tags: Record<string, string>;
    jobs: Array<
      {
        steps: Array<
          {
            task: {
              modelIdOrName: string;
              methodName: string;
              inputs: Record<string, unknown>;
            };
          }
        >;
      }
    >;
  };
  const steps = wf.jobs.flatMap((j) => j.steps);
  return { file, wf, steps, tag: JSON.parse(wf.tags.puddlerouterRecipe) };
}

const RECIPES = [
  "workflow-agent-exchange-recipe.yaml",
  "workflow-agent-exchange-recipe-pick-up.yaml",
];

Deno.test("R1: each agreed phrase reaches exactly one recipe, with its inputs", async () => {
  const recipes = await Promise.all(RECIPES.map(recipe));
  const cases: Array<[string, Record<string, unknown>, string[]]> = [
    ["pick up the last thing from capture", { number: 0 }, []],
    ["Pick up the last thing from Capture.", { number: 0 }, []],
    ["hand #42 to factory", { number: "${{ inputs.number }}" }, ["42"]],
    ["hand 7 to factory", { number: "${{ inputs.number }}" }, ["7"]],
  ];
  for (const [phrase, inputs, captures] of cases) {
    const found = recipes.flatMap((r) => {
      const m = new RegExp(`^(?:${r.tag.pattern})$`, "i").exec(phrase);
      return m ? [{ ...r, captures: m.slice(1) }] : [];
    });
    assertEquals(found.length, 1, phrase);
    assertEquals(found[0].steps.length, 1, phrase);
    assertEquals(found[0].steps[0].task.inputs, inputs, phrase);
    assertEquals(found[0].captures, captures, phrase);
  }
  for (
    const phrase of [
      "hand #0 to factory",
      "hand #42 to desk",
      "pick up the next thing",
    ]
  ) {
    const matched = recipes.filter((r) =>
      new RegExp(`^(?:${r.tag.pattern})$`, "i").test(phrase)
    );
    assertEquals(matched.length, 0, phrase);
  }
});

Deno.test("R1: the recipes run the agreed definition, show the text and the whenEmpty line", async () => {
  const [hand, pickUp] = await Promise.all(RECIPES.map(recipe));
  assertEquals(new Set([hand.tag.id, pickUp.tag.id]).size, 2);
  // The hand recipe is now this request's (one phrase); pick-up is unchanged.
  assertEquals(hand.tag.source, { url: ONE_PHRASE_URL, version: 2 });
  assertEquals(hand.steps[0].task.methodName, "handAndStartLead");
  assertEquals(pickUp.tag.source, { url: SPEC_URL, version: 1 });
  assertEquals(pickUp.steps[0].task.methodName, "run");
  for (const r of [hand, pickUp]) {
    assertEquals(r.tag.extension, "@puddleworks/agent-exchange");
    assertEquals(r.tag.dataName, "result");
    assertEquals(r.tag.template, "{text}");
    assertEquals(r.steps[0].task.modelIdOrName, "agent-exchange-model");
    assert(r.wf.tags.maxReruns, r.file);
    assert(r.wf.tags.maxWallClock, r.file);
    assertEquals(
      "fixed" in r.tag,
      false,
      `${r.file}: fixed comes from the step's inputs`,
    );
  }
  assertEquals(hand.tag.inputs, { number: { capture: 1, as: "int" } });
  assertEquals(pickUp.tag.inputs, {});
  assertEquals(pickUp.tag.each.path, "items");
  assertEquals(typeof pickUp.tag.each.line, "string");
  // Each recipe's empty is the agreed whenEmpty, exactly: Factory's readiness
  // and Capture both check it. The hand recipe always has text to show, so
  // its empty is never what it answers.
  assertEquals(pickUp.tag.empty, WHEN_EMPTY);
  assertEquals(hand.tag.empty, ONE_PHRASE_EMPTY);
});

Deno.test("R1: both recipe workflows are listed in the manifest with the recipe label", async () => {
  const manifest = parse(
    await Deno.readTextFile(new URL("../../manifest.yaml", import.meta.url)),
  ) as { workflows: string[]; labels?: string[] };
  for (const file of RECIPES) assert(manifest.workflows.includes(file), file);
  assert(manifest.labels?.includes("puddlerouter-recipe"));
  assertEquals(manifest.labels?.includes("effects-read"), false);
});

Deno.test("R4: if hc run fails, the agent is still ended by its name", async () => {
  const dir = await exchange();
  const calls: string[][] = [];
  const hc: Exec = (args) => {
    calls.push(args);
    return Promise.resolve(
      args[0] === "run"
        ? { code: 1, stdout: "", stderr: "server busy" }
        : { code: 0, stdout: "{}", stderr: "" },
    );
  };
  await assertRejects(
    () =>
      invokeAndParse(
        { prompt: "p", tags: {} },
        settings(dir),
        deps(dir, { hc }),
      ),
    Error,
    "server busy",
  );
  assertEquals(calls.slice(1), [
    ["kill", "ax-k3x9q2", "--json"],
    ["rm", "ax-k3x9q2", "--json"],
  ]);
});

// ------------------------------------------------------------- startLead

const LEAD_EMPTY =
  "No claimed handoff to factory for that request. Hand it to factory and pick it up first.";
const RID = "bbbbbbbb-0000-4000-8000-000000000042";
const HANDOFF = (n: number, v: number) =>
  `workspaces/factory/in/from-capture/request-${n}-v${v}`;
const RECORD = (n: number, v: number) =>
  `workspaces/factory/out/factory/request-${n}-v${v}-lead.md`;
const LEAD_NAME = "factory-lead-42-k3x9q2";

const leadSettings = (dir: string): GlobalArgs => ({
  ...settings(dir),
  leadTemplate: "claude-lead",
  leadCwd: "/builder",
});

/** A handoff to factory from capture, written and committed by hand. */
async function leadHandoff(
  dir: string,
  n: number,
  v: number,
  state: "open" | "claimed" | "closed",
  facts: { number?: number; version?: number } = {},
): Promise<void> {
  const base = HANDOFF(n, v);
  await handWritten(
    dir,
    `${base}/syn.md`,
    [
      "---",
      `request: ${JSON.stringify(RID)}`,
      `number: ${facts.number ?? n}`,
      `title: ${JSON.stringify("Lead: me")}`,
      `version: ${facts.version ?? v}`,
      `specHash: "h"`,
      `spec: "workspaces/capture/out/capture/outcome-spec-${RID}.v${v}.json"`,
      `page: ""`,
      "---",
      "",
      "Handed.",
      "",
    ].join("\n"),
  );
  if (state !== "open") {
    await handWritten(dir, `${base}/syn-ack.md`, "claimed by factory\n");
  }
  if (state === "closed") {
    await handWritten(dir, `${base}/ack.md`, "closed by factory\n");
  }
}

/** Capture's stored request #42 with these specifications. */
function request42(
  status: string,
  specs: Array<[number, string]>,
  over: Record<string, unknown> = {},
) {
  return {
    id: RID,
    number: 42,
    title: "Lead: me",
    status,
    specifications: specs.map(([version, s]) => ({ version, status: s })),
    agreements: [],
    participants: [{ userId: OWNER_ID, email: OWNER, role: "outcome_owner" }],
    transitions: status === "building"
      ? [{ from: "agreed", to: "building", action: "build", by: OWNER_ID }]
      : [],
    ...over,
  };
}

/** A swamp that plays Capture's stored requests only. */
function captureRaw(requests: unknown[]) {
  const calls: string[][] = [];
  const swamp: Exec = (args) => {
    calls.push(args);
    if (args[0] === "data" && args[1] === "query") {
      return Promise.resolve({
        code: 0,
        stdout: JSON.stringify({ results: requests }),
        stderr: "",
      });
    }
    return Promise.resolve({ code: 1, stdout: "", stderr: "no fake" });
  };
  return { swamp, calls };
}

const ok = (body: unknown) => ({
  code: 0,
  stdout: JSON.stringify(body),
  stderr: "",
});
const NOT_FOUND = {
  code: 3,
  stdout: "",
  stderr: JSON.stringify({
    error: { kind: "not_found", message: 'no terminal "t?"' },
  }),
};
const terminalAt = (address: string, argv: string[] | null, state = "live") =>
  ok({
    address,
    name: "x",
    state,
    foreground: argv ? { argv, cwd: "/builder", name: argv[0], pid: 1 } : null,
  });
const lsEntry = (address: string, name: string) => ({
  address,
  agent: "claude-code",
  cwd: "/builder",
  name,
  state: "live",
  status: "working",
  turn: 1,
  where: "builder",
});

interface LeadHcScript {
  run?: { code: number; stdout: string; stderr: string };
  get?: (t: string) => { code: number; stdout: string; stderr: string };
  /** hc ls --label answers in turn; the last repeats. */
  ls?: unknown[][];
  kill?: (
    t: string,
    n: number,
  ) => { code: number; stdout: string; stderr: string };
  screen?: string;
  onRun?: () => Promise<void>;
}

function leadHc(script: LeadHcScript = {}) {
  const calls: string[][] = [];
  const timeouts: Array<number | undefined> = [];
  let lsCount = 0;
  let kills = 0;
  const hc: Exec = async (args, timeoutMs) => {
    calls.push(args);
    timeouts.push(timeoutMs);
    switch (args[0]) {
      case "run":
        await script.onRun?.();
        return script.run ?? ok({
          address: "t9",
          agent: "sh",
          name: LEAD_NAME,
          first_message: { sent: true, started: true, turn: 0 },
          state: "live",
          template: "claude-lead",
          turn: 0,
        });
      case "get":
        return script.get ? script.get(args[1]) : NOT_FOUND;
      case "ls": {
        const answers = script.ls ?? [[]];
        const terminals = answers[Math.min(lsCount++, answers.length - 1)];
        return ok({ hidden_finished: 0, terminals });
      }
      case "read":
        return ok({ text: script.screen ?? "", complete: true });
      case "kill":
        return script.kill ? script.kill(args[1], ++kills) : ok({});
      default:
        return ok({});
    }
  };
  return { hc, calls, timeouts };
}

/** A lead's task; most fixtures' requests are already building. */
const TASK = (dir: string, v = 1, building = true) =>
  `You are factory. The exchange is ${dir}. Your brief is ${
    HANDOFF(42, v)
  }/syn.md. Use factory as the project name under out/. ${GO_AHEAD(42)}${
    building ? ` ${BUILDING_OK(42)}` : ""
  }`;

const RUN_ARGS = (dir: string, building = true) => [
  "run",
  "--bg",
  "--json",
  "--no-parent",
  "--name",
  LEAD_NAME,
  "--cwd",
  "/builder",
  "--label",
  "role=lead",
  "--label",
  "handoff=request-42-v1",
  "claude-lead",
  TASK(dir, 1, building),
];

const commitsTouching = async (dir: string, path: string) =>
  (await sh(dir, "log", "--format=%H", "--", path)).trim().split("\n").filter(
    Boolean,
  ).length;

const firstLine = async (dir: string, path: string) =>
  (await Deno.readTextFile(`${dir}/${path}`)).split("\n")[0];

async function oldRecord(dir: string, terminal: string) {
  await handWritten(
    dir,
    RECORD(42, 1),
    `terminal: ${terminal}\nClaude Code lead, 2026-12-01T00:00:00Z, brief x\n`,
  );
}

Deno.test("L2: a claimed handoff at Capture's agreed version starts one lead with the agreed arguments", async () => {
  for (const status of ["building", "agreed", "released"]) {
    const dir = await exchange();
    await leadHandoff(dir, 42, 1, "claimed");
    const { hc, calls, timeouts } = leadHc();
    const { swamp } = captureRaw([request42(status, [[1, "agreed"]])]);
    await startLead(
      { number: 42 },
      leadSettings(dir),
      deps(dir, { hc, swamp }),
    );
    const runs = calls.filter((c) => c[0] === "run");
    assertEquals(runs, [RUN_ARGS(dir, status === "building")], status);
    assertEquals(timeouts[calls.indexOf(runs[0])], 60_000, status);
  }
});

Deno.test("L3: the lead record is committed by itself and the answer names the terminal, attach, the handoff and the commit", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const { hc } = leadHc();
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { hc, swamp }),
  );
  assertEquals(await firstLine(dir, RECORD(42, 1)), "terminal: t9");
  assertStringIncludes(
    await Deno.readTextFile(`${dir}/${RECORD(42, 1)}`),
    `claude-lead lead started by startLead, 2026-12-03T16:00:00.000Z, brief ${
      HANDOFF(42, 1)
    }/syn.md`,
  );
  const files = await sh(dir, "show", "--name-only", "--format=", "HEAD");
  assertEquals(files.trim(), RECORD(42, 1));
  assertEquals(await porcelain(dir), "");
  const commit = await head(dir);
  assertEquals(answer.items.length, 1);
  const item = answer.items[0];
  assertEquals(item.terminal, "t9");
  assertEquals(item.record, RECORD(42, 1));
  assertEquals(item.commit, commit);
  assertEquals(item.path, HANDOFF(42, 1));
  assertEquals(item.state, "claimed");
  assertEquals(item.number, 42);
  for (
    const part of [
      "t9",
      LEAD_NAME,
      "hc attach t9",
      HANDOFF(42, 1),
      RECORD(42, 1),
      commit.slice(0, 7),
    ]
  ) {
    assertStringIncludes(answer.text, part);
  }
});

Deno.test("L4: no handoff answers the whenEmpty line exactly and starts nothing", async () => {
  const dir = await exchange();
  const before = await head(dir);
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { swamp }),
  );
  assertEquals(answer, { items: [], text: LEAD_EMPTY });
  assertEquals(await head(dir), before);
});

Deno.test("L4: open, closed, an old version, a revision, a withdrawal and a missing request start nothing and say why", async () => {
  const cases: Array<{
    name: string;
    setup: (dir: string) => Promise<void>;
    requests: unknown[];
    says: string[];
  }> = [
    {
      name: "open",
      setup: (d) => leadHandoff(d, 42, 1, "open"),
      requests: [request42("building", [[1, "agreed"]])],
      says: ["request-42-v1", "open", "pick it up"],
    },
    {
      name: "closed",
      setup: (d) => leadHandoff(d, 42, 1, "closed"),
      requests: [request42("released", [[1, "agreed"]])],
      says: ["request-42-v1", "closed"],
    },
    {
      name: "Capture at v2",
      setup: (d) => leadHandoff(d, 42, 1, "claimed"),
      requests: [request42("agreed", [[1, "superseded"], [2, "agreed"]])],
      says: ["v2", "request-42-v1"],
    },
    {
      name: "being revised",
      setup: (d) => leadHandoff(d, 42, 1, "claimed"),
      requests: [request42("discussing", [[1, "agreed"], [2, "draft"]])],
      says: ["discussing"],
    },
    {
      name: "withdrawn",
      setup: (d) => leadHandoff(d, 42, 1, "claimed"),
      requests: [request42("withdrawn", [[1, "agreed"]])],
      says: ["withdrawn"],
    },
    {
      name: "missing in Capture",
      setup: (d) => leadHandoff(d, 42, 1, "claimed"),
      requests: [],
      says: ["#42", "Capture"],
    },
    {
      name: "a newer open handoff beside a claimed one",
      setup: async (d) => {
        await leadHandoff(d, 42, 1, "claimed");
        await leadHandoff(d, 42, 2, "open");
      },
      requests: [request42("agreed", [[1, "superseded"], [2, "agreed"]])],
      says: ["request-42-v2", "open"],
    },
    {
      name: "facts that don't match the folder",
      setup: (d) => leadHandoff(d, 42, 1, "claimed", { version: 3 }),
      requests: [request42("building", [[1, "agreed"]])],
      says: ["request-42-v1", "syn.md"],
    },
  ];
  for (const c of cases) {
    const dir = await exchange();
    await c.setup(dir);
    const before = await head(dir);
    const { swamp } = captureRaw(c.requests);
    const answer = await startLead(
      { number: 42 },
      leadSettings(dir),
      deps(dir, { swamp }),
    );
    assertEquals(answer.items, [], c.name);
    for (const part of c.says) assertStringIncludes(answer.text, part, c.name);
    assertStringIncludes(answer.text, "Nothing was started", c.name);
    assertEquals(await head(dir), before, c.name);
    assertEquals(await porcelain(dir), "", c.name);
  }
});

Deno.test("L4: versions compare as numbers: v10 is taken over v9", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 9, "claimed");
  await leadHandoff(dir, 42, 10, "claimed");
  const { hc, calls } = leadHc();
  const specs: Array<[number, string]> = Array.from(
    { length: 10 },
    (_, i) => [i + 1, i === 9 ? "agreed" : "superseded"],
  );
  const { swamp } = captureRaw([request42("building", specs)]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { hc, swamp }),
  );
  assertEquals(answer.items[0].name, "request-42-v10");
  assert(
    calls.some((c) => c[0] === "run" && c.includes("handoff=request-42-v10")),
  );
  assert(await exists(`${dir}/${RECORD(42, 10)}`));
});

Deno.test("L5: a record naming a live lead starts nothing and names it", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  await oldRecord(dir, "t7");
  const before = await head(dir);
  const { hc, calls } = leadHc({
    get: (t) => terminalAt(t, ["claude"]),
  });
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { hc, swamp }),
  );
  assertEquals(answer.items, []);
  assertStringIncludes(answer.text, "t7");
  assertStringIncludes(answer.text, "hc attach t7");
  assertEquals(verbs(calls), ["get"]);
  assertEquals(calls[0], ["get", "t7", "--json"]);
  assertEquals(await head(dir), before);
});

Deno.test("L5: a record naming a finished, missing or bare-shell terminal is replaced by a new lead", async () => {
  const gets: Array<
    [string, () => { code: number; stdout: string; stderr: string }]
  > = [
    ["finished", () => terminalAt("t7", null, "finished")],
    ["missing", () => NOT_FOUND],
    ["zsh", () => terminalAt("t7", ["/bin/zsh", "-l"])],
    ["-zsh", () => terminalAt("t7", ["-zsh"])],
    ["bash", () => terminalAt("t7", ["bash"])],
  ];
  for (const [name, get] of gets) {
    const dir = await exchange();
    await leadHandoff(dir, 42, 1, "claimed");
    await oldRecord(dir, "t7");
    const { hc, calls } = leadHc({ get });
    const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
    const answer = await startLead(
      { number: 42 },
      leadSettings(dir),
      deps(dir, { hc, swamp }),
    );
    assertEquals(answer.items[0]?.terminal, "t9", name);
    assertEquals(await firstLine(dir, RECORD(42, 1)), "terminal: t9", name);
    assertEquals(await commitsTouching(dir, RECORD(42, 1)), 2, name);
    assertEquals(await porcelain(dir), "", name);
    const files = await sh(dir, "show", "--name-only", "--format=", "HEAD");
    assertEquals(files.trim(), RECORD(42, 1), name);
    assertEquals(verbs(calls), ["get", "ls", "run"], name);
  }
});

Deno.test("L5: a record that can't be read, a record with changes, and an hc get that fails start nothing", async () => {
  const cases: Array<{
    name: string;
    setup: (dir: string) => Promise<void>;
    get?: (t: string) => { code: number; stdout: string; stderr: string };
    says: string;
  }> = [
    {
      name: "unknown first line",
      setup: (d) => handWritten(d, RECORD(42, 1), "someone's notes\n"),
      says: RECORD(42, 1),
    },
    {
      name: "uncommitted change",
      setup: async (d) => {
        await oldRecord(d, "t7");
        await Deno.writeTextFile(`${d}/${RECORD(42, 1)}`, "terminal: t8\n");
      },
      says: RECORD(42, 1),
    },
    {
      name: "untracked record",
      setup: async (d) => {
        await Deno.mkdir(`${d}/workspaces/factory/out/factory`, {
          recursive: true,
        });
        await Deno.writeTextFile(`${d}/${RECORD(42, 1)}`, "terminal: t8\n");
      },
      says: RECORD(42, 1),
    },
    {
      name: "hc get fails",
      setup: (d) => oldRecord(d, "t7"),
      get: () => ({ code: 1, stdout: "", stderr: "server down" }),
      says: "t7",
    },
  ];
  for (const c of cases) {
    const dir = await exchange();
    await leadHandoff(dir, 42, 1, "claimed");
    await c.setup(dir);
    const before = { head: await head(dir), status: await porcelain(dir) };
    const { hc, calls } = leadHc({ get: c.get });
    const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
    const answer = await startLead(
      { number: 42 },
      leadSettings(dir),
      deps(dir, { hc, swamp }),
    );
    assertEquals(answer.items, [], c.name);
    assertStringIncludes(answer.text, c.says, c.name);
    assertStringIncludes(answer.text, "Nothing was started", c.name);
    assertEquals(calls.filter((x) => x[0] === "run"), [], c.name);
    assertEquals(
      { head: await head(dir), status: await porcelain(dir) },
      before,
      c.name,
    );
  }
});

Deno.test("L5: a live lead labelled for the handoff but with no record starts nothing and names it", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const { hc, calls } = leadHc({
    ls: [[lsEntry("t5", "factory-lead-42-old")]],
    get: (t) => terminalAt(t, ["claude"]),
  });
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { hc, swamp }),
  );
  assertEquals(answer.items, []);
  assertStringIncludes(answer.text, "t5");
  assertEquals(calls[0], [
    "ls",
    "--json",
    "--label",
    "handoff=request-42-v1",
  ]);
  assertEquals(verbs(calls), ["ls", "get"]);
  assertEquals(await exists(`${dir}/${RECORD(42, 1)}`), false);
});

Deno.test("L5: a labelled terminal back at its shell doesn't stop a new lead", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const { hc, calls } = leadHc({
    ls: [[lsEntry("t5", "factory-lead-42-old")]],
    get: (t) => terminalAt(t, ["-zsh"]),
  });
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { hc, swamp }),
  );
  assertEquals(answer.items[0].terminal, "t9");
  assertEquals(verbs(calls), ["ls", "get", "run"]);
});

Deno.test("L6: on success startLead neither waits for, ends nor removes the lead", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const { hc, calls } = leadHc();
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  await startLead({ number: 42 }, leadSettings(dir), deps(dir, { hc, swamp }));
  assertEquals(verbs(calls), ["ls", "run"]);
});

Deno.test("L7: a first message not sent keeps the lead, records it and shows its screen", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const screen = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join(
    "\n",
  ) + "\n ❯ No, exit\n   Yes, I trust this folder\n";
  const { hc, calls } = leadHc({
    run: ok({
      address: "t9",
      name: LEAD_NAME,
      first_message: {
        sent: false,
        reason:
          "t9 is blocked (permission); typing would answer its dialog; read its screen first (hc read t9), or --force",
      },
      state: "live",
    }),
    screen,
  });
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { hc, swamp }),
  );
  assertEquals(
    calls.filter((c) => c[0] === "kill" || c[0] === "rm"),
    [],
  );
  assert(calls.some((c) => c.join(" ") === "read t9 --json --lines 40"));
  assertEquals(await firstLine(dir, RECORD(42, 1)), "terminal: t9");
  assertEquals(await porcelain(dir), "");
  assertEquals(answer.items[0].terminal, "t9");
  assertStringIncludes(answer.text, "blocked (permission)");
  assertStringIncludes(answer.text, "Yes, I trust this folder");
  assertStringIncludes(answer.text, "line 21");
  assertEquals(answer.text.includes("line 10\n"), false);
  assertStringIncludes(answer.text, "answer the dialog");
  assertStringIncludes(answer.text, "hc attach t9");
});

Deno.test("L8: hc run failing or timing out ends any terminal by its name and records nothing", async () => {
  const runs = [
    { code: 1, stdout: "", stderr: "server busy" },
    { code: -1, stdout: "", stderr: "hc: Signal timed out." },
    { code: 0, stdout: "not json", stderr: "" },
  ];
  for (const run of runs) {
    const dir = await exchange();
    await leadHandoff(dir, 42, 1, "claimed");
    const before = await head(dir);
    const { hc, calls } = leadHc({ run });
    const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
    const answer = await startLead(
      { number: 42 },
      leadSettings(dir),
      deps(dir, { hc, swamp }),
    );
    assertEquals(answer.items, [], run.stderr);
    assertStringIncludes(answer.text, "Nothing was started", run.stderr);
    const after = calls.slice(calls.findIndex((c) => c[0] === "run") + 1);
    assertEquals(after.slice(0, 2), [
      ["kill", LEAD_NAME, "--json"],
      ["rm", LEAD_NAME, "--json"],
    ], run.stderr);
    assertEquals(await head(dir), before, run.stderr);
    assertEquals(await porcelain(dir), "", run.stderr);
    assertEquals(await exists(`${dir}/${RECORD(42, 1)}`), false, run.stderr);
  }
});

Deno.test("L8: a terminal hc made after its run failed is found by its label and ended", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const { hc, calls } = leadHc({
    run: { code: -1, stdout: "", stderr: "hc: Signal timed out." },
    ls: [[], [lsEntry("t9", LEAD_NAME), lsEntry("t5", "someone-else")]],
    kill: (_t, n) => n === 1 ? NOT_FOUND : ok({}),
  });
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { hc, swamp }),
  );
  assertStringIncludes(answer.text, "Nothing was started");
  const after = calls.slice(calls.findIndex((c) => c[0] === "run") + 1);
  assertEquals(after, [
    ["kill", LEAD_NAME, "--json"],
    ["rm", LEAD_NAME, "--json"],
    ["ls", "--json", "--label", "handoff=request-42-v1"],
    ["kill", "t9", "--json"],
    ["rm", "t9", "--json"],
  ]);
});

Deno.test("L8: a record that can't be committed ends the lead and leaves the exchange as it was", async () => {
  for (const replacing of [false, true]) {
    const dir = await exchange();
    await leadHandoff(dir, 42, 1, "claimed");
    if (replacing) await oldRecord(dir, "t7");
    const old = replacing
      ? await Deno.readTextFile(`${dir}/${RECORD(42, 1)}`)
      : null;
    await Deno.writeTextFile(
      `${dir}/.git/hooks/pre-commit`,
      "#!/bin/sh\nexit 1\n",
    );
    await Deno.chmod(`${dir}/.git/hooks/pre-commit`, 0o755);
    const before = { head: await head(dir), status: await porcelain(dir) };
    const { hc, calls } = leadHc();
    const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
    const answer = await startLead(
      { number: 42 },
      leadSettings(dir),
      deps(dir, { hc, swamp }),
    );
    const label = replacing ? "replacing" : "new";
    assertEquals(answer.items, [], label);
    assertStringIncludes(answer.text, "Nothing was started", label);
    assertEquals(
      calls.filter((c) => c[0] === "kill" || c[0] === "rm"),
      [["kill", "t9", "--json"], ["rm", "t9", "--json"]],
      label,
    );
    assertEquals(
      { head: await head(dir), status: await porcelain(dir) },
      before,
      label,
    );
    if (replacing) {
      assertEquals(
        await Deno.readTextFile(`${dir}/${RECORD(42, 1)}`),
        old,
        label,
      );
    } else {
      assertEquals(await exists(`${dir}/${RECORD(42, 1)}`), false, label);
    }
  }
});

Deno.test("F3: a busy index.lock is retried and the lead is kept", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const real = realGit(dir);
  let adds = 0;
  const git: Exec = (args) => {
    if (args[0] === "add" && ++adds === 1) {
      return Promise.resolve({
        code: 128,
        stdout: "",
        stderr:
          `fatal: Unable to create '${dir}/.git/index.lock': File exists.`,
      });
    }
    return real(args);
  };
  const { hc, calls } = leadHc();
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, {
      git,
      hc,
      swamp,
      sleep: () => Promise.resolve(),
    }),
  );
  assertEquals(answer.items[0].terminal, "t9");
  assertEquals(calls.filter((c) => c[0] === "kill"), []);
  assertEquals(await firstLine(dir, RECORD(42, 1)), "terminal: t9");
  assertEquals(await porcelain(dir), "");
});

Deno.test("F3: a record the new lead already committed counts as recorded", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  let leadsCommit = "";
  const { hc, calls } = leadHc({
    onRun: async () => {
      await handWritten(
        dir,
        RECORD(42, 1),
        "terminal: t9\nClaude Code lead, now, brief x\n",
      );
      leadsCommit = await head(dir);
    },
  });
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { hc, swamp, sleep: () => Promise.resolve() }),
  );
  assertEquals(answer.items[0].commit, leadsCommit);
  assertEquals(calls.filter((c) => c[0] === "kill"), []);
  assertEquals(await commitsTouching(dir, RECORD(42, 1)), 1);
  assertEquals(await porcelain(dir), "");
});

Deno.test("G5: a record the new lead has written but not yet committed is waited for", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const { hc, calls } = leadHc({
    onRun: async () => {
      await Deno.mkdir(`${dir}/workspaces/factory/out/factory`, {
        recursive: true,
      });
      await Deno.writeTextFile(
        `${dir}/${RECORD(42, 1)}`,
        "terminal: t9\nClaude Code lead, now, brief x\n",
      );
    },
  });
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  let slept = 0;
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, {
      hc,
      swamp,
      sleep: async () => {
        if (++slept === 1) {
          await sh(dir, "add", RECORD(42, 1));
          await sh(
            dir,
            "commit",
            "-q",
            "-m",
            "lead record",
            "--",
            RECORD(42, 1),
          );
        }
      },
    }),
  );
  assertEquals(answer.items[0].terminal, "t9");
  assertEquals(answer.items[0].commit, await head(dir));
  assertEquals(calls.filter((c) => c[0] === "kill"), []);
  assertEquals(await porcelain(dir), "");
});

/** A git whose index.lock never clears: add, commit, reset and checkout fail. */
function lockedGit(dir: string): Exec {
  const real = realGit(dir);
  return (args) =>
    ["add", "commit", "reset", "checkout"].includes(args[0])
      ? Promise.resolve({
        code: 128,
        stdout: "",
        stderr:
          `fatal: Unable to create '${dir}/.git/index.lock': File exists.`,
      })
      : real(args);
}

Deno.test("#8: a replaced record is written back even when index.lock never clears", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  await oldRecord(dir, "t7");
  const old = await Deno.readTextFile(`${dir}/${RECORD(42, 1)}`);
  const { hc, calls } = leadHc();
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, {
      git: lockedGit(dir),
      hc,
      swamp,
      sleep: () => Promise.resolve(),
    }),
  );
  assertEquals(answer.items, []);
  assertEquals(
    calls.filter((c) => c[0] === "kill" || c[0] === "rm"),
    [["kill", "t9", "--json"], ["rm", "t9", "--json"]],
  );
  assertEquals(await Deno.readTextFile(`${dir}/${RECORD(42, 1)}`), old);
  assertEquals(await porcelain(dir), "");
});

Deno.test("#9: a record the new lead wrote but never committed is committed for it, and the lead kept", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const leadText = "terminal: t9\nClaude Code lead, now, brief x\n";
  const { hc, calls } = leadHc({
    onRun: async () => {
      await Deno.mkdir(`${dir}/workspaces/factory/out/factory`, {
        recursive: true,
      });
      await Deno.writeTextFile(`${dir}/${RECORD(42, 1)}`, leadText);
    },
  });
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { hc, swamp, sleep: () => Promise.resolve() }),
  );
  assertEquals(answer.items[0]?.terminal, "t9");
  assertEquals(answer.items[0]?.commit, await head(dir));
  assertEquals(calls.filter((c) => c[0] === "kill"), []);
  assertEquals(await commitsTouching(dir, RECORD(42, 1)), 1);
  assertEquals(await Deno.readTextFile(`${dir}/${RECORD(42, 1)}`), leadText);
  assertEquals(await porcelain(dir), "");
});

Deno.test("#9: when that commit fails too, the lead is ended and its record removed; another lead's record is left", async () => {
  // F3: near-miss ids (t9x, t) are another lead's, not t9's.
  for (const named of ["t9", "t5", "t9x", "t"]) {
    const dir = await exchange();
    await leadHandoff(dir, 42, 1, "claimed");
    const { hc, calls } = leadHc({
      onRun: async () => {
        await Deno.mkdir(`${dir}/workspaces/factory/out/factory`, {
          recursive: true,
        });
        await Deno.writeTextFile(
          `${dir}/${RECORD(42, 1)}`,
          `terminal: ${named}\nClaude Code lead, now, brief x\n`,
        );
      },
    });
    const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
    const answer = await startLead(
      { number: 42 },
      leadSettings(dir),
      deps(dir, {
        git: lockedGit(dir),
        hc,
        swamp,
        sleep: () => Promise.resolve(),
      }),
    );
    assertEquals(answer.items, [], named);
    assertEquals(
      calls.filter((c) => c[0] === "kill"),
      [["kill", "t9", "--json"]],
      named,
    );
    assertEquals(
      await exists(`${dir}/${RECORD(42, 1)}`),
      named !== "t9",
      named,
    );
  }
});

Deno.test("#10: startLead's hc ls and hc get are bounded at 3 s", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  await oldRecord(dir, "t7");
  const { hc, calls, timeouts } = leadHc({
    get: (t) => terminalAt(t, ["zsh"]),
    ls: [[lsEntry("t8", "old-lead")]],
  });
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { hc, swamp }),
  );
  assertEquals(answer.items[0]?.terminal, "t9");
  const before = calls.slice(0, calls.findIndex((c) => c[0] === "run"));
  assertEquals(before.map((c) => c.slice(0, 2)), [
    ["get", "t7"],
    ["ls", "--json"],
    ["get", "t8"],
  ]);
  assertEquals(timeouts.slice(0, before.length), [3000, 3000, 3000]);
});

Deno.test("#12: the tab step shares one 3 s deadline across its herdr-app calls", async () => {
  // Each herdr-app call takes 1 s and each pause takes its length.
  let clock = Date.parse("2026-12-03T16:00:00.000Z");
  const now = () => new Date(clock);
  const timed = (h: ReturnType<typeof fakeHerdr>): Exec => (args, ms) => {
    clock += 1000;
    return h.herdrApp(args, ms);
  };
  const slept: number[] = [];
  const sleep = (ms: number) => {
    slept.push(ms);
    clock += ms;
    return Promise.resolve();
  };

  // A new lead: keep, ls (not listed yet), 0.5 s, ls once more.
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const late = fakeHerdr({ ls: [windowShowing()] });
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, {
      hc: leadHc().hc,
      swamp,
      herdrApp: timed(late),
      now,
      sleep,
    }),
  );
  assertEquals(late.calls, [KEEP("t9"), ["ls"], ["ls"]]);
  assertEquals(late.timeouts, [3000, 2000, 500]);
  assertEquals(slept, [500]);
  assertStringIncludes(answer.text, "hc attach t9");

  // A live lead the window doesn't show: ls, keep, ls, and no time to re-read.
  const dir2 = await exchange();
  await leadHandoff(dir2, 42, 1, "claimed");
  await oldRecord(dir2, "t7");
  const hidden = fakeHerdr({ ls: [windowShowing()] });
  slept.length = 0;
  const live = await startLead(
    { number: 42 },
    leadSettings(dir2),
    deps(dir2, {
      hc: leadHc({ get: (t) => terminalAt(t, ["claude"]) }).hc,
      swamp,
      herdrApp: timed(hidden),
      now,
      sleep,
    }),
  );
  assertEquals(hidden.calls, [["ls"], KEEP("t7"), ["ls"]]);
  assertEquals(hidden.timeouts, [3000, 2000, 1000]);
  assertEquals(slept, []);
  assertStringIncludes(live.text, "hc attach t7");

  // F3: a first read that uses up the 3 s leaves no time for the keep.
  const dir3 = await exchange();
  await leadHandoff(dir3, 42, 1, "claimed");
  await oldRecord(dir3, "t7");
  const slow = fakeHerdr({ ls: [windowShowing()] });
  const spent: Exec = (args, ms) => {
    clock += 3000;
    return slow.herdrApp(args, ms);
  };
  const out = await startLead(
    { number: 42 },
    leadSettings(dir3),
    deps(dir3, {
      hc: leadHc({ get: (t) => terminalAt(t, ["claude"]) }).hc,
      swamp,
      herdrApp: spent,
      now,
      sleep,
    }),
  );
  assertEquals(slow.calls, [["ls"]]);
  assertStringIncludes(out.text, "hc attach t7");
});

/** A git whose commit of the lead record fails once the lead has committed it. */
const LOCKED = (dir: string) => ({
  code: 128,
  stdout: "",
  stderr: `fatal: Unable to create '${dir}/.git/index.lock': File exists.`,
});

Deno.test("F1: when the lead commits its own record first and startLead's commit is refused, the lead is kept and HEAD's record stays", async () => {
  for (const mode of ["lock-once", "hook-refuses"]) {
    const dir = await exchange();
    await leadHandoff(dir, 42, 1, "claimed");
    await oldRecord(dir, "t7");
    const { hc, calls } = leadHc();
    const real = realGit(dir);
    let commits = 0;
    const git: Exec = async (args) => {
      if (args[0] === "commit") {
        if (++commits === 1) {
          await Deno.writeTextFile(
            `${dir}/${RECORD(42, 1)}`,
            "terminal: t9\nlead's own record\n",
          );
          await sh(dir, "add", "--", RECORD(42, 1));
          await sh(dir, "commit", "-q", "-m", "lead", "--", RECORD(42, 1));
          if (mode === "lock-once") return LOCKED(dir);
        }
        if (mode === "hook-refuses") {
          return { code: 1, stdout: "", stderr: "pre-commit hook refused" };
        }
      }
      return real(args);
    };
    const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
    const answer = await startLead(
      { number: 42 },
      leadSettings(dir),
      deps(dir, { git, hc, swamp, sleep: () => Promise.resolve() }),
    );
    assertEquals(answer.items[0]?.terminal, "t9", mode);
    assertEquals(calls.filter((c) => c[0] === "kill"), [], mode);
    assertEquals(await firstLine(dir, RECORD(42, 1)), "terminal: t9", mode);
    assertEquals(await porcelain(dir), "", mode);
  }
});

Deno.test("F2: when the lead commits its record during startLead's fallback commit, the lead is kept and nothing is deleted", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const { hc, calls } = leadHc({
    onRun: async () => {
      await Deno.mkdir(`${dir}/workspaces/factory/out/factory`, {
        recursive: true,
      });
      await Deno.writeTextFile(
        `${dir}/${RECORD(42, 1)}`,
        "terminal: t9\nClaude Code lead, now, brief x\n",
      );
    },
  });
  const real = realGit(dir);
  const git: Exec = async (args) => {
    if (args[0] === "commit") {
      // The lead's own add and commit win the lock.
      await sh(dir, "add", "--", RECORD(42, 1));
      await sh(dir, "commit", "-q", "-m", "lead claims", "--", RECORD(42, 1));
      return LOCKED(dir);
    }
    return real(args);
  };
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { git, hc, swamp, sleep: () => Promise.resolve() }),
  );
  assertEquals(answer.items[0]?.terminal, "t9");
  assertEquals(calls.filter((c) => c[0] === "kill"), []);
  assertEquals(await firstLine(dir, RECORD(42, 1)), "terminal: t9");
  assertEquals(await porcelain(dir), "");
});

Deno.test("F2: a record in HEAD is never deleted, even when the lead has changed it since", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const { hc } = leadHc({
    onRun: async () => {
      await Deno.mkdir(`${dir}/workspaces/factory/out/factory`, {
        recursive: true,
      });
      await Deno.writeTextFile(
        `${dir}/${RECORD(42, 1)}`,
        "terminal: t9\nClaude Code lead, now, brief x\n",
      );
    },
  });
  const real = realGit(dir);
  let commits = 0;
  const git: Exec = async (args) => {
    if (args[0] === "commit") {
      if (++commits === 1) {
        // The lead commits its record, then keeps writing to it.
        await sh(dir, "add", "--", RECORD(42, 1));
        await sh(dir, "commit", "-q", "-m", "lead claims", "--", RECORD(42, 1));
        await Deno.writeTextFile(
          `${dir}/${RECORD(42, 1)}`,
          "terminal: t9\nClaude Code lead, now, brief x\nmore\n",
        );
      }
      return LOCKED(dir);
    }
    return real(args);
  };
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { git, hc, swamp, sleep: () => Promise.resolve() }),
  );
  assert(await exists(`${dir}/${RECORD(42, 1)}`));
  assertEquals(await porcelain(dir), ` M ${RECORD(42, 1)}\n`);
});

Deno.test("R3: when git is refused while the fallback checks HEAD, the lead's record is left in place", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const { hc, calls } = leadHc({
    onRun: async () => {
      await Deno.mkdir(`${dir}/workspaces/factory/out/factory`, {
        recursive: true,
      });
      await Deno.writeTextFile(
        `${dir}/${RECORD(42, 1)}`,
        "terminal: t9\nClaude Code lead, now, brief x\n",
      );
    },
  });
  const real = realGit(dir);
  const git: Exec = (args) =>
    args[0] === "commit"
      ? Promise.resolve({ code: 1, stdout: "", stderr: "commit failed" })
      : args[0] === "cat-file"
      ? Promise.resolve({
        code: REFUSED,
        stdout: "",
        stderr: "hooks of its own",
      })
      : real(args);
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { git, hc, swamp, sleep: () => Promise.resolve() }),
  );
  assertEquals(calls.filter((c) => c[0] === "kill").length, 1);
  assertEquals(await exists(`${dir}/${RECORD(42, 1)}`), true);
});

Deno.test("F3: when the fallback's add works but its commit fails, the lead's record is unstaged and removed", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const { hc, calls, timeouts } = leadHc({
    onRun: async () => {
      await Deno.mkdir(`${dir}/workspaces/factory/out/factory`, {
        recursive: true,
      });
      await Deno.writeTextFile(
        `${dir}/${RECORD(42, 1)}`,
        "terminal: t9\nClaude Code lead, now, brief x\n",
      );
    },
  });
  const real = realGit(dir);
  const git: Exec = (args) =>
    args[0] === "commit"
      ? Promise.resolve({ code: 1, stdout: "", stderr: "hook refused" })
      : real(args);
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { git, hc, swamp, sleep: () => Promise.resolve() }),
  );
  assertEquals(answer.items, []);
  assertEquals(calls.filter((c) => c[0] === "kill"), [[
    "kill",
    "t9",
    "--json",
  ]]);
  assertEquals(await exists(`${dir}/${RECORD(42, 1)}`), false);
  assertEquals(await porcelain(dir), "");
  // F4: ending the lead is bounded too.
  const ends = calls.flatMap((c, i) =>
    c[0] === "kill" || c[0] === "rm" ? [timeouts[i]] : []
  );
  assertEquals(ends, [3000, 3000]);
});

// ---------------------------------------------------------------- #16 cancel

const CANCEL = (n: number, v: number) => `${HANDOFF(n, v)}/cancel.md`;
const cancelArgs = (over: Record<string, unknown> = {}) => ({
  to: "factory",
  handoff: "request-42-v1",
  reason: "Withdrawn in Capture",
  ...over,
});

Deno.test("#16: cancelling an open or claimed handoff with no lead commits cancel.md with the reason, and says no lead was found", async () => {
  for (const state of ["open", "claimed"] as const) {
    const dir = await exchange();
    await leadHandoff(dir, 42, 1, state);
    const before = await count(dir);
    const { hc } = leadHc();
    const answer = await cancel(
      cancelArgs(),
      leadSettings(dir),
      deps(dir, { hc }),
    );
    assertEquals(answer.items[0].state, "cancelled", state);
    assertEquals(answer.items[0].commit, await head(dir), state);
    assertEquals(await count(dir), before + 1, state);
    assertEquals(await filesOf(dir, "HEAD"), [CANCEL(42, 1)], state);
    const text = await Deno.readTextFile(`${dir}/${CANCEL(42, 1)}`);
    assertStringIncludes(text, "reason: Withdrawn in Capture", state);
    assertStringIncludes(text, "lead: none found", state);
    assertStringIncludes(answer.text, "No lead was found", state);
    assertEquals(text.includes("build result"), false, state);
    assertEquals(await porcelain(dir), "", state);
  }
});

Deno.test("#16: a live lead stops the cancel unless stopLead is passed; nothing is ended or committed", async () => {
  for (const where of ["record", "label"] as const) {
    const dir = await exchange();
    await leadHandoff(dir, 42, 1, "claimed");
    if (where === "record") await oldRecord(dir, "t7");
    const before = await head(dir);
    const { hc, calls } = leadHc({
      get: (t) => terminalAt(t, ["claude"]),
      ls: [where === "label" ? [lsEntry("t7", "factory-lead-42-old")] : []],
    });
    await assertRejects(
      () => cancel(cancelArgs(), leadSettings(dir), deps(dir, { hc })),
      Error,
      "stopLead",
    );
    assertEquals(await head(dir), before, where);
    assertEquals(
      calls.filter((c) => c[0] === "kill" || c[0] === "rm"),
      [],
      where,
    );
    assertEquals(await exists(`${dir}/${CANCEL(42, 1)}`), false, where);
  }
});

Deno.test("#16: with stopLead the live lead is ended, and cancel.md and the answer say so", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  await oldRecord(dir, "t7");
  let ended = false;
  const { hc, calls } = leadHc({
    get: (t) => ended ? NOT_FOUND : terminalAt(t, ["claude"]),
    kill: () => {
      ended = true;
      return ok({});
    },
  });
  const answer = await cancel(
    cancelArgs({ stopLead: true }),
    leadSettings(dir),
    deps(dir, { hc }),
  );
  assertEquals(
    calls.filter((c) => c[0] === "kill" || c[0] === "rm"),
    [["kill", "t7", "--json"], ["rm", "t7", "--json"]],
  );
  assertStringIncludes(
    await Deno.readTextFile(`${dir}/${CANCEL(42, 1)}`),
    "lead: t7 stopped",
  );
  assertStringIncludes(answer.text, "Stopped the lead t7");
  assertEquals(answer.items[0].state, "cancelled");
});

Deno.test("#16: a lead that is still live after stopLead's kill is reported, and nothing is cancelled", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  await oldRecord(dir, "t7");
  const before = await head(dir);
  const { hc } = leadHc({ get: (t) => terminalAt(t, ["claude"]) });
  await assertRejects(
    () =>
      cancel(
        cancelArgs({ stopLead: true }),
        leadSettings(dir),
        deps(dir, { hc }),
      ),
    Error,
    "is still live",
  );
  assertEquals(await head(dir), before);
  assertEquals(await exists(`${dir}/${CANCEL(42, 1)}`), false);
});

Deno.test("#16: when hc can't tell whether a lead is live, nothing is cancelled", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  await oldRecord(dir, "t7");
  const before = await head(dir);
  const { hc } = leadHc({
    get: () => ({ code: 1, stdout: "", stderr: "hc server not running" }),
  });
  await assertRejects(
    () => cancel(cancelArgs(), leadSettings(dir), deps(dir, { hc })),
    Error,
    "Can't tell",
  );
  assertEquals(await head(dir), before);
});

Deno.test("#16 C7: when hc can't tell after the kill whether the lead ended, it isn't counted as stopped", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  await oldRecord(dir, "t7");
  const before = await head(dir);
  let killed = false;
  const { hc } = leadHc({
    get: (t) =>
      killed
        ? { code: 1, stdout: "", stderr: "hc server not running" }
        : terminalAt(t, ["claude"]),
    kill: () => {
      killed = true;
      return ok({});
    },
  });
  const e = await assertRejects(
    () =>
      cancel(
        cancelArgs({ stopLead: true }),
        leadSettings(dir),
        deps(dir, { hc }),
      ),
    Error,
    "nothing was cancelled",
  );
  assertEquals(e.message.includes("stopped"), false, e.message);
  assertEquals(await head(dir), before);
  assertEquals(await exists(`${dir}/${CANCEL(42, 1)}`), false);
});

Deno.test("#16 R1: when cancel.md can't be committed after stopLead ended the lead, the error names the stopped lead", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  await oldRecord(dir, "t7");
  const before = await head(dir);
  let ended = false;
  const { hc } = leadHc({
    get: (t) => ended ? NOT_FOUND : terminalAt(t, ["claude"]),
    kill: () => {
      ended = true;
      return ok({});
    },
  });
  const e = await assertRejects(
    () =>
      cancel(
        cancelArgs({ stopLead: true }),
        leadSettings(dir),
        deps(dir, { hc, git: lockedGit(dir) }),
      ),
    Error,
    "The lead t7 was stopped",
  );
  assertStringIncludes(e.message, "index.lock");
  assertStringIncludes(e.message, "isn't recorded");
  assertEquals(await head(dir), before);
  assertEquals(await exists(`${dir}/${CANCEL(42, 1)}`), false);
  assertEquals(await porcelain(dir), "");
});

Deno.test("R3: a record is left in place when git is refused while checking whether it is in HEAD", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const real = realGit(dir);
  const git: Exec = (args) =>
    args[0] === "commit"
      ? Promise.resolve({ code: 1, stdout: "", stderr: "commit failed" })
      : args[0] === "cat-file"
      ? Promise.resolve({
        code: REFUSED,
        stdout: "",
        stderr: "hooks of its own",
      })
      : real(args);
  const { hc } = leadHc();
  const e = await assertRejects(
    () => cancel(cancelArgs(), leadSettings(dir), deps(dir, { hc, git })),
    Error,
    "left in place",
  );
  assertStringIncludes(e.message, CANCEL(42, 1));
  assertEquals(await exists(`${dir}/${CANCEL(42, 1)}`), true);
  // No lead was live, so the error doesn't claim one was stopped.
  assertEquals(e.message.includes("was stopped"), false, e.message);
});

Deno.test("#16: cancelling again is safe; a closed handoff can't be cancelled", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "open");
  const { hc } = leadHc();
  await cancel(cancelArgs(), leadSettings(dir), deps(dir, { hc }));
  const after = await head(dir);
  const again = await cancel(
    cancelArgs({ reason: "another reason" }),
    leadSettings(dir),
    deps(dir, { hc: never }),
  );
  assertEquals(await head(dir), after);
  assertEquals(again.items[0].state, "cancelled");
  assertEquals(again.items[0].commit, after);
  assertStringIncludes(again.text, "already cancelled");
  assertStringIncludes(again.text, "Withdrawn in Capture");

  const built = await exchange();
  await leadHandoff(built, 42, 1, "closed");
  const was = await head(built);
  await assertRejects(
    () => cancel(cancelArgs(), leadSettings(built), deps(built, { hc: never })),
    Error,
    "closed",
  );
  assertEquals(await head(built), was);
});

Deno.test("#16: a cancelled handoff can't be claimed, listed, picked up or start a lead", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "open");
  await cancel(cancelArgs(), leadSettings(dir), deps(dir, { hc: leadHc().hc }));
  const was = await head(dir);
  await assertRejects(
    () =>
      claim(
        { to: "factory", handoff: "request-42-v1" },
        settings(dir),
        deps(dir),
      ),
    Error,
    "cancelled",
  );
  assertEquals(
    (await list({ to: "factory" }, settings(dir), deps(dir))).items,
    [],
  );

  const claimed = await exchange();
  await leadHandoff(claimed, 42, 1, "claimed");
  await cancel(
    cancelArgs(),
    leadSettings(claimed),
    deps(claimed, { hc: leadHc().hc }),
  );
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const lead = await startLead(
    { number: 42 },
    leadSettings(claimed),
    deps(claimed, { swamp, hc: never }),
  );
  assertEquals(lead.items, []);
  assertStringIncludes(lead.text, "cancelled");
  const one = await handAndStartLead(
    { number: 42, allowBuilding: true },
    leadSettings(claimed),
    deps(claimed, {
      swamp: captureRaw([request42("building", [[1, "agreed"]])]).swamp,
      hc: never,
      herdrApp: never,
    }),
  );
  assertEquals(one.items, []);
  assertStringIncludes(one.text, "cancelled");
  assertEquals(await head(dir), was);
});

Deno.test("startLead without leadTemplate or leadCwd names each one and reads nothing", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const both = await startLead({ number: 42 }, settings(dir), deps(dir));
  assertEquals(both.items, []);
  assertStringIncludes(both.text, "leadTemplate");
  assertStringIncludes(both.text, "leadCwd");
  const one = await startLead(
    { number: 42 },
    { ...settings(dir), leadTemplate: "claude-lead" },
    deps(dir),
  );
  assertStringIncludes(one.text, "leadCwd");
  assertEquals(one.text.includes("leadTemplate"), false);
});

Deno.test("G1: hcTimeoutMs passes a caller's bound through; invokeAndParse's run is bounded at its turn's time left (M2)", async () => {
  assertEquals(hcTimeoutMs(["run", "--bg"], undefined, 60), 30_000);
  assertEquals(hcTimeoutMs(["get", "t1"], undefined, 60), 30_000);
  assertEquals(hcTimeoutMs(["wait", "t1"], undefined, 60), 90_000);
  assertEquals(hcTimeoutMs(["run", "--bg"], 10_000, 60), 10_000);
  const dir = await exchange();
  const timeouts: Array<[string, number | undefined]> = [];
  const hc: Exec = (args, timeoutMs) => {
    timeouts.push([args[0], timeoutMs]);
    return Promise.resolve(
      args[0] === "run"
        ? { code: 1, stdout: "", stderr: "no" }
        : { code: 0, stdout: "{}", stderr: "" },
    );
  };
  await assertRejects(() =>
    invokeAndParse({ prompt: "p", tags: {} }, settings(dir), deps(dir, { hc }))
  );
  // deps() gives the turn 2000 ms in all.
  assertEquals(timeouts[0][0], "run");
  assert(
    timeouts[0][1]! > 0 && timeouts[0][1]! <= 2000,
    String(timeouts[0][1]),
  );
});

Deno.test("startLead writes a result its schema accepts", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const { hc } = leadHc();
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  using _ = stub(behaviour, "deps", () => deps(dir, { hc, swamp }));
  const method = model.methods.startLead;
  let written: Record<string, unknown> = {};
  await method.execute(method.arguments.parse({ number: 42 }), {
    globalArgs: leadSettings(dir),
    writeResource: (_s: string, n: string, d: Record<string, unknown>) => {
      written = d;
      return Promise.resolve({ name: n });
    },
  });
  assertEquals(ResultSchema.safeParse(written).success, true);
  assertEquals((written.args as Record<string, unknown>).number, 42);
  assertEquals(method.arguments.safeParse({ number: 0 }).success, false);
});

// ----------------------------------------------------- L1: the recipe

const START_LEAD = "workflow-agent-exchange-recipe-start-lead.yaml";

Deno.test("L1: 'start a factory lead for #42' reaches only the start-lead recipe, with its number", async () => {
  const recipes = await Promise.all([...RECIPES, START_LEAD].map(recipe));
  const reach = (phrase: string) =>
    recipes.flatMap((r) => {
      const m = new RegExp(`^(?:${r.tag.pattern})$`, "i").exec(phrase);
      return m ? [{ ...r, captures: m.slice(1) }] : [];
    });
  for (
    const [phrase, captured] of [
      ["start a factory lead for #42", "42"],
      ["Start a factory lead for 7.", "7"],
    ]
  ) {
    const found = reach(phrase);
    assertEquals(found.map((f) => f.file), [START_LEAD], phrase);
    assertEquals(found[0].captures, [captured], phrase);
    assertEquals(found[0].steps.length, 1, phrase);
    assertEquals(
      found[0].steps[0].task.methodName,
      "handAndStartLead",
      phrase,
    );
    assertEquals(found[0].steps[0].task.inputs, {
      number: "${{ inputs.number }}",
    });
  }
  for (
    const phrase of ["start a factory lead for #0", "start a desk lead for #42"]
  ) {
    assertEquals(reach(phrase).length, 0, phrase);
  }
  assertEquals(reach("hand #42 to factory").map((f) => f.file), [RECIPES[0]]);
  assertEquals(
    reach("pick up the last thing from capture").map((f) => f.file),
    [RECIPES[1]],
  );
});

Deno.test("L1: the start-lead recipe shows the text, says the agreed whenEmpty and names the one-phrase request", async () => {
  const r = await recipe(START_LEAD);
  assertEquals(r.tag.id, "agent-exchange-start-lead");
  assertEquals(r.tag.extension, "@puddleworks/agent-exchange");
  assertEquals(r.tag.dataName, "result");
  assertEquals(r.tag.template, "{text}");
  assertEquals(r.tag.empty, ONE_PHRASE_EMPTY);
  assertEquals(r.tag.inputs, { number: { capture: 1, as: "int" } });
  assertEquals(r.tag.source, { url: ONE_PHRASE_URL, version: 2 });
  assertEquals(r.steps[0].task.modelIdOrName, "agent-exchange-model");
  assert(r.wf.tags.maxReruns);
  assert(r.wf.tags.maxWallClock);
  const manifest = parse(
    await Deno.readTextFile(new URL("../../manifest.yaml", import.meta.url)),
  ) as { workflows: string[]; version: string; additionalFiles: string[] };
  assert(manifest.workflows.includes(START_LEAD));
  assertEquals(manifest.version, model.version);
  assertEquals(model.version, "2026.12.30.1");
  assert(
    manifest.additionalFiles.includes("agent-exchange.app-definition.json"),
  );
});

Deno.test("the app definition lists every setting, none sensitive", async () => {
  const def = JSON.parse(
    await Deno.readTextFile(
      new URL("../../agent-exchange.app-definition.json", import.meta.url),
    ),
  ) as {
    apiVersion: string;
    kind: string;
    extension: string;
    workflow: string;
    settings: Array<{ name: string; description: string; sensitive: boolean }>;
  };
  assertEquals(def.apiVersion, "puddleworks.dev/app-definition/v1");
  assertEquals(def.kind, "AppDefinition");
  assertEquals(def.extension, "@puddleworks/agent-exchange");
  assertEquals(def.workflow, "@puddleworks/agent-exchange");
  assertEquals(
    def.settings.map((s) => s.name).sort(),
    Object.keys(model.globalArguments.shape).sort(),
  );
  for (const s of def.settings) {
    assertEquals(s.sensitive, false, s.name);
    assert(s.description.length > 10, s.name);
  }
});

Deno.test("a desk on a published version upgrades to 2026.12.30.1 with its settings unchanged", () => {
  const upgrades = (model as {
    upgrades?: {
      toVersion: string;
      description: string;
      upgradeAttributes: (
        old: Record<string, unknown>,
      ) => Record<string, unknown>;
    }[];
  }).upgrades ?? [];
  assertEquals(upgrades.map((u) => u.toVersion), [
    "2026.12.05.1",
    "2026.12.07.1",
    "2026.12.09.1",
    "2026.12.18.1",
    "2026.12.18.2",
    "2026.12.23.1",
    "2026.12.24.1",
    "2026.12.24.2",
    "2026.12.24.3",
    "2026.12.26.1",
    "2026.12.27.1",
    "2026.12.27.2",
    "2026.12.27.3",
    "2026.12.27.4",
    "2026.12.27.5",
    "2026.12.27.6",
    "2026.12.28.1",
    model.version,
  ]);
  assertEquals(model.version, "2026.12.30.1");
  const old = {
    exchangeDir: "/srv/exchange",
    captureRepoDir: "/srv/desk",
    captureAs: "owner@example.com",
    sender: "capture",
    hcBin: "hc",
    agentTemplate: "claude-reviewer",
    agentCwd: "/srv/desk",
  };
  const upgraded = upgrades[0].upgradeAttributes({ ...old });
  assertEquals(
    upgraded,
    old,
    "the lead settings stay unset until the builder sets them",
  );
  assertEquals(GlobalArgsSchema.safeParse(upgraded).success, true);
  assertStringIncludes(upgrades[0].description, "leadTemplate");
  assertStringIncludes(upgrades[0].description, "leadCwd");
  // 2026.12.07.1 adds a method and changes no setting.
  const withLead = { ...old, leadTemplate: "claude-lead", leadCwd: "/b" };
  assertEquals(upgrades[1].upgradeAttributes({ ...withLead }), withLead);
  assertStringIncludes(upgrades[1].description, "handAndStartLead");
});

// ------------------------------- handAndStartLead: one phrase (#335 v2)

type Out = { code: number; stdout: string; stderr: string };

/** R42 is agreed at v2, so its handoff is request-42-v2. */
const H42 = HANDOFF(42, 2);
const R42_RECORD = RECORD(42, 2);
const SPEC42 = `workspaces/capture/out/capture/outcome-spec-${R42.id}.v2.json`;
/** The tab the window shows the new lead t9 in. */
const TAB = `Puddleworks / ${LEAD_NAME}`;
const AGAIN = "Saying the same phrase again finishes it.";

/** herdr-app ls: one space, a tab "1", and a tab for each terminal shown. */
const windowShowing = (...shown: string[]) =>
  ok({
    spaces: [{
      id: "sp1",
      name: "Puddleworks",
      active: true,
      tabs: [
        { id: "tb1", name: "1", terminals: [{ terminal: "t1", name: null }] },
        ...shown.map((t) => ({
          id: `tb-${t}`,
          name: t === "t9" ? LEAD_NAME : `lead-${t}`,
          terminals: [{ terminal: t, name: null }],
        })),
      ],
    }],
  });

interface HerdrScript {
  /** herdr-app ls answers in turn; the last repeats. */
  ls?: Out[];
  keep?: Out;
  log?: string[];
}

/** A herdr-app with the window open: keep succeeds and ls shows t9. */
function fakeHerdr(script: HerdrScript = {}) {
  const calls: string[][] = [];
  const timeouts: Array<number | undefined> = [];
  let lsCount = 0;
  const herdrApp: Exec = (args, timeoutMs) => {
    calls.push(args);
    timeouts.push(timeoutMs);
    script.log?.push(`herdr-app ${args[0]}`);
    if (args[0] === "ls") {
      const answers = script.ls ?? [windowShowing("t9")];
      return Promise.resolve(answers[Math.min(lsCount++, answers.length - 1)]);
    }
    if (args[0] === "do" && args[1] === "terminal.keep") {
      return Promise.resolve(script.keep ?? ok({ ok: true }));
    }
    return Promise.resolve({ code: 1, stdout: "", stderr: "no fake" });
  };
  return { herdrApp, calls, timeouts };
}

const KEEP = (t: string) => [
  "do",
  "terminal.keep",
  "--terminal",
  t,
  "--place",
  "tab",
];

const RUN_ARGS_V2 = (dir: string) => [
  ...RUN_ARGS(dir).slice(0, 11),
  "handoff=request-42-v2",
  "claude-lead",
  TASK(dir, 2),
];

const filesOf = async (dir: string, rev: string) =>
  (await sh(dir, "show", "--name-only", "--format=", rev)).trim().split("\n")
    .sort();

const swampVerbs = (calls: string[][]) =>
  calls.map((c) => c[1] === "query" ? "query" : c[3]);

/** One phrase's deps: Capture, hc and herdr-app fakes, and recorded sleeps. */
function oneDeps(
  dir: string,
  over: {
    swamp?: Exec;
    hc?: ReturnType<typeof leadHc>;
    herdr?: ReturnType<typeof fakeHerdr>;
    git?: Exec;
  } = {},
) {
  const hc = over.hc ?? leadHc();
  const herdr = over.herdr ?? fakeHerdr();
  const slept: number[] = [];
  const d = deps(dir, {
    swamp: over.swamp ?? capture([R42]).swamp,
    hc: hc.hc,
    herdrApp: herdr.herdrApp,
    sleep: (ms: number) => {
      slept.push(ms);
      return Promise.resolve();
    },
    ...(over.git ? { git: over.git } : {}),
  });
  return { deps: d, hc, herdr, slept };
}

Deno.test("O-R1: each agreed phrasing reaches exactly one recipe, which calls handAndStartLead with the number", async () => {
  const recipes = await Promise.all([...RECIPES, START_LEAD].map(recipe));
  const reach = (phrase: string) =>
    recipes.flatMap((r) => {
      const m = new RegExp(`^(?:${r.tag.pattern})$`, "i").exec(phrase);
      return m ? [{ ...r, captures: m.slice(1) }] : [];
    });
  for (
    const phrase of [
      "hand #42 to factory",
      "hand 42 to factory",
      "hand request 42 to factory",
      "hand request #42 to factory",
      "Hand #42 to factory.",
      "start a factory lead on #42",
      "start a factory lead on 42",
      "start a factory lead for #42",
      "start a factory lead for request 42",
      "start a factory lead on request #42",
      "start a factory lead looking at request 42",
      "start a factory lead looking at #42",
      "Start a factory lead looking at request 42?",
    ]
  ) {
    const found = reach(phrase);
    assertEquals(found.length, 1, phrase);
    assertEquals(found[0].captures, ["42"], phrase);
    assertEquals(found[0].steps.length, 1, phrase);
    assertEquals(
      found[0].steps[0].task.methodName,
      "handAndStartLead",
      phrase,
    );
    assertEquals(found[0].steps[0].task.inputs, {
      number: "${{ inputs.number }}",
    }, phrase);
  }
  const pick = reach("pick up the last thing from capture");
  assertEquals(pick.map((f) => f.file), [RECIPES[1]]);
  assertEquals(pick[0].steps[0].task.methodName, "run");
  for (
    const phrase of [
      "start a factory lead",
      "hand #42",
      "hand request to factory",
      "start a factory lead at #42",
      "start a factory lead looking at",
      "start a factory lead for #0",
      "hand request #0 to factory",
      "start a desk lead looking at request 42",
    ]
  ) {
    assertEquals(reach(phrase).length, 0, phrase);
  }
});

Deno.test("O-R2: one phrase on an agreed request hands, claims and starts a lead, one record per commit as today", async () => {
  const dir = await exchange();
  const start = await count(dir);
  const { swamp, calls: swampCalls } = capture([R42]);
  const { deps: d, hc } = oneDeps(dir, { swamp });
  const answer = await handAndStartLead({ number: 42 }, leadSettings(dir), d);

  // spec and syn.md together (as hand() does), then syn-ack.md, then the record.
  assertEquals(await count(dir), start + 3);
  assertEquals(await filesOf(dir, "HEAD~2"), [SPEC42, SYN(42, 2)].sort());
  assertEquals(await filesOf(dir, "HEAD~1"), [`${H42}/syn-ack.md`]);
  assertEquals(await filesOf(dir, "HEAD"), [R42_RECORD]);
  assertEquals(await porcelain(dir), "");
  assertEquals(await firstLine(dir, R42_RECORD), "terminal: t9");
  assertEquals(hc.calls.filter((c) => c[0] === "run"), [RUN_ARGS_V2(dir)]);
  // PR1: Capture is read once and exported once; AXSYNC-3: then building.
  assertEquals(swampVerbs(swampCalls), [
    "query",
    "export_outcome_spec",
    "start_building",
  ]);

  const hand = (await sh(dir, "rev-parse", "HEAD~2")).trim();
  const claimed = (await sh(dir, "rev-parse", "HEAD~1")).trim();
  const record = await head(dir);
  for (
    const part of [
      "#42",
      "t9",
      LEAD_NAME,
      TAB,
      `${H42}/syn.md`,
      R42_RECORD,
      hand.slice(0, 7),
      claimed.slice(0, 7),
      record.slice(0, 7),
    ]
  ) {
    assertStringIncludes(answer.text, part);
  }
  assertEquals(answer.items.length, 1);
  const item = answer.items[0];
  assertEquals(item.name, "request-42-v2");
  assertEquals(item.state, "claimed");
  assertEquals(item.terminal, "t9");
  assertEquals(item.record, R42_RECORD);
  assertEquals(item.commit, record);
});

Deno.test("O-R3: an open handoff is claimed and led, a claimed one is led, and no second handoff is opened", async () => {
  // Open: claimed, then led; nothing exported again.
  const dir = await exchange();
  await run(
    { number: 42 },
    settings(dir),
    deps(dir, { swamp: capture([R42]).swamp }),
  );
  const before = await count(dir);
  const open = capture([R42]);
  const opened = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    oneDeps(dir, { swamp: open.swamp }).deps,
  );
  assertEquals(swampVerbs(open.calls), ["query", "start_building"]);
  assertEquals(await count(dir), before + 2);
  assertEquals(await filesOf(dir, "HEAD~1"), [`${H42}/syn-ack.md`]);
  assertEquals(opened.items[0].terminal, "t9");
  const names: string[] = [];
  for await (
    const e of Deno.readDir(`${dir}/workspaces/factory/in/from-capture`)
  ) names.push(e.name);
  assertEquals(names, ["request-42-v2"]);

  // Claimed with no live lead: led only.
  const dir2 = await exchange();
  await run(
    { number: 42 },
    settings(dir2),
    deps(dir2, { swamp: capture([R42]).swamp }),
  );
  await claim(
    { to: "factory", handoff: "request-42-v2" },
    settings(dir2),
    deps(dir2),
  );
  const before2 = await count(dir2);
  const led = await handAndStartLead(
    { number: 42 },
    leadSettings(dir2),
    oneDeps(dir2).deps,
  );
  assertEquals(await count(dir2), before2 + 1);
  assertEquals(await filesOf(dir2, "HEAD"), [R42_RECORD]);
  assertEquals(led.items[0].terminal, "t9");
  assertEquals(await porcelain(dir2), "");
});

Deno.test("O-R4: the new lead gets a tab with terminal.keep, read back from herdr-app ls, each call bounded at 3 s", async () => {
  const dir = await exchange();
  const one = oneDeps(dir);
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    one.deps,
  );
  assertEquals(one.herdr.calls, [KEEP("t9"), ["ls"]]);
  assertEquals(one.herdr.timeouts, [3000, 3000]);
  assertStringIncludes(answer.text, `tab "${TAB}"`);
  assertEquals(answer.text.includes("hc attach"), false);
  // PR1: after hc run, hc itself is not called again.
  const runAt = one.hc.calls.findIndex((c) => c[0] === "run");
  assertEquals(one.hc.calls.slice(runAt + 1), []);
  assertEquals(one.hc.timeouts[runAt], 60_000);
});

Deno.test("O-R4: a tab herdr-app ls lists late is read once more after 0.5 s", async () => {
  const dir = await exchange();
  const herdr = fakeHerdr({ ls: [windowShowing(), windowShowing("t9")] });
  const one = oneDeps(dir, { herdr });
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    one.deps,
  );
  assertEquals(herdr.calls, [KEEP("t9"), ["ls"], ["ls"]]);
  assertEquals(one.slept, [500]);
  assertStringIncludes(answer.text, `tab "${TAB}"`);
});

Deno.test("O-N1: a tab ls never lists, or a window with no spaces, still gives the hc attach line", async () => {
  for (const ls of [[windowShowing()], [ok({ spaces: [] })]]) {
    const dir = await exchange();
    const herdr = fakeHerdr({ ls });
    const one = oneDeps(dir, { herdr });
    const answer = await handAndStartLead(
      { number: 42 },
      leadSettings(dir),
      one.deps,
    );
    assertEquals(herdr.calls, [KEEP("t9"), ["ls"], ["ls"]]);
    assertStringIncludes(answer.text, "hc attach t9");
    assertEquals(answer.text.includes(TAB), false);
    assertEquals(await firstLine(dir, R42_RECORD), "terminal: t9");
  }
});

Deno.test("O-R8: herdr-app failing or timing out keeps the lead and its record and gives the hc attach line", async () => {
  const cases: Array<[string, HerdrScript]> = [
    ["window closed", {
      keep: { code: 1, stdout: "", stderr: '{"error":"no window"}' },
    }],
    ["keep timed out", {
      keep: { code: -1, stdout: "", stderr: "herdr-app: Signal timed out." },
    }],
    ["ls fails after keep", {
      ls: [{ code: 1, stdout: "", stderr: '{"error":"no window"}' }],
    }],
    ["ls not JSON", { ls: [{ code: 0, stdout: "nope", stderr: "" }] }],
  ];
  for (const [name, script] of cases) {
    const dir = await exchange();
    const one = oneDeps(dir, { herdr: fakeHerdr(script) });
    const answer = await handAndStartLead(
      { number: 42 },
      leadSettings(dir),
      one.deps,
    );
    assertStringIncludes(answer.text, "hc attach t9", name);
    assertEquals(answer.items[0]?.terminal, "t9", name);
    assertEquals(await firstLine(dir, R42_RECORD), "terminal: t9", name);
    assertEquals(await porcelain(dir), "", name);
    assertEquals(
      one.hc.calls.filter((c) => c[0] === "kill" || c[0] === "rm"),
      [],
      name,
    );
  }
  // With the window closed, startLead alone also keeps the attach line.
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const { hc } = leadHc();
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const alone = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { hc, swamp }),
  );
  assertStringIncludes(alone.text, "hc attach t9");
});

Deno.test("O-R5: the new syn.md and the lead's task carry the go-ahead; a lead on an old-wording handoff gets it too", async () => {
  const dir = await exchange();
  const one = oneDeps(dir);
  await handAndStartLead({ number: 42 }, leadSettings(dir), one.deps);
  const syn = await Deno.readTextFile(`${dir}/${SYN(42, 2)}`);
  assertStringIncludes(syn, GO_AHEAD(42));
  assertEquals(syn.includes(OLD_SENTENCE), false);
  const task = one.hc.calls.find((c) => c[0] === "run")!.at(-1)!;
  assertStringIncludes(task, GO_AHEAD(42));

  // A claimed handoff with the old wording (written before this version).
  const old = await exchange();
  await leadHandoff(old, 42, 1, "claimed");
  const oldSyn = `${old}/${HANDOFF(42, 1)}/syn.md`;
  await Deno.writeTextFile(
    oldSyn,
    (await Deno.readTextFile(oldSyn)) + `\n${OLD_SENTENCE}\n`,
  );
  await sh(old, "commit", "-qam", "old wording");
  const two = oneDeps(old, {
    swamp: captureRaw([request42("building", [[1, "agreed"]])]).swamp,
  });
  await handAndStartLead({ number: 42 }, leadSettings(old), two.deps);
  assertEquals(two.hc.calls.find((c) => c[0] === "run")!.at(-1), TASK(old));
  // startLead alone, too.
  const alone = await exchange();
  await leadHandoff(alone, 42, 1, "claimed");
  const three = oneDeps(alone, {
    swamp: captureRaw([request42("building", [[1, "agreed"]])]).swamp,
  });
  await startLead({ number: 42 }, leadSettings(alone), three.deps);
  assertStringIncludes(
    three.hc.calls.find((c) => c[0] === "run")!.at(-1)!,
    GO_AHEAD(42),
  );
  assertEquals(three.herdr.calls[0], KEEP("t9"));
});

Deno.test("O-R6: a request not agreed or building, or not in Capture, gets the whenEmpty line with its number and nothing is done", async () => {
  for (const status of ["draft", "discussing", "released", "withdrawn"]) {
    const dir = await exchange();
    const before = await head(dir);
    const { swamp, calls } = capture([{ ...R42, status }]);
    const answer = await handAndStartLead(
      { number: 42 },
      leadSettings(dir),
      deps(dir, { swamp, hc: never, herdrApp: never }),
    );
    assertEquals(answer, { items: [], text: NOT_AGREED(42) }, status);
    assertEquals(await head(dir), before, status);
    assertEquals(await porcelain(dir), "", status);
    assertEquals(calls.length, 1, status);
  }
  const dir = await exchange();
  const missing = await handAndStartLead(
    { number: 7 },
    leadSettings(dir),
    deps(dir, { swamp: capture([R42]).swamp, hc: never, herdrApp: never }),
  );
  assertEquals(missing, { items: [], text: NOT_AGREED(7) });
  assertEquals(await count(dir), 1);
});

Deno.test("#23: a building request with no handoff is refused, naming it; nothing is handed or started", async () => {
  const dir = await exchange();
  const before = await head(dir);
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, {
      swamp: capture([{ ...R42, status: "building" }]).swamp,
      hc: never,
      herdrApp: never,
    }),
  );
  assertEquals(answer.items, []);
  assertStringIncludes(answer.text, "#42 Forty: two lines");
  assertStringIncludes(answer.text, "is already being built");
  assertStringIncludes(answer.text, "allowBuilding");
  assertEquals(await head(dir), before);
  assertEquals(await exists(`${dir}/${SYN(42, 2)}`), false);
});

Deno.test("#23: with allowBuilding a building request is handed at its latest agreed version and its lead may go on", async () => {
  const dir = await exchange();
  const one = oneDeps(dir, {
    swamp: capture([{ ...R42, status: "building" }]).swamp,
  });
  const answer = await handAndStartLead(
    { number: 42, allowBuilding: true },
    leadSettings(dir),
    one.deps,
  );
  assert(await exists(`${dir}/${SYN(42, 2)}`));
  assertEquals(answer.items[0].terminal, "t9");
  assertEquals(answer.items[0].name, "request-42-v2");
  const task = one.hc.calls.find((c) => c[0] === "run")!.at(-1)!;
  assertStringIncludes(task, GO_AHEAD(42));
  assertStringIncludes(task, BUILDING_OK(42));
});

Deno.test("#23: a lead on a request still agreed is told to stop if it is neither agreed nor building, with no building allowance", async () => {
  const dir = await exchange();
  // Capture refuses start_building, so #42 is still agreed when the lead starts.
  const one = oneDeps(dir, {
    swamp: capture([R42], {
      startBuilding: () => Promise.resolve(refused(NOT_A_BUILDER)),
    }).swamp,
  });
  await handAndStartLead({ number: 42 }, leadSettings(dir), one.deps);
  const task = one.hc.calls.find((c) => c[0] === "run")!.at(-1)!;
  assertStringIncludes(
    task,
    "If #42 is neither agreed nor building, stop and tell the owner",
  );
  assertEquals(task.includes("already building"), false);
  assertEquals(task.includes("one already building is fine"), false);
  const syn = await Deno.readTextFile(`${dir}/${SYN(42, 2)}`);
  assertEquals(syn.includes("already building"), false);
});

Deno.test("#23: a request this exchange already claimed, now building, still gets its lead without the override", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const raw = captureRaw([request42("building", [[1, "agreed"]])]);
  const one = oneDeps(dir, { swamp: raw.swamp });
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    one.deps,
  );
  assertEquals(answer.items[0]?.terminal, "t9");
  // AXSYNC-3: already building, so start_building isn't run again.
  assertEquals(swampVerbs(raw.calls), ["query"]);
  const task = one.hc.calls.find((c) => c[0] === "run")!.at(-1)!;
  assertStringIncludes(task, BUILDING_OK(42));
});

Deno.test("Y526: when another builder wins the race, handAndStartLead keeps the claim and starts no lead", async () => {
  const dir = await exchange();
  const { swamp, calls } = raced([{ ...R42 }]);
  const one = oneDeps(dir, { swamp });
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    one.deps,
  );
  assertEquals(answer.items, []);
  assertEquals(one.hc.calls.filter((c) => c[0] === "run"), []);
  assert(await exists(`${dir}/${H42}/syn-ack.md`));
  assertStringIncludes(answer.text, `Claimed ${H42}`);
  assertStringIncludes(answer.text, TAKEN(42));
  assertStringIncludes(answer.text, "handoff=request-42-v2");
  assertStringIncludes(answer.text, CLAIM_WARNING(42));
  assertStringIncludes(answer.text, "allowBuilding: true");
  assertEquals(swampVerbs(calls), [
    "query",
    "export_outcome_spec",
    "start_building",
    "query",
  ]);
  assertEquals(await porcelain(dir), "");
});

const OTHERS = (n: number) =>
  `isn't building it as you, so another builder has it`;

Deno.test("Y556: after a refused pick-up, another builder starts the request; the lead phrase refuses it", async () => {
  const dir = await exchange();
  const r42: FakeRequest = { ...R42 };
  // Pick-up claims #42; Capture refuses start_building (not a builder).
  await run(
    { number: 0 },
    settings(dir),
    deps(dir, {
      swamp: capture([r42], {
        startBuilding: () => Promise.resolve(refused(NOT_A_BUILDER)),
      }).swamp,
    }),
  );
  assert(await exists(`${dir}/${H42}/syn-ack.md`));
  // Another builder then starts #42 in Capture.
  r42.status = "building";
  r42.builtBy = OTHER_ID;
  const before = await head(dir);
  const { swamp, calls } = capture([r42]);
  const one = oneDeps(dir, { swamp });
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    one.deps,
  );
  assertEquals(answer.items, []);
  assertEquals(one.hc.calls.filter((c) => c[0] === "run"), []);
  assertStringIncludes(answer.text, OTHERS(42));
  assertStringIncludes(answer.text, "handoff=request-42-v2");
  assertStringIncludes(answer.text, "allowBuilding: true");
  assertEquals(await head(dir), before);
  assertEquals(swampVerbs(calls), ["query"]);

  // With allowBuilding the owner can still take it over on purpose.
  const two = oneDeps(dir, { swamp: capture([r42]).swamp });
  const led = await handAndStartLead(
    { number: 42, allowBuilding: true },
    leadSettings(dir),
    two.deps,
  );
  assertEquals(led.items[0]?.terminal, "t9");
});

Deno.test("Y556: a claimed handoff on a building request with no record of who started it is refused", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  for (const over of [{ transitions: [] }, { participants: [] }]) {
    const answer = await handAndStartLead(
      { number: 42 },
      leadSettings(dir),
      deps(dir, {
        swamp: captureRaw([request42("building", [[1, "agreed"]], over)]).swamp,
        hc: never,
        herdrApp: never,
      }),
    );
    assertEquals(answer.items, [], JSON.stringify(over));
    assertStringIncludes(answer.text, OTHERS(42), JSON.stringify(over));
  }
});

Deno.test("Y556: a start_building timeout while another builder wins starts no lead", async () => {
  const dir = await exchange();
  const r42: FakeRequest = { ...R42 };
  const { swamp } = capture([r42], {
    startBuilding: () => {
      r42.status = "building";
      r42.builtBy = OTHER_ID;
      return Promise.resolve({
        code: -1,
        stdout: "",
        stderr: "swamp: timed out",
      });
    },
  });
  const one = oneDeps(dir, { swamp });
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    one.deps,
  );
  assertEquals(answer.items, []);
  assertEquals(one.hc.calls.filter((c) => c[0] === "run"), []);
  assert(await exists(`${dir}/${H42}/syn-ack.md`));
  assertStringIncludes(answer.text, TAKEN(42));
  assertEquals(answer.text.includes("may not have moved"), false);
});

Deno.test("Y556: a start_building timeout whose own write landed is treated as building", async () => {
  const dir = await exchange();
  const r42: FakeRequest = { ...R42 };
  const { swamp } = capture([r42], {
    startBuilding: () => {
      r42.status = "building";
      return Promise.resolve({
        code: -1,
        stdout: "",
        stderr: "swamp: timed out",
      });
    },
  });
  const one = oneDeps(dir, { swamp });
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    one.deps,
  );
  assertStringIncludes(answer.text, "Capture now shows #42 as building.");
  assertEquals(answer.items[0]?.terminal, "t9");
  assertEquals(
    one.hc.calls.find((c) => c[0] === "run")!.at(-1),
    TASK(dir, 2),
  );
});

Deno.test("Y468: an open handoff whose request another builder moved to building is refused; nothing is claimed or started", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "open");
  const before = await head(dir);
  const raw = captureRaw([request42("building", [[1, "agreed"]])]);
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { swamp: raw.swamp, hc: never, herdrApp: never }),
  );
  assertEquals(answer.items, []);
  assertStringIncludes(answer.text, "#42 Lead: me");
  assertStringIncludes(answer.text, "is already being built");
  assertStringIncludes(answer.text, "allowBuilding");
  assertEquals(await head(dir), before);
  assertEquals(await porcelain(dir), "");
  assertEquals(
    await exists(`${dir}/${HANDOFF(42, 1)}/syn-ack.md`),
    false,
  );
  assertEquals(swampVerbs(raw.calls), ["query"]);
});

Deno.test("Y468: a closed or cancelled handoff on a building request keeps its own refusal", async () => {
  for (const state of ["closed", "cancelled"] as const) {
    const dir = await exchange();
    if (state === "closed") {
      await leadHandoff(dir, 42, 1, "closed");
    } else {
      await leadHandoff(dir, 42, 1, "claimed");
      await cancel(
        cancelArgs(),
        leadSettings(dir),
        deps(dir, { hc: leadHc().hc }),
      );
    }
    const before = await head(dir);
    const answer = await handAndStartLead(
      { number: 42 },
      leadSettings(dir),
      deps(dir, {
        swamp: captureRaw([request42("building", [[1, "agreed"]])]).swamp,
        hc: never,
        herdrApp: never,
      }),
    );
    assertEquals(answer.items, [], state);
    assertStringIncludes(answer.text, state, state);
    assertEquals(answer.text.includes("allowBuilding"), false, state);
    assertEquals(await head(dir), before, state);
  }
});

Deno.test("Y468: with allowBuilding an open handoff on a building request is claimed and led", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "open");
  const raw = captureRaw([request42("building", [[1, "agreed"]])]);
  const one = oneDeps(dir, { swamp: raw.swamp });
  const answer = await handAndStartLead(
    { number: 42, allowBuilding: true },
    leadSettings(dir),
    one.deps,
  );
  assert(await exists(`${dir}/${HANDOFF(42, 1)}/syn-ack.md`));
  assertEquals(answer.items[0]?.terminal, "t9");
  const task = one.hc.calls.find((c) => c[0] === "run")!.at(-1)!;
  assertStringIncludes(task, BUILDING_OK(42));
});

Deno.test("AXSYNC-3: handAndStartLead moves an agreed request to building after the claim and before the lead starts", async () => {
  const dir = await exchange();
  const log: string[] = [];
  const { swamp, calls } = capture([R42], {
    startBuilding: async () => {
      log.push(
        `start_building claimed=${await exists(
          `${dir}/${H42}/syn-ack.md`,
        )} clean=${(await porcelain(dir)) === ""}`,
      );
    },
  });
  const hc = leadHc({
    onRun: () => {
      log.push("hc run");
      return Promise.resolve();
    },
  });
  const one = oneDeps(dir, { swamp, hc });
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    one.deps,
  );
  assertEquals(log, ["start_building claimed=true clean=true", "hc run"]);
  const call = startCalls(calls)[0];
  assert(call.includes(`id=${R42.id}`));
  assert(call.includes(`as=${OWNER}`));
  assertStringIncludes(answer.text, "Capture now shows #42 as building.");
  // The lead is told #42 is building and to skip start_building.
  const task = one.hc.calls.find((c) => c[0] === "run")!.at(-1)!;
  assertEquals(task, TASK(dir, 2));
  assertEquals(answer.items[0].terminal, "t9");
});

Deno.test("AXSYNC-3: when Capture refuses start_building, handAndStartLead still starts the lead and says why", async () => {
  const dir = await exchange();
  const one = oneDeps(dir, {
    swamp: capture([R42], {
      startBuilding: () => Promise.resolve(refused(NOT_A_BUILDER)),
    }).swamp,
  });
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    one.deps,
  );
  assertEquals(answer.items[0].terminal, "t9");
  assertStringIncludes(
    answer.text,
    `Capture didn't move #42 to building: ${NOT_A_BUILDER}`,
  );
  const task = one.hc.calls.find((c) => c[0] === "run")!.at(-1)!;
  assertEquals(task, TASK(dir, 2, false));
});

Deno.test("AXSYNC-3: a cancelled or closed handoff whose request is still agreed is not moved to building", async () => {
  for (const state of ["cancelled", "closed"] as const) {
    const dir = await exchange();
    if (state === "closed") {
      await leadHandoff(dir, 42, 1, "closed");
    } else {
      await leadHandoff(dir, 42, 1, "claimed");
      await cancel(
        cancelArgs(),
        leadSettings(dir),
        deps(dir, { hc: leadHc().hc }),
      );
    }
    const raw = captureRaw([request42("agreed", [[1, "agreed"]])]);
    const answer = await handAndStartLead(
      { number: 42 },
      leadSettings(dir),
      deps(dir, { swamp: raw.swamp, hc: never, herdrApp: never }),
    );
    assertEquals(answer.items, [], state);
    assertStringIncludes(
      answer.text,
      state === "closed" ? "closed" : "cancelled",
    );
    assertEquals(swampVerbs(raw.calls), ["query"], state);
  }
});

Deno.test("AXSYNC-3: handing a request without claiming it leaves its status alone", async () => {
  const dir = await exchange();
  const { swamp, calls } = capture([R42]);
  await run({ number: 42 }, settings(dir), deps(dir, { swamp }));
  assertEquals(startCalls(calls), []);
});

Deno.test("AXSYNC-3: a claimed handoff whose request is still agreed is moved to building when the phrase is said again", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const raw = capture([{ ...R42, agreedVersion: 1 }]);
  const one = oneDeps(dir, { swamp: raw.swamp });
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    one.deps,
  );
  assertEquals(swampVerbs(raw.calls), ["query", "start_building"]);
  assertStringIncludes(answer.text, "Capture now shows #42 as building.");
  assertEquals(answer.items[0].terminal, "t9");
});

Deno.test("O-R7: a live lead the window shows is named with its tab; nothing is started and no keep", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  await oldRecord(dir, "t7");
  const before = await head(dir);
  const one = oneDeps(dir, {
    swamp: captureRaw([request42("building", [[1, "agreed"]])]).swamp,
    hc: leadHc({ get: (t) => terminalAt(t, ["claude"]) }),
    herdr: fakeHerdr({ ls: [windowShowing("t7")] }),
  });
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    one.deps,
  );
  assertEquals(answer.items, []);
  assertStringIncludes(answer.text, "t7");
  assertStringIncludes(answer.text, `tab "Puddleworks / lead-t7"`);
  assertStringIncludes(answer.text, "Nothing was started");
  assertEquals(one.hc.calls.filter((c) => c[0] === "run"), []);
  assertEquals(one.herdr.calls, [["ls"]]);
  assertEquals(await head(dir), before);
});

Deno.test("O-R7: a live lead the window doesn't show (a stale tab label) is given a tab", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const live = (t: string) =>
    ok({
      address: t,
      name: "factory-lead-42-old",
      state: "live",
      labels: { "herdr.tab": "closed-long-ago", role: "lead" },
      foreground: { argv: ["claude"], cwd: "/builder", name: "claude", pid: 1 },
    });
  const one = oneDeps(dir, {
    swamp: captureRaw([request42("building", [[1, "agreed"]])]).swamp,
    hc: leadHc({ ls: [[lsEntry("t5", "factory-lead-42-old")]], get: live }),
    herdr: fakeHerdr({ ls: [windowShowing(), windowShowing("t5")] }),
  });
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    one.deps,
  );
  assertEquals(one.herdr.calls, [["ls"], KEEP("t5"), ["ls"]]);
  assertEquals(one.hc.calls.filter((c) => c[0] === "run"), []);
  assertStringIncludes(answer.text, "t5");
  assertStringIncludes(answer.text, `tab "Puddleworks / lead-t5"`);
  assertStringIncludes(answer.text, "Nothing was started");
});

Deno.test("O-R7: a live lead with the window closed gets the hc attach line", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  await oldRecord(dir, "t7");
  const one = oneDeps(dir, {
    swamp: captureRaw([request42("building", [[1, "agreed"]])]).swamp,
    hc: leadHc({ get: (t) => terminalAt(t, ["claude"]) }),
    herdr: fakeHerdr({
      ls: [{ code: 1, stdout: "", stderr: '{"error":"no window"}' }],
    }),
  });
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    one.deps,
  );
  assertEquals(one.herdr.calls, [["ls"]]);
  assertStringIncludes(answer.text, "hc attach t7");
});

Deno.test("O-steps: a claim that can't be committed leaves the hand recorded and says what failed and what is left", async () => {
  const dir = await exchange();
  const start = await count(dir);
  const real = realGit(dir);
  let commits = 0;
  const git: Exec = (args) =>
    args[0] === "commit" && ++commits === 2
      ? Promise.resolve({ code: 1, stdout: "", stderr: "fatal: disk full" })
      : real(args);
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { git, swamp: capture([R42]).swamp, hc: never, herdrApp: never }),
  );
  assertEquals(await count(dir), start + 1);
  assertEquals(await porcelain(dir), "");
  assertEquals(await exists(`${dir}/${H42}/syn-ack.md`), false);
  const hand = await head(dir);
  for (
    const part of [
      "Handed",
      hand.slice(0, 7),
      "Claiming",
      "failed",
      "disk full",
      "claim it and start its lead",
      AGAIN,
    ]
  ) {
    assertStringIncludes(answer.text, part);
  }
});

Deno.test("O-steps: hc run failing after the claim keeps the hand and the claim and says what is left", async () => {
  const dir = await exchange();
  const start = await count(dir);
  const one = oneDeps(dir, {
    hc: leadHc({ run: { code: 1, stdout: "", stderr: "server busy" } }),
  });
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    one.deps,
  );
  assertEquals(await count(dir), start + 2);
  assertEquals(await exists(`${dir}/${R42_RECORD}`), false);
  assertEquals(await porcelain(dir), "");
  assertEquals(one.herdr.calls, []);
  for (
    const part of ["Handed", "Claimed", "server busy", "start its lead", AGAIN]
  ) {
    assertStringIncludes(answer.text, part);
  }
});

Deno.test("O-PR5: a lead waiting at a dialog gets its tab first, and its screen is read within 3 s", async () => {
  const dir = await exchange();
  const log: string[] = [];
  const lead = leadHc({
    run: ok({
      address: "t9",
      name: LEAD_NAME,
      first_message: { sent: false, reason: "t9 is blocked (permission)" },
      state: "live",
    }),
    screen: "Do you trust this folder?\n ❯ Yes, I trust this folder\n",
  });
  const logged: Exec = (args, t) => {
    log.push(`hc ${args[0]}`);
    return lead.hc(args, t);
  };
  const herdr = fakeHerdr({ log });
  const answer = await handAndStartLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, {
      swamp: capture([R42]).swamp,
      hc: logged,
      herdrApp: herdr.herdrApp,
      sleep: () => Promise.resolve(),
    }),
  );
  assert(log.indexOf("herdr-app do") < log.indexOf("hc read"), log.join(","));
  const readAt = lead.calls.findIndex((c) => c[0] === "read");
  assertEquals(lead.timeouts[readAt], 3000);
  assertStringIncludes(answer.text, `tab "${TAB}"`);
  assertStringIncludes(answer.text, "dialog");
  assertStringIncludes(answer.text, "Yes, I trust this folder");
  assertEquals(await firstLine(dir, R42_RECORD), "terminal: t9");
});

Deno.test("O: without leadTemplate or leadCwd nothing is read, handed or started", async () => {
  const dir = await exchange();
  const answer = await handAndStartLead(
    { number: 42 },
    settings(dir),
    deps(dir),
  );
  assertEquals(answer.items, []);
  assertStringIncludes(answer.text, "leadTemplate");
  assertStringIncludes(answer.text, "Nothing was started");
  assertEquals(await count(dir), 1);
});

Deno.test("O: handAndStartLead writes a result its schema accepts", async () => {
  const dir = await exchange();
  const one = oneDeps(dir);
  using _ = stub(behaviour, "deps", () => one.deps);
  const method = model.methods.handAndStartLead;
  let written: Record<string, unknown> = {};
  await method.execute(method.arguments.parse({ number: 42 }), {
    globalArgs: leadSettings(dir),
    writeResource: (_s: string, n: string, d: Record<string, unknown>) => {
      written = d;
      return Promise.resolve({ name: n });
    },
  });
  assertEquals(ResultSchema.safeParse(written).success, true);
  assertEquals((written.args as Record<string, unknown>).number, 42);
  assertEquals(typeof written.text, "string");
  assertEquals(method.arguments.safeParse({ number: 0 }).success, false);
});

Deno.test("a desk on 2026.12.05.1 upgrades to 2026.12.09.1 with its settings unchanged", () => {
  const upgrades = (model as {
    upgrades: {
      toVersion: string;
      upgradeAttributes: (
        old: Record<string, unknown>,
      ) => Record<string, unknown>;
    }[];
  }).upgrades;
  const last = upgrades[2];
  assertEquals(last.toVersion, "2026.12.09.1");
  const old = {
    exchangeDir: "/srv/exchange",
    captureRepoDir: "/srv/desk",
    captureAs: "owner@example.com",
    sender: "capture",
    hcBin: "hc",
    agentTemplate: "claude-reviewer",
    agentCwd: "/srv/desk",
    leadTemplate: "claude-lead",
    leadCwd: "/srv/builder",
  };
  assertEquals(last.upgradeAttributes({ ...old }), old);
  assertEquals(upgrades[3].toVersion, "2026.12.18.1");
  assertEquals(upgrades[3].upgradeAttributes({ ...old }), old);
  // 2026.12.18.2 brings handAndStartLead back to a desk on 2026.12.18.1.
  assertEquals(upgrades[4].toVersion, "2026.12.18.2");
  assertEquals(upgrades[4].upgradeAttributes({ ...old }), old);
  // 2026.12.23.1 adds the queue type beside this one and changes no setting.
  assertEquals(upgrades[5].toVersion, "2026.12.23.1");
  assertEquals(upgrades[5].upgradeAttributes({ ...old }), old);
  // 2026.12.24.1 changes how startLead runs, not its settings.
  assertEquals(upgrades[6].toVersion, "2026.12.24.1");
  assertEquals(upgrades[6].upgradeAttributes({ ...old }), old);
  // 2026.12.24.2 changes how two methods behave, not the settings.
  assertEquals(upgrades[7].toVersion, "2026.12.24.2");
  assertEquals(upgrades[7].upgradeAttributes({ ...old }), old);
  // 2026.12.24.3 changes how git runs and adds cancel, not the settings.
  assertEquals(upgrades[8].toVersion, "2026.12.24.3");
  assertEquals(upgrades[8].upgradeAttributes({ ...old }), old);
  // 2026.12.26.1 moves a picked-up request to building, not the settings.
  assertEquals(upgrades[9].toVersion, "2026.12.26.1");
  assertEquals(upgrades[9].upgradeAttributes({ ...old }), old);
  // 2026.12.27.1 adds terminals and giveTab, not settings.
  assertEquals(upgrades[10].toVersion, "2026.12.27.1");
  assertEquals(upgrades[10].upgradeAttributes({ ...old }), old);
  // 2026.12.27.2 adds question, decision and receipt, not settings.
  assertEquals(upgrades[11].toVersion, "2026.12.27.2");
  assertEquals(upgrades[11].upgradeAttributes({ ...old }), old);
  // 2026.12.27.3 adds startTimeoutMs, left unset on an existing desk.
  assertEquals(upgrades[12].toVersion, "2026.12.27.3");
  assertEquals(upgrades[12].upgradeAttributes({ ...old }), old);
  assertEquals(
    "startTimeoutMs" in upgrades[12].upgradeAttributes({ ...old }),
    false,
  );
  // 2026.12.27.4 adds reviewRound, not settings.
  assertEquals(upgrades[13].toVersion, "2026.12.27.4");
  assertEquals(upgrades[13].upgradeAttributes({ ...old }), old);
  // 2026.12.27.5 shortens invokeAndParse's check-in, not settings.
  assertEquals(upgrades[14].toVersion, "2026.12.27.5");
  assertEquals(upgrades[14].upgradeAttributes({ ...old }), old);
  // 2026.12.27.6 reads a run stopped at its bound as out of time, not settings.
  assertEquals(upgrades[15].toVersion, "2026.12.27.6");
  assertEquals(upgrades[15].upgradeAttributes({ ...old }), old);
  // 2026.12.28.1 adds tests and docs for request 44e19b0f v3, not settings.
  assertEquals(upgrades[16].toVersion, "2026.12.28.1");
  assertEquals(upgrades[16].upgradeAttributes({ ...old }), old);
});

// ------------------------------------- #233: terminals, their tabs, a recipe

/** An hc whose ls lists these terminals by role, and whose get shows argv. */
function terminalsHc(
  byRole: Record<string, string[]>,
  running: Record<string, string[] | null>,
  get: Record<string, Out> = {},
) {
  const calls: string[][] = [];
  const hc: Exec = (args) => {
    calls.push(args);
    if (args[0] === "ls") {
      const role = /^role=(.+)$/.exec(args[3] ?? "")?.[1] ?? "";
      const listed = (byRole[role] ?? []).map((a) => lsEntry(a, `name-${a}`));
      return Promise.resolve(ok({ hidden_finished: 0, terminals: listed }));
    }
    if (args[0] === "get") {
      const a = args[1];
      if (a in get) return Promise.resolve(get[a]);
      return Promise.resolve(
        a in running ? terminalAt(a, running[a]) : NOT_FOUND,
      );
    }
    return Promise.resolve({ code: 1, stdout: "", stderr: "unexpected" });
  };
  return { hc, calls };
}

const LEADS_ALIVE = "workflow-agent-exchange-recipe-leads-alive.yaml";
const NO_TERMINALS = "No lead or helper terminals.";
const CLAUDE = ["/usr/local/bin/claude"];

/** Two lead records: #42 v1 names t9, #43 v1 names t3. */
async function twoRecords(dir: string) {
  await handWritten(
    dir,
    RECORD(42, 1),
    "terminal: t9\nclaude-lead lead started by startLead\n",
  );
  await handWritten(
    dir,
    RECORD(43, 1),
    "terminal: t3\nclaude-lead lead started by startLead\n",
  );
}

Deno.test("AC1/AC3: each lead and helper terminal is reported live or not, with its record and its tab", async () => {
  const dir = await exchange();
  await twoRecords(dir);
  const before = await head(dir);
  // t9: a live lead with a record. t7: a lead back at its shell, no record.
  // t3: a recorded lead hc no longer has. t5: a live helper.
  const { hc, calls } = terminalsHc(
    { lead: ["t9", "t7"], helper: ["t5"] },
    { t9: CLAUDE, t7: ["-zsh"], t5: CLAUDE },
  );
  const herdr = fakeHerdr({ ls: [windowShowing("t9")] });
  const answer = await terminals(
    settings(dir),
    deps(dir, { hc, herdrApp: herdr.herdrApp }),
  );
  const NONE = "no tab (the Herdr window shows it in no tab)";
  assertEquals(answer.text.split("\n"), [
    `t3 (lead): not live, request #43, record ${RECORD(43, 1)}, ${NONE}.`,
    `t7 (lead): not live, no record, ${NONE}.`,
    `t9 (lead): live, request #42, record ${RECORD(42, 1)}, tab "${TAB}".`,
    `t5 (helper): live, no record, ${NONE}.`,
  ]);
  assertEquals(answer.terminals?.map((t) => [t.address, t.role, t.live]), [
    ["t3", "lead", false],
    ["t7", "lead", false],
    ["t9", "lead", true],
    ["t5", "helper", true],
  ]);
  const t9 = answer.terminals!.find((t) => t.address === "t9")!;
  assertEquals(t9.records, [RECORD(42, 1)]);
  assertEquals(t9.requests, [42]);
  assertEquals(t9.tab, TAB);
  // Read only: two hc ls, one hc get each, one window read, no exchange change.
  assertEquals(
    calls.filter((c) => c[0] === "ls").map((c) => c.slice(1)),
    [["--json", "--label", "role=lead"], ["--json", "--label", "role=helper"]],
  );
  assertEquals(calls.filter((c) => c[0] !== "ls" && c[0] !== "get"), []);
  assertEquals(
    calls.filter((c) => c[0] === "get").map((c) => c[1]).sort(),
    ["t3", "t5", "t7", "t9"],
  );
  assertEquals(herdr.calls, [["ls"]]);
  assertEquals(await head(dir), before);
  assertEquals(await porcelain(dir), "");
});

Deno.test("AC3: with the Herdr window closed every terminal has no tab, and says why", async () => {
  const dir = await exchange();
  const { hc } = terminalsHc({ lead: ["t9"], helper: ["t5"] }, {
    t9: CLAUDE,
    t5: null,
  });
  const answer = await terminals(settings(dir), deps(dir, { hc }));
  const lines = answer.text.split("\n");
  assertEquals(lines.length, 2);
  assertMatch(
    lines[0],
    /^t9 \(lead\): live, no record, no tab \(the Herdr window couldn't be read: .*not open.*\)\.$/,
  );
  assertMatch(
    lines[1],
    /^t5 \(helper\): not live, no record, no tab \(the Herdr window couldn't be read: /,
  );
  for (const t of answer.terminals!) {
    assertEquals(t.tab, null);
    assertStringIncludes(t.why ?? "", "not open");
  }
});

Deno.test("AC5: with no lead or helper terminal the answer is the whenEmpty line exactly", async () => {
  const dir = await exchange();
  const { hc } = terminalsHc({}, {});
  const answer = await terminals(
    settings(dir),
    deps(dir, { hc, herdrApp: fakeHerdr().herdrApp }),
  );
  assertEquals(answer.text, NO_TERMINALS);
  assertEquals(answer.terminals, []);
});

Deno.test("AC1: an hc ls that fails is reported, and nothing is changed", async () => {
  const dir = await exchange();
  const hc: Exec = () =>
    Promise.resolve({ code: 2, stdout: "", stderr: "hc: server down" });
  const answer = await terminals(settings(dir), deps(dir, { hc }));
  assertStringIncludes(answer.text, "server down");
  assertEquals(answer.terminals, []);
});

Deno.test("AC4: asked, a live terminal with no tab gets one, and the read-back names it", async () => {
  const dir = await exchange();
  const { hc } = terminalsHc({}, { t9: CLAUDE });
  const herdr = fakeHerdr({ ls: [windowShowing(), windowShowing("t9")] });
  const answer = await giveTab(
    { terminal: "t9" },
    settings(dir),
    deps(dir, { hc, herdrApp: herdr.herdrApp }),
  );
  assertEquals(herdr.calls, [["ls"], KEEP("t9"), ["ls"]]);
  assertEquals(
    answer.text,
    `t9 now has its own tab in the Herdr window: "${TAB}", as the window reads back.`,
  );
});

Deno.test("AC4: a terminal that isn't live, or is already shown, is left as it is", async () => {
  const dir = await exchange();
  for (
    const [running, shown, expected] of [
      [
        ["-zsh"],
        windowShowing(),
        "t9 is not live, so it gets no tab. Nothing changed.",
      ],
      [
        null,
        windowShowing(),
        "t9 is not live, so it gets no tab. Nothing changed.",
      ],
      [
        CLAUDE,
        windowShowing("t9"),
        `t9 is already in the Herdr window, tab "${TAB}". Nothing changed.`,
      ],
    ] as Array<[string[] | null, Out, string]>
  ) {
    const { hc } = terminalsHc({}, { t9: running });
    const herdr = fakeHerdr({ ls: [shown] });
    const answer = await giveTab(
      { terminal: "t9" },
      settings(dir),
      deps(dir, { hc, herdrApp: herdr.herdrApp }),
    );
    assertEquals(answer.text, expected);
    assertEquals(herdr.calls.some((c) => c[0] === "do"), false, expected);
  }
  // A terminal hc doesn't have at all.
  const { hc } = terminalsHc({}, {});
  const herdr = fakeHerdr();
  const gone = await giveTab(
    { terminal: "t4" },
    settings(dir),
    deps(dir, { hc, herdrApp: herdr.herdrApp }),
  );
  assertEquals(
    gone.text,
    "t4 is not live, so it gets no tab. Nothing changed.",
  );
  assertEquals(herdr.calls, []);
});

Deno.test("AC4: a keep the read-back doesn't show is not reported as a tab", async () => {
  const dir = await exchange();
  const { hc } = terminalsHc({}, { t9: CLAUDE });
  const herdr = fakeHerdr({ ls: [windowShowing()] });
  const answer = await giveTab(
    { terminal: "t9" },
    settings(dir),
    deps(dir, { hc, herdrApp: herdr.herdrApp, sleep: () => Promise.resolve() }),
  );
  assertEquals(herdr.calls.filter((c) => c[0] === "do"), [KEEP("t9")]);
  assertStringIncludes(answer.text, "t9 has no tab");
  assertStringIncludes(answer.text, "doesn't list it yet");
  assertStringIncludes(answer.text, "hc attach t9");
  // With the window closed, nothing is kept.
  const closed = await giveTab(
    { terminal: "t9" },
    settings(dir),
    deps(dir, { hc }),
  );
  assertStringIncludes(closed.text, "couldn't be read");
  assertStringIncludes(closed.text, "Nothing changed.");
});

Deno.test("AC4: giveTab takes only a terminal address", () => {
  const args = model.methods.giveTab.arguments;
  assertEquals(args.safeParse({ terminal: "t9" }).success, true);
  assertEquals(args.safeParse({ terminal: "--all" }).success, false);
  assertEquals(args.safeParse({ terminal: "a b" }).success, false);
  assertEquals(args.safeParse({}).success, false);
});

Deno.test("AC5: 'are the leads alive' reaches only the leads-alive recipe, which reports and never gives a tab", async () => {
  const recipes = await Promise.all(
    [...RECIPES, START_LEAD, LEADS_ALIVE].map(recipe),
  );
  const reach = (phrase: string) =>
    recipes.filter((r) =>
      new RegExp(`^(?:${r.tag.pattern})$`, "i").test(phrase)
    ).map((r) => r.file);
  for (
    const phrase of [
      "are the leads alive",
      "Are the leads alive?",
      "are the leads and helpers alive",
    ]
  ) {
    assertEquals(reach(phrase), [LEADS_ALIVE], phrase);
  }
  for (const phrase of ["are the leads dead", "is the lead alive now"]) {
    assertEquals(reach(phrase), [], phrase);
  }
  assertEquals(reach("hand #42 to factory"), [RECIPES[0]]);
  assertEquals(reach("pick up the last thing from capture"), [RECIPES[1]]);
  assertEquals(reach("start a factory lead for #42"), [START_LEAD]);

  const r = recipes.at(-1)!;
  assertEquals(r.steps.map((s) => s.task.methodName), ["terminals"]);
  assertEquals(r.steps[0].task.modelIdOrName, "agent-exchange-model");
  assertEquals(r.tag.id, "agent-exchange-leads-alive");
  assertEquals(r.tag.extension, "@puddleworks/agent-exchange");
  assertEquals(r.tag.dataName, "result");
  assertEquals(r.tag.template, "{text}");
  assertEquals(r.tag.inputs, {});
  assertEquals(r.tag.empty, NO_TERMINALS);
  // Y658: no source link, and no local address anywhere in the file.
  assertEquals("source" in r.tag, false);
  const text = await Deno.readTextFile(
    new URL(`../../workflows/${LEADS_ALIVE}`, import.meta.url),
  );
  for (const local of ["127.0.0.1", "localhost", "[::1]", "0.0.0.0"]) {
    assertEquals(text.includes(local), false, local);
  }
  assert(r.wf.tags.maxReruns);
  assert(r.wf.tags.maxWallClock);
  const manifest = parse(
    await Deno.readTextFile(new URL("../../manifest.yaml", import.meta.url)),
  ) as { workflows: string[] };
  assert(manifest.workflows.includes(LEADS_ALIVE));
});

Deno.test("AC1/AC4: terminals and giveTab write a result their schema accepts", async () => {
  const dir = await exchange();
  await twoRecords(dir);
  const { hc } = terminalsHc({ lead: ["t9"] }, { t9: CLAUDE });
  using _ = stub(
    behaviour,
    "deps",
    () => deps(dir, { hc, herdrApp: fakeHerdr().herdrApp }),
  );
  for (
    const [name, input] of [
      ["terminals", {}],
      ["giveTab", { terminal: "t9" }],
    ] as Array<[keyof typeof model.methods, Record<string, unknown>]>
  ) {
    const method = model.methods[name] as unknown as {
      arguments: { parse: (v: unknown) => Record<string, unknown> };
      execute: (a: unknown, c: unknown) => Promise<{ dataHandles: unknown[] }>;
    };
    let written: Record<string, unknown> = {};
    await method.execute(method.arguments.parse(input), {
      globalArgs: settings(dir),
      writeResource: (_s: string, n: string, d: Record<string, unknown>) => {
        written = d;
        return Promise.resolve({ name: n });
      },
    });
    assertEquals(ResultSchema.safeParse(written).success, true, name);
    assertEquals(written.args, input, name);
    assertEquals(typeof written.text, "string", name);
  }
});

Deno.test("AC2: an agent stuck on the trust prompt is reported as blocked at once, not after the turn's timeout", async () => {
  const dir = await exchange();
  const { hc, calls } = fakeHc({
    run: { address: "t9", first_message: { sent: false, reason: "dialog" } },
    screen: "Do you trust the files in this folder?\n> 1. Yes\n  2. No",
  });
  const started = Date.now();
  const err = await assertRejects(
    () =>
      invokeAndParse(
        { prompt: "p", tags: {}, wallTimeoutMs: 3_600_000 },
        settings(dir),
        deps(dir, { hc, limits: { waitSeconds: 60, totalMs: 25 * 60_000 } }),
      ),
    Error,
  );
  assert(Date.now() - started < 60_000);
  assertStringIncludes(
    err.message,
    "waiting at a dialog before its first message",
  );
  assertStringIncludes(err.message, "trust the files");
  // It never waits on the agent, and it never answers the dialog.
  assertEquals(verbs(calls), ["run", "read", "kill", "rm"]);
});

Deno.test("AC2: a blocked status ends the turn on the first wait, which is at most a minute", async () => {
  const dir = await exchange();
  const { hc, calls } = fakeHc({
    waits: [{ ...DONE, status: "blocked" }, CHECK_IN],
    screen: "Do you trust the files in this folder?\n 1. Yes",
  });
  await assertRejects(
    () =>
      invokeAndParse(
        { prompt: "p", tags: {}, wallTimeoutMs: 3_600_000 },
        settings(dir),
        deps(dir, { hc, limits: { waitSeconds: 60, totalMs: 25 * 60_000 } }),
      ),
    Error,
    "waiting at a prompt",
  );
  const waits = calls.filter((c) => c[0] === "wait");
  assertEquals(waits.length, 1);
  assert(Number(waits[0][waits[0].indexOf("--timeout") + 1]) <= 60);
  assertEquals(calls.some((c) => c[0] === "send"), false);
});

Deno.test("AC2: a blocked agent is reported within 44 s even when every hc call runs to its bound", async () => {
  // The instance's real check-in, not a test value.
  const dir = await exchange();
  const waitSeconds = behaviour.deps(settings(dir)).limits.waitSeconds;
  const bounded: Array<[string[], number]> = [];
  const { hc } = fakeHc({
    waits: [{ ...DONE, status: "blocked" }],
    screen: "Do you trust the files in this folder?\n 1. Yes",
  });
  const timed: Exec = (args, ms) => {
    // Each call's bound as the real hc runner applies it.
    if (args[0] !== "run") {
      bounded.push([args, hcTimeoutMs(args, ms, waitSeconds)]);
    }
    return hc(args, ms);
  };
  await assertRejects(
    () =>
      invokeAndParse(
        { prompt: "p", tags: {}, wallTimeoutMs: 3_600_000 },
        settings(dir),
        deps(dir, {
          hc: timed,
          limits: { waitSeconds, totalMs: 25 * 60_000 },
        }),
      ),
    Error,
    "waiting at a prompt",
  );
  // hc answers blocked by the check-in, at worst just inside the wait's bound
  // (check-in + 5 s); then the screen read, kill and rm run to theirs, 3 s
  // each, before the turn fails: 44 s at worst.
  assertEquals(bounded.map(([a]) => a[0]), ["wait", "read", "kill", "rm"]);
  const worst = bounded.reduce((sum, [, ms]) => sum + ms, 0);
  assert(worst <= 44_000, `worst case ${worst} ms`);
});

Deno.test("AC2: a wait cut at its bound fails the turn as an hc failure, with only kill and rm after it", async () => {
  const dir = await exchange();
  const waitSeconds = behaviour.deps(settings(dir)).limits.waitSeconds;
  const bounded: Array<[string[], number]> = [];
  const { hc } = fakeHc({});
  const timed: Exec = (args, ms) => {
    if (args[0] !== "run") {
      bounded.push([args, hcTimeoutMs(args, ms, waitSeconds)]);
    }
    // exec reports a call cut at its bound as exit -1.
    return args[0] === "wait"
      ? Promise.resolve({ code: -1, stdout: "", stderr: "" })
      : hc(args, ms);
  };
  await assertRejects(
    () =>
      invokeAndParse(
        { prompt: "p", tags: {}, wallTimeoutMs: 3_600_000 },
        settings(dir),
        deps(dir, {
          hc: timed,
          limits: { waitSeconds, totalMs: 25 * 60_000 },
        }),
      ),
    Error,
    "hc wait failed",
  );
  assertEquals(bounded.map(([a]) => a[0]), ["wait", "kill", "rm"]);
  assertEquals(bounded.reduce((sum, [, ms]) => sum + ms, 0), 41_000);
  // The docs say which calls follow each case.
  const root = new URL("../../", import.meta.url);
  for (
    const file of [
      "README.md",
      "docs/adr/0015-a-blocked-agent-is-reported-within-44-seconds.md",
      "docs/herdr-commands.md",
    ]
  ) {
    const text = (await Deno.readTextFile(new URL(file, root))).replace(
      /\s+/g,
      " ",
    );
    assertStringIncludes(
      text,
      "a cut wait goes straight to `hc kill` and `hc rm`",
      file,
    );
    assert(
      !/Either way,? (the turn then reads|the screen read|`hc read`)/.test(
        text,
      ),
      file,
    );
  }
});

Deno.test("AC2: a blocked reviewer in a review round is reported within 47 s, with its one more hc get", async () => {
  const dir = await exchange();
  const waitSeconds = behaviour.deps(settings(dir)).limits.waitSeconds;
  const bounded: Array<[string[], number]> = [];
  const { hc } = roundHc({
    waits: [{ ...DONE, status: "blocked" }],
    screen: "Do you trust the files in this folder?\n 1. Yes",
  });
  const timed: Exec = (args, ms) => {
    if (args[0] !== "run") {
      bounded.push([args, hcTimeoutMs(args, ms, waitSeconds)]);
    }
    return hc(args, ms);
  };
  const out = await reviewRound(
    roundArgs(),
    settings(dir),
    deps(dir, { hc: timed, limits: { waitSeconds, totalMs: 25 * 60_000 } }),
  );
  assertStringIncludes(out.round!.failed!, "waiting at a prompt");
  assertEquals(bounded.map(([a]) => a[0]), [
    "wait",
    "read",
    "kill",
    "rm",
    "get",
  ]);
  const worst = bounded.reduce((sum, [, ms]) => sum + ms, 0);
  assert(worst <= 47_000, `worst case ${worst} ms`);
});

// ------------------------------------- #233 review round (AX-1 to AX-4)

/** hc get for a name: hc answers with the terminal's own address. */
const byName = (address: string, argv: string[] | null) =>
  ok({
    address,
    name: "lead-42",
    state: "live",
    foreground: argv ? { argv, cwd: "/b", name: argv[0], pid: 1 } : null,
  });

Deno.test("AX-1: giveTab given a terminal's name looks up and keeps the address hc answers with", async () => {
  const dir = await exchange();
  // Shown already: nothing is kept.
  const shown = terminalsHc({}, {}, { "lead-42": byName("t9", CLAUDE) });
  const herdr = fakeHerdr({ ls: [windowShowing("t9")] });
  const answer = await giveTab(
    { terminal: "lead-42" },
    settings(dir),
    deps(dir, { hc: shown.hc, herdrApp: herdr.herdrApp }),
  );
  assertEquals(herdr.calls.some((c) => c[0] === "do"), false);
  assertEquals(
    answer.text,
    `lead-42 (t9) is already in the Herdr window, tab "${TAB}". Nothing changed.`,
  );
  // Not shown: the keep names the address, and the read-back finds it.
  const bare = terminalsHc({}, {}, { "lead-42": byName("t9", CLAUDE) });
  const kept = fakeHerdr({ ls: [windowShowing(), windowShowing("t9")] });
  const given = await giveTab(
    { terminal: "lead-42" },
    settings(dir),
    deps(dir, { hc: bare.hc, herdrApp: kept.herdrApp }),
  );
  assertEquals(kept.calls, [["ls"], KEEP("t9"), ["ls"]]);
  assertEquals(
    given.text,
    `lead-42 (t9) now has its own tab in the Herdr window: "${TAB}", as the window reads back.`,
  );
});

Deno.test("AX-2/AX-3: giveTab refuses, on one line, when hc get fails or isn't JSON; nothing is kept", async () => {
  const dir = await exchange();
  for (
    const [out, says] of [
      [
        { code: 1, stdout: "", stderr: "hc: down\nline2" },
        "hc get failed (hc: down line2)",
      ],
      [{ code: 0, stdout: "not json", stderr: "" }, "did not answer in JSON"],
    ] as Array<[Out, string]>
  ) {
    const { hc } = terminalsHc({}, {}, { t9: out });
    const herdr = fakeHerdr();
    const answer = await giveTab(
      { terminal: "t9" },
      settings(dir),
      deps(dir, { hc, herdrApp: herdr.herdrApp }),
    );
    assertEquals(herdr.calls, [], says);
    assertStringIncludes(answer.text, says);
    assertMatch(
      answer.text,
      /^Can't tell whether t9 is live: .* Nothing changed\.$/,
    );
    assertEquals(answer.text.includes("\n"), false, says);
    assertEquals(answer.text.includes("Nothing was started"), false, says);
  }
});

Deno.test("AX-3/AX-4: one failing hc get makes terminals report nothing, on one line", async () => {
  const dir = await exchange();
  const { hc } = terminalsHc({ lead: ["t9", "t7"] }, { t9: CLAUDE }, {
    t7: { code: 1, stdout: "", stderr: "hc: busy\nline2" },
  });
  const answer = await terminals(
    settings(dir),
    deps(dir, { hc, herdrApp: fakeHerdr().herdrApp }),
  );
  assertEquals(
    answer.text,
    "Couldn't report the lead and helper terminals: Can't tell whether t7 is live: hc get failed (hc: busy line2).",
  );
  assertEquals(answer.terminals, []);
});

Deno.test("AX-4: a terminal is reported once: lead before helper, its label before a record, its first tab", async () => {
  const dir = await exchange();
  // t5 is a labelled helper a record names; t9 is labelled lead and helper.
  await handWritten(dir, RECORD(42, 1), "terminal: t5\nx\n");
  await handWritten(dir, RECORD(43, 1), "terminal: t9\nx\n");
  await handWritten(dir, RECORD(44, 1), "terminal: t9\nx\n");
  // A record line that isn't an address is not a terminal.
  await handWritten(dir, RECORD(45, 1), "terminal: -rf\nx\n");
  const { hc, calls } = terminalsHc(
    { lead: ["t9"], helper: ["t9", "t5"] },
    { t9: CLAUDE, t5: CLAUDE },
  );
  const window = ok({
    spaces: [{
      name: "Puddleworks",
      tabs: [
        { name: "first", terminals: [{ terminal: "t9" }] },
        { name: "second", terminals: [{ terminal: "t9" }, { terminal: "t5" }] },
      ],
    }],
  });
  const answer = await terminals(
    settings(dir),
    deps(dir, { hc, herdrApp: fakeHerdr({ ls: [window] }).herdrApp }),
  );
  assertEquals(
    answer.terminals!.map((t) => [t.address, t.role, t.tab, t.requests]),
    [
      ["t9", "lead", "Puddleworks / first", [43, 44]],
      ["t5", "helper", "Puddleworks / second", [42]],
    ],
  );
  assertEquals(answer.terminals![0].records, [RECORD(43, 1), RECORD(44, 1)]);
  assertEquals(calls.some((c) => c[0] === "get" && c[1] === "-rf"), false);
  assertEquals(answer.text.split("\n").length, 2);
});

Deno.test("AX-4: the terminals method writes its terminals field into the result", async () => {
  const dir = await exchange();
  await twoRecords(dir);
  const { hc } = terminalsHc({ lead: ["t9"] }, { t9: CLAUDE });
  using _ = stub(
    behaviour,
    "deps",
    () => deps(dir, { hc, herdrApp: fakeHerdr().herdrApp }),
  );
  let written: Record<string, unknown> = {};
  await model.methods.terminals.execute({}, {
    globalArgs: settings(dir),
    writeResource: (_s: string, n: string, d: Record<string, unknown>) => {
      written = d;
      return Promise.resolve({ name: n });
    },
  });
  const direct = await terminals(
    settings(dir),
    deps(dir, { hc, herdrApp: fakeHerdr().herdrApp }),
  );
  assertEquals(written.terminals, direct.terminals);
  assertEquals((written.terminals as unknown[]).length, 2);
});

// ------------------------- #757: questions, decisions and receipts

const H1 = "workspaces/factory/in/from-capture/h1";
const filesIn = async (dir: string, rev = "HEAD") =>
  (await sh(dir, "show", "--name-only", "--format=", rev)).trim().split("\n");

Deno.test("Q-AC1: question, decision and receipt each commit one new file in the handoff's folder, and only it", async () => {
  const dir = await exchange();
  const s = settings(dir);
  const d = deps(dir);
  await open({ to: "factory", handoff: "h1", body: "Do it.\n" }, s, d);
  const before = await head(dir);

  const q = await question(
    { to: "factory", handoff: "h1", text: "Which port?" },
    s,
    d,
  );
  assertEquals(await filesIn(dir), [`${H1}/question-1.md`]);
  assertEquals(q.items[0].record, `${H1}/question-1.md`);
  assertEquals(q.items[0].commit, await head(dir));
  assertStringIncludes(
    await Deno.readTextFile(`${dir}/${H1}/question-1.md`),
    "Which port?",
  );
  assertEquals(
    q.text,
    `Asked question 1 on ${H1}: ${H1}/question-1.md (exchange commit ${
      (await head(dir)).slice(0, 7)
    }).`,
  );

  const dec = await decision(
    { to: "factory", handoff: "h1", question: 1, text: "Port 3002." },
    s,
    d,
  );
  assertEquals(await filesIn(dir), [`${H1}/decision-1.md`]);
  const decided = await Deno.readTextFile(`${dir}/${H1}/decision-1.md`);
  assertStringIncludes(decided, "answers: question-1.md");
  assertStringIncludes(decided, "Port 3002.");
  assertStringIncludes(dec.text, "answering question-1.md");

  const rec = await receipt(
    { to: "factory", handoff: "h1", text: "Got the spec." },
    s,
    d,
  );
  assertEquals(await filesIn(dir), [`${H1}/receipt-1.md`]);
  assertStringIncludes(rec.text, `${H1}/receipt-1.md`);

  assertEquals(await porcelain(dir), "");
  assertEquals(await count(dir), 5);
  await sh(dir, "merge-base", "--is-ancestor", before, "HEAD");
});

Deno.test("Q-AC1: a claimed handoff takes records too, and a decision may answer no question", async () => {
  const dir = await exchange();
  const s = settings(dir);
  const d = deps(dir);
  await open({ to: "factory", handoff: "h1", body: "x" }, s, d);
  await claim({ to: "factory", handoff: "h1" }, s, d);
  await decision({ to: "factory", handoff: "h1", text: "Use Deno." }, s, d);
  assertEquals(await filesIn(dir), [`${H1}/decision-1.md`]);
  const text = await Deno.readTextFile(`${dir}/${H1}/decision-1.md`);
  assertEquals(text.includes("answers:"), false);
});

Deno.test("Q-AC2: the next record gets the next number, and no existing file is overwritten", async () => {
  const dir = await exchange();
  const s = settings(dir);
  const d = deps(dir);
  await open({ to: "factory", handoff: "h1", body: "x" }, s, d);
  await question({ to: "factory", handoff: "h1", text: "one" }, s, d);
  await question({ to: "factory", handoff: "h1", text: "two" }, s, d);
  assertEquals(await filesIn(dir), [`${H1}/question-2.md`]);
  // Someone's question-3.md, written but not committed, is skipped, not overwritten.
  await Deno.writeTextFile(`${dir}/${H1}/question-3.md`, "theirs\n");
  await question({ to: "factory", handoff: "h1", text: "four" }, s, d);
  assertEquals(await filesIn(dir), [`${H1}/question-4.md`]);
  assertEquals(
    await Deno.readTextFile(`${dir}/${H1}/question-3.md`),
    "theirs\n",
  );
  assertStringIncludes(
    await Deno.readTextFile(`${dir}/${H1}/question-1.md`),
    "one",
  );
  // Each kind counts by itself.
  await receipt({ to: "factory", handoff: "h1", text: "r" }, s, d);
  assertEquals(await filesIn(dir), [`${H1}/receipt-1.md`]);
  assertEquals(await porcelain(dir), `?? ${H1}/question-3.md\n`);
});

Deno.test("Q-AC3: no syn.md, a closed or cancelled handoff, an empty text and an unknown question are refused, and nothing is written", async () => {
  const dir = await exchange();
  const s = settings(dir);
  const d = deps(dir);
  await open({ to: "factory", handoff: "h1", body: "x" }, s, d);
  await open({ to: "factory", handoff: "done", body: "x" }, s, d);
  await handWritten(
    dir,
    "workspaces/factory/in/from-capture/done/syn-ack.md",
    "claimed\n",
  );
  await handWritten(
    dir,
    "workspaces/factory/in/from-capture/done/ack.md",
    "closed\n",
  );
  await open({ to: "factory", handoff: "gone", body: "x" }, s, d);
  await handWritten(
    dir,
    "workspaces/factory/in/from-capture/gone/cancel.md",
    "withdrawn\n",
  );
  // A folder with records but no syn.md is not a handoff.
  await handWritten(
    dir,
    "workspaces/factory/in/from-capture/nosyn/receipt-1.md",
    "stray\n",
  );
  const before = await head(dir);
  const cases: Array<[string, () => Promise<unknown>, string]> = [
    [
      "missing",
      () => question({ to: "factory", handoff: "nope", text: "q" }, s, d),
      "no handoff nope",
    ],
    [
      "no syn.md",
      () => receipt({ to: "factory", handoff: "nosyn", text: "r" }, s, d),
      "no handoff nosyn",
    ],
    [
      "closed",
      () => question({ to: "factory", handoff: "done", text: "q" }, s, d),
      "closed",
    ],
    [
      "closed decision",
      () => decision({ to: "factory", handoff: "done", text: "d" }, s, d),
      "closed",
    ],
    [
      "cancelled",
      () => receipt({ to: "factory", handoff: "gone", text: "r" }, s, d),
      "cancelled",
    ],
    [
      "empty",
      () => question({ to: "factory", handoff: "h1", text: "  \n" }, s, d),
      "empty",
    ],
    [
      "unknown question",
      () =>
        decision(
          { to: "factory", handoff: "h1", question: 4, text: "d" },
          s,
          d,
        ),
      "question-4.md",
    ],
    [
      "bad name",
      () => receipt({ to: "factory", handoff: "../h1", text: "r" }, s, d),
      "handoff",
    ],
  ];
  for (const [what, call, says] of cases) {
    const err = await assertRejects(call, Error, undefined, what);
    assertStringIncludes(err.message, says, what);
    assertEquals(await head(dir), before, what);
    assertEquals(await porcelain(dir), "", what);
  }
});

Deno.test("Q-AC4: a file someone else staged beforehand stays staged and out of every record's commit", async () => {
  const dir = await exchange();
  const s = settings(dir);
  const d = deps(dir);
  await open({ to: "factory", handoff: "h1", body: "x" }, s, d);
  await Deno.writeTextFile(`${dir}/other.md`, "someone else's\n");
  await sh(dir, "add", "other.md");
  // Their staged change to a file inside the handoff's folder, too.
  await Deno.writeTextFile(`${dir}/${H1}/notes.md`, "theirs\n");
  await sh(dir, "add", `${H1}/notes.md`);
  await question({ to: "factory", handoff: "h1", text: "q" }, s, d);
  assertEquals(await filesIn(dir), [`${H1}/question-1.md`]);
  await decision(
    { to: "factory", handoff: "h1", question: 1, text: "d" },
    s,
    d,
  );
  assertEquals(await filesIn(dir), [`${H1}/decision-1.md`]);
  await receipt({ to: "factory", handoff: "h1", text: "r" }, s, d);
  assertEquals(await filesIn(dir), [`${H1}/receipt-1.md`]);
  assertEquals(await porcelain(dir), `A  other.md\nA  ${H1}/notes.md\n`);
});

Deno.test("Q-AC5: list shows an open handoff's questions with no decision, and drops one once a decision names it", async () => {
  const dir = await exchange();
  const s = settings(dir);
  const d = deps(dir);
  await open({ to: "factory", handoff: "h1", body: "x" }, s, d);
  await open({ to: "factory", handoff: "quiet", body: "x" }, s, d);
  await question({ to: "factory", handoff: "h1", text: "a" }, s, d);
  await question({ to: "factory", handoff: "h1", text: "b" }, s, d);

  let answer = await list({ to: "factory" }, s, d);
  const h1 = () => answer.items.find((i) => i.name === "h1")!;
  assertEquals(h1().questions, ["question-1.md", "question-2.md"]);
  assertEquals(
    answer.items.find((i) => i.name === "quiet")!.questions,
    undefined,
  );
  assertStringIncludes(
    answer.text,
    `${H1} (from capture), unanswered: question-1.md, question-2.md`,
  );
  assertStringIncludes(
    answer.text,
    "workspaces/factory/in/from-capture/quiet (from capture)\n",
  );

  // A decision naming no question, or a receipt, answers nothing.
  await decision({ to: "factory", handoff: "h1", text: "general" }, s, d);
  await receipt({ to: "factory", handoff: "h1", text: "got it" }, s, d);
  answer = await list({ to: "factory" }, s, d);
  assertEquals(h1().questions, ["question-1.md", "question-2.md"]);

  await decision(
    { to: "factory", handoff: "h1", question: 2, text: "b!" },
    s,
    d,
  );
  answer = await list({ to: "factory" }, s, d);
  assertEquals(h1().questions, ["question-1.md"]);
  await decision(
    { to: "factory", handoff: "h1", question: 1, text: "a!" },
    s,
    d,
  );
  answer = await list({ to: "factory" }, s, d);
  assertEquals(h1().questions, undefined);
  assertStringIncludes(answer.text, `${H1} (from capture)`);
  assertEquals(answer.text.includes("unanswered"), false);
});

Deno.test("Q-AC5: only committed questions and decisions count", async () => {
  const dir = await exchange();
  const s = settings(dir);
  const d = deps(dir);
  await open({ to: "factory", handoff: "h1", body: "x" }, s, d);
  await question({ to: "factory", handoff: "h1", text: "a" }, s, d);
  // An answer written by hand but never committed doesn't count.
  await Deno.writeTextFile(
    `${dir}/${H1}/decision-1.md`,
    "decision 1 by capture\nanswers: question-1.md\n\nyes\n",
  );
  const answer = await list({ to: "factory" }, s, d);
  assertEquals(answer.items[0].questions, ["question-1.md"]);
});

Deno.test("AX757-2: only a decision's own answers line counts, not one in its text", async () => {
  const dir = await exchange();
  const s = settings(dir);
  const d = deps(dir);
  await open({ to: "factory", handoff: "h1", body: "x" }, s, d);
  await question({ to: "factory", handoff: "h1", text: "a" }, s, d);
  // A decision answering no question, whose text has an answers line for an
  // asked question, leaves it unanswered.
  await decision(
    {
      to: "factory",
      handoff: "h1",
      text: "general\nanswers: question-1.md\n",
    },
    s,
    d,
  );
  // One naming a question not yet asked, which decision itself would refuse,
  // doesn't answer it once it is asked either.
  await decision(
    {
      to: "factory",
      handoff: "h1",
      text: "answers: question-2.md",
    },
    s,
    d,
  );
  await question({ to: "factory", handoff: "h1", text: "b" }, s, d);
  let answer = await list({ to: "factory" }, s, d);
  assertEquals(answer.items[0].questions, ["question-1.md", "question-2.md"]);
  // A decision made with question: 1 still answers it.
  await decision(
    { to: "factory", handoff: "h1", question: 1, text: "a!" },
    s,
    d,
  );
  answer = await list({ to: "factory" }, s, d);
  assertEquals(answer.items[0].questions, ["question-2.md"]);
});

Deno.test("AX716-F1: a decision written by hand with CRLF line ends still answers its question", async () => {
  const dir = await exchange();
  const s = settings(dir);
  const d = deps(dir);
  await open({ to: "factory", handoff: "h1", body: "x" }, s, d);
  await question({ to: "factory", handoff: "h1", text: "a" }, s, d);
  await question({ to: "factory", handoff: "h1", text: "b" }, s, d);
  await question({ to: "factory", handoff: "h1", text: "c" }, s, d);
  // Every line ends in CRLF.
  await handWritten(
    dir,
    `${H1}/decision-1.md`,
    "decision 1 by capture, t\r\nanswers: question-1.md\r\n\r\nyes\r\n",
  );
  // Only the answers line ends in \r.
  await handWritten(
    dir,
    `${H1}/decision-2.md`,
    "decision 2 by capture, t\nanswers: question-2.md\r\n\nyes\n",
  );
  const answer = await list({ to: "factory" }, s, d);
  assertEquals(answer.items[0].questions, ["question-3.md"]);
});

Deno.test("AX716-F3: open's body and cancel's reason are data too, as they are committed as given", () => {
  for (
    const [name, field] of [["open", "body"], ["cancel", "reason"]] as const
  ) {
    const shape = (model.methods[name].arguments as unknown as {
      shape: Record<
        string,
        { meta: () => Record<string, unknown> | undefined }
      >;
    }).shape;
    assertEquals(shape[field].meta()?.data, true, `${name}.${field}`);
  }
  // The other arguments stay evaluated, so a definition can still fill them.
  const open = (model.methods.open.arguments as unknown as {
    shape: Record<string, { meta: () => Record<string, unknown> | undefined }>;
  }).shape;
  assertEquals(open.to.meta()?.data, undefined);
});

Deno.test("AX757-4: question, decision and receipt take their text as data, so a swamp that honours data: true never evaluates it", () => {
  for (const name of ["question", "decision", "receipt"] as const) {
    const text = (model.methods[name].arguments as unknown as {
      shape: { text: { meta: () => Record<string, unknown> | undefined } };
    }).shape.text;
    const meta = text.meta();
    assertEquals(meta?.data, true, name);
    assertStringIncludes(String(meta?.description), "as given", name);
  }
});

Deno.test("Q-AC1: question, decision and receipt write a result their schema accepts", async () => {
  const dir = await exchange();
  using _ = stub(behaviour, "deps", () => deps(dir));
  await open(
    { to: "factory", handoff: "h1", body: "x" },
    settings(dir),
    deps(dir),
  );
  for (
    const [name, input] of [
      ["question", { to: "factory", handoff: "h1", text: "q" }],
      ["decision", { to: "factory", handoff: "h1", question: 1, text: "d" }],
      ["receipt", { to: "factory", handoff: "h1", text: "r" }],
      ["list", { to: "factory" }],
    ] as Array<[keyof typeof model.methods, Record<string, unknown>]>
  ) {
    const method = model.methods[name] as unknown as {
      arguments: { parse: (v: unknown) => Record<string, unknown> };
      execute: (a: unknown, c: unknown) => Promise<{ dataHandles: unknown[] }>;
    };
    let written: Record<string, unknown> = {};
    await method.execute(method.arguments.parse(input), {
      globalArgs: settings(dir),
      writeResource: (_s: string, n: string, d: Record<string, unknown>) => {
        written = d;
        return Promise.resolve({ name: n });
      },
    });
    assertEquals(ResultSchema.safeParse(written).success, true, name);
    assertEquals(typeof written.text, "string", name);
  }
  const args = model.methods.decision.arguments;
  assertEquals(
    args.safeParse({ to: "f", handoff: "h", question: 0, text: "d" }).success,
    false,
  );
  assertEquals(
    args.safeParse({ to: "f", handoff: "h", text: "d" }).success,
    true,
  );
});

Deno.test("AX757-1: a committed record deleted by hand but not committed is never written over", async () => {
  const dir = await exchange();
  const s = settings(dir);
  const d = deps(dir);
  await open({ to: "factory", handoff: "h1", body: "x" }, s, d);
  await question({ to: "factory", handoff: "h1", text: "one" }, s, d);
  await question({ to: "factory", handoff: "h1", text: "two" }, s, d);
  const blob = (await sh(dir, "rev-parse", `HEAD:${H1}/question-2.md`)).trim();
  await Deno.remove(`${dir}/${H1}/question-2.md`);
  const asked = await question(
    { to: "factory", handoff: "h1", text: "three" },
    s,
    d,
  );
  assertEquals(asked.items[0].record, `${H1}/question-3.md`);
  assertEquals(await filesIn(dir), [`${H1}/question-3.md`]);
  assertEquals(
    (await sh(dir, "rev-parse", `HEAD:${H1}/question-2.md`)).trim(),
    blob,
  );
  assertEquals(await porcelain(dir), ` D ${H1}/question-2.md\n`);
  // The committed question still counts as one a decision can answer.
  await decision(
    { to: "factory", handoff: "h1", question: 2, text: "yes" },
    s,
    d,
  );
  assertEquals(await filesIn(dir), [`${H1}/decision-1.md`]);
});

// ------------------------------- #777: how long a lead start may take

/** hc run that Herdr confirms only after `confirmMs`: a shorter bound cuts it. */
const slowRun = (confirmMs: number) => (timeoutMs?: number) =>
  timeoutMs !== undefined && timeoutMs >= confirmMs
    ? ok({
      address: "t9",
      name: LEAD_NAME,
      first_message: { sent: true, started: true, turn: 0 },
      state: "live",
    })
    : { code: -1, stdout: "", stderr: "hc: Signal timed out." };

/**
 * A stand-in hc that runs until it is stopped: it dies from the stop signal,
 * or catches it and exits 143 itself. Deno reports both as exit 143, as the
 * acceptance run's two stand-ins found (Y772 a).
 */
async function stoppedHcBin(
  form: "dies" | "catches" | "answers",
): Promise<string> {
  const path = `${await Deno.makeTempDir()}/hc`;
  // "answers" catches the stop and still prints an answer and exits 0.
  const onStop = form === "answers"
    ? "kill $p; echo late; exit 0"
    : "kill $p; echo stopping >&2; exit 143";
  await Deno.writeTextFile(
    path,
    form === "dies"
      ? "#!/bin/sh\nexec sleep 30\n"
      : `#!/bin/sh\nsleep 30 >/dev/null 2>&1 &\np=$!\ntrap '${onStop}' TERM\nwait $p\n`,
  );
  await Deno.chmod(path, 0o755);
  return path;
}

/** How soon a stand-in hc run is stopped, whatever bound startLead asks for. */
const STOP_MS = 300;

/** leadHc whose hc run is the real program `bin`, stopped after STOP_MS. */
function stoppedLeadHc(bin: string) {
  const inner = leadHc();
  const hc: Exec = (args, timeoutMs) =>
    args[0] === "run"
      ? (inner.calls.push(args),
        inner.timeouts.push(timeoutMs),
        exec(bin, args, STOP_MS))
      : inner.hc(args, timeoutMs);
  return { ...inner, hc };
}

/** leadHc whose hc run answers by the bound it is given. */
function timedLeadHc(answer: (timeoutMs?: number) => Out) {
  const inner = leadHc();
  const hc: Exec = (args, timeoutMs) =>
    args[0] === "run"
      ? (inner.calls.push(args),
        inner.timeouts.push(timeoutMs),
        Promise.resolve(answer(timeoutMs)))
      : inner.hc(args, timeoutMs);
  return { ...inner, hc };
}

Deno.test("S-AC1/S-AC4: a start Herdr confirms after 12 s gets its tab and record under the default 60 s", async () => {
  const dir = await exchange();
  await leadHandoff(dir, 42, 1, "claimed");
  const hc = timedLeadHc(slowRun(12_000));
  const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
  const herdr = fakeHerdr();
  // leadSettings has no startTimeoutMs, as an instance made before this version.
  assertEquals("startTimeoutMs" in leadSettings(dir), false);
  const answer = await startLead(
    { number: 42 },
    leadSettings(dir),
    deps(dir, { hc: hc.hc, swamp, herdrApp: herdr.herdrApp }),
  );
  assertEquals(hc.timeouts[hc.calls.findIndex((c) => c[0] === "run")], 60_000);
  assertStringIncludes(answer.text, `tab "${TAB}"`);
  assertEquals(await firstLine(dir, RECORD(42, 1)), "terminal: t9");
  assertEquals(hc.calls.some((c) => c[0] === "kill"), false);
  // The settings, parsed as swamp gives them, carry no startTimeoutMs either.
  const parsed = GlobalArgsSchema.parse(leadSettings(dir));
  assertEquals(parsed.startTimeoutMs, undefined);
});

Deno.test("S-AC2: a start never confirmed is ended and removed after the configured limit, and the answer names it", async () => {
  for (
    const [limit, says, form] of [
      [15_000, "15 s", "dies"],
      [600_000, "600 s", "catches"],
    ] as const
  ) {
    const dir = await exchange();
    await leadHandoff(dir, 42, 1, "claimed");
    const before = await head(dir);
    // A real hc run, stopped at its bound: Deno reports it as exit 143.
    const hc = stoppedLeadHc(await stoppedHcBin(form));
    const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
    const answer = await startLead(
      { number: 42 },
      { ...leadSettings(dir), startTimeoutMs: limit },
      deps(dir, { hc: hc.hc, swamp }),
    );
    const runAt = hc.calls.findIndex((c) => c[0] === "run");
    assertEquals(hc.timeouts[runAt], limit);
    assertEquals(hc.calls.slice(runAt + 1, runAt + 3), [
      ["kill", LEAD_NAME, "--json"],
      ["rm", LEAD_NAME, "--json"],
    ]);
    assertStringIncludes(answer.text, `within ${says} (startTimeoutMs)`);
    assertStringIncludes(answer.text, "Nothing was started");
    assertEquals(await head(dir), before);
    assertEquals(await exists(`${dir}/${RECORD(42, 1)}`), false);
  }
});

Deno.test("S-AC2: handAndStartLead waits the same configured limit", async () => {
  const dir = await exchange();
  const hc = timedLeadHc(slowRun(20_000));
  const one = oneDeps(dir, { hc: hc as ReturnType<typeof leadHc> });
  const answer = await handAndStartLead(
    { number: 42 },
    { ...leadSettings(dir), startTimeoutMs: 25_000 },
    one.deps,
  );
  assertEquals(hc.timeouts[hc.calls.findIndex((c) => c[0] === "run")], 25_000);
  assertStringIncludes(answer.text, "Started a factory lead");
  // A start never confirmed is stopped and named the same way.
  for (const form of ["dies", "catches"] as const) {
    const dir2 = await exchange();
    const stopped = stoppedLeadHc(await stoppedHcBin(form));
    const two = oneDeps(dir2, {
      hc: stopped as ReturnType<typeof leadHc>,
    });
    const refused = await handAndStartLead(
      { number: 42 },
      { ...leadSettings(dir2), startTimeoutMs: 25_000 },
      two.deps,
    );
    assertStringIncludes(refused.text, "within 25 s (startTimeoutMs)", form);
    assertStringIncludes(refused.text, "Nothing was started", form);
  }
});

Deno.test("Y772: a run stopped at its bound is reported as -1 and says so; a program's own exit 143 is not", async () => {
  for (const form of ["dies", "catches"] as const) {
    const bin = await stoppedHcBin(form);
    // The stand-in itself ends with 143 when it is stopped.
    const raw = await new Deno.Command(bin, {
      stdin: "null",
      stdout: "null",
      stderr: "null",
      signal: AbortSignal.timeout(STOP_MS),
    }).output();
    assertEquals(raw.code, 143, form);
    const ran = await exec(bin, [], STOP_MS);
    assertEquals(ran.code, -1, form);
    assertStringIncludes(ran.stderr, "stopped at its 0.3 s limit", form);
    assertStringIncludes(ran.stderr, "exit 143", form);
    // What the program said on the way out is kept after the limit.
    assertEquals(ran.stderr.endsWith(": stopping"), form === "catches", form);
  }
  // A stopped run that still answers and exits 0 is taken as it is.
  const late = await exec(await stoppedHcBin("answers"), [], STOP_MS);
  assertEquals(late, { code: 0, stdout: "late\n", stderr: "" });
  // A program that exits 143, or 0, before its bound keeps its own code.
  const dir = await Deno.makeTempDir();
  for (const [code, body] of [[143, "exit 143"], [0, "echo hi"]] as const) {
    const bin = `${dir}/exit-${code}`;
    await Deno.writeTextFile(bin, `#!/bin/sh\n${body}\n`);
    await Deno.chmod(bin, 0o755);
    const ran = await exec(bin, [], 10_000);
    assertEquals(ran.code, code);
    assert(!ran.stderr.includes("stopped"), ran.stderr);
  }
});

Deno.test("S-AC3: startTimeoutMs below 10 s or above 600 s is refused when the settings are checked", () => {
  const base = settings("/x");
  for (const ok of [10_000, 60_000, 600_000, undefined]) {
    assertEquals(
      GlobalArgsSchema.safeParse({ ...base, startTimeoutMs: ok }).success,
      true,
      String(ok),
    );
  }
  for (const bad of [9_999, 0, -1, 600_001, 10_000.5, "abc"]) {
    assertEquals(
      GlobalArgsSchema.safeParse({ ...base, startTimeoutMs: bad }).success,
      false,
      String(bad),
    );
  }
  // swamp may pass a setting given on the command line as text.
  assertEquals(
    GlobalArgsSchema.parse({ ...base, startTimeoutMs: "120000" })
      .startTimeoutMs,
    120_000,
  );
});

Deno.test("AX777V2-2: the README's example start limit fits inside the start-lead phrase's own run limit", async () => {
  const read = (path: string) =>
    Deno.readTextFile(new URL(`../../${path}`, import.meta.url));
  const wf = parse(
    await read("workflows/workflow-agent-exchange-recipe-start-lead.yaml"),
  ) as { tags: { maxWallClock: string } };
  const m = /^([0-9]+)m$/.exec(wf.tags.maxWallClock);
  assert(m, `maxWallClock ${wf.tags.maxWallClock}`);
  const wallMs = Number(m[1]) * 60_000;
  const readme = await read("README.md");
  const section = readme.slice(
    readme.indexOf("**How long a start may take.**"),
  );
  const example = /startTimeoutMs: ([0-9]+)/.exec(section);
  assert(example, "no startTimeoutMs example");
  // The phrase's other steps need time too, so the example leaves 20 s.
  assert(
    Number(example[1]) <= wallMs - 20_000,
    `example ${example[1]} ms vs the phrase's ${wallMs} ms`,
  );
  const limit =
    "so a start limit above about 100 s is for direct `startLead` and `handAndStartLead` calls, not the phrase";
  for (
    const path of [
      "README.md",
      "docs/adr/0011-a-lead-start-may-take-60-seconds.md",
    ]
  ) {
    const text = (await read(path)).replace(/\s+/g, " ");
    assertStringIncludes(
      text,
      "The start-lead phrase's run is limited to 2 minutes",
      path,
    );
    assertStringIncludes(text, limit, path);
  }
});

Deno.test("AX777V2-1: no ADR says it is not yet published for a version at or below the last published one", async () => {
  // The last version published from main, from the publish history the
  // coordinator holds (2026.12.24.3, 2026.12.26.1, 2026.12.27.2,
  // 2026.12.27.3 and 2026.12.27.6 are published). Raise LAST_PUBLISHED in the same commit
  // that marks an ADR published. Marking the ADR without raising it does not
  // fail this test: the test just stops guarding that version, silently,
  // until the constant catches up.
  const LAST_PUBLISHED = "2026.12.27.6";
  const parts = (v: string) => v.split(".").map(Number);
  const atOrBelow = (a: string, b: string) => {
    const [x, y] = [parts(a), parts(b)];
    for (let i = 0; i < Math.max(x.length, y.length); i++) {
      if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
    }
    return true;
  };
  // Every version named in a Status sentence that says something is not
  // published. Version dots are followed by a digit, so splitting sentences
  // on a dot followed by whitespace never splits a version. The check is per
  // sentence, so it misses a claim whose version and wording fall in
  // different sentences ("Built in X. Not yet published.") or are split by
  // an abbreviation such as "e.g. ". Write a status as one sentence.
  const unpublishedClaims = (markdown: string): string[] => {
    const status = markdown.split(/^## Status\s*$/m)[1]?.split(/^## /m)[0] ??
      "";
    const found: string[] = [];
    for (const sentence of status.replace(/\s+/g, " ").split(/\.\s+/)) {
      if (
        !/\b(?:not yet published|neither is published|not published yet|unpublished)\b/i
          .test(sentence)
      ) continue;
      for (const m of sentence.matchAll(/\b\d{4}(?:\.\d+){3}\b/g)) {
        found.push(m[0]);
      }
    }
    return found;
  };
  // The comparison itself, on both sides of a fixed boundary, so raising
  // LAST_PUBLISHED does not change these checks.
  assert(atOrBelow("2026.12.24.2", "2026.12.27.2"));
  assert(atOrBelow("2026.12.27.2", "2026.12.27.2"));
  assert(!atOrBelow("2026.12.27.3", "2026.12.27.2"));
  assert(!atOrBelow("2026.12.27.10", "2026.12.27.2"));
  // The pattern itself, on sample status lines, so the suite does not depend
  // on some ADR still being unpublished.
  assertEquals(
    unpublishedClaims(
      "# T\n\n## Status\n\nAccepted. Built in agent-exchange 2026.12.27.3, not yet\npublished. It replaces 2026.12.24.2.\n\n## Context\n\nx\n",
    ),
    ["2026.12.27.3"],
  );
  assertEquals(
    unpublishedClaims(
      "## Status\n\nAccepted (2026-12-24). Built in agent-exchange 2026.12.24.1 (commit d6da0f8) and\ncarried into 2026.12.24.2; neither is published yet. It answers issues.\n",
    ),
    ["2026.12.24.1", "2026.12.24.2"],
  );
  assertEquals(
    unpublishedClaims(
      "## Status\n\nAccepted. Built in 2026.12.24.2; published by\n2026.12.24.3 at the latest. Version 2026.12.20.1 is older.\n",
    ),
    [],
  );
  // Each wording on its own, including a capitalised one.
  const wordings: Array<[string, string[]]> = [
    ["Built in 2026.12.28.1, unpublished.", ["2026.12.28.1"]],
    ["Built in 2026.12.28.2 and not published yet.", ["2026.12.28.2"]],
    ["Not yet published: 2026.12.28.3.", ["2026.12.28.3"]],
    ["Built in 2026.12.28.4 and published.", []],
  ];
  for (const [line, versions] of wordings) {
    assertEquals(
      unpublishedClaims(`## Status\n\nAccepted. ${line}\n`),
      versions,
      line,
    );
  }
  assertEquals(
    unpublishedClaims(
      "## Status\n\nAccepted. Built in 2026.12.27.3.\n\n## Context\n\n2026.12.20.1 was not yet published then.\n",
    ),
    [],
  );
  const root = new URL("../../", import.meta.url);
  for await (const entry of Deno.readDir(new URL("docs/adr/", root))) {
    if (!entry.name.endsWith(".md")) continue;
    const text = await Deno.readTextFile(
      new URL(`docs/adr/${entry.name}`, root),
    );
    for (const version of unpublishedClaims(text)) {
      assert(
        !atOrBelow(version, LAST_PUBLISHED),
        `${entry.name} says ${version} is not yet published`,
      );
    }
  }
});

Deno.test("AX777-2: only a start that runs out of time names the limit", async () => {
  for (
    const [run, named] of [
      [{
        code: -1,
        stdout: "",
        stderr: "hc: stopped at its 60 s limit (exit 143)",
      }, true],
      [{ code: 1, stdout: "", stderr: "server busy" }, false],
      // hc's own exit 143, not a stop by the bound, names no limit.
      [{ code: 143, stdout: "", stderr: "terminated" }, false],
      [{ code: 0, stdout: "not json", stderr: "" }, false],
    ] as Array<[Out, boolean]>
  ) {
    const dir = await exchange();
    await leadHandoff(dir, 42, 1, "claimed");
    const { hc } = leadHc({ run });
    const { swamp } = captureRaw([request42("building", [[1, "agreed"]])]);
    const answer = await startLead(
      { number: 42 },
      leadSettings(dir),
      deps(dir, { hc, swamp }),
    );
    assertStringIncludes(answer.text, "Nothing was started", run.stderr);
    assertEquals(
      answer.text.includes("within 60 s (startTimeoutMs)"),
      named,
      run.stderr || run.stdout,
    );
  }
});

Deno.test("Y772: the README and ADRs say a bad startTimeoutMs is refused at create, validate and run, not by the edit", async () => {
  const read = async (path: string) =>
    (await Deno.readTextFile(new URL(`../../${path}`, import.meta.url)))
      .replace(/\s+/g, " ");
  const readme = await read("README.md");
  const adr11 = await read("docs/adr/0011-a-lead-start-may-take-60-seconds.md");
  const adr16 = await read(
    "docs/adr/0016-a-run-stopped-at-its-bound-is-a-timeout.md",
  );
  for (const [name, text] of [["README", readme], ["ADR-0011", adr11]]) {
    assert(!text.includes("created or edited"), name);
    assertStringIncludes(text, "swamp behavior validate", name);
    assertStringIncludes(text, "ADR-0016", name);
  }
  assertStringIncludes(
    readme,
    "`swamp behavior edit` stores the value without checking it",
  );
  for (
    const s of [
      "## Status",
      "## Context",
      "## Decision",
      "## Consequences",
      "exit 143",
      "Y772",
      "swamp behavior validate",
    ]
  ) assertStringIncludes(adr16, s);
});

Deno.test("#228: the Status of ADR-0015 gives reviewRound's 47 s apart from invokeAndParse's 44 s, and ADR-0016's keeps a stopped run's exit 0", async () => {
  const status = async (path: string) =>
    ((await Deno.readTextFile(new URL(`../../${path}`, import.meta.url)))
      .split(/^## Status\s*$/m)[1]?.split(/^## /m)[0] ?? "")
      .replace(/\s+/g, " ");
  const adr15 = await status(
    "docs/adr/0015-a-blocked-agent-is-reported-within-44-seconds.md",
  );
  for (const s of ["`invokeAndParse`", "44 s", "`reviewRound`", "47 s"]) {
    assertStringIncludes(adr15, s);
  }
  const adr16 = await status(
    "docs/adr/0016-a-run-stopped-at-its-bound-is-a-timeout.md",
  );
  for (const s of ["exits nonzero", "exits 0"]) {
    assertStringIncludes(adr16, s);
  }
});

Deno.test("#228: the README and ADRs pair each method with its own bound and each stopped exit with its own outcome", async () => {
  // Whole phrases, so a bound given to the wrong method, or an outcome given
  // to the wrong exit, fails even though every word is still there.
  const read = async (path: string) =>
    (await Deno.readTextFile(new URL(`../../${path}`, import.meta.url)))
      .replace(/\s+/g, " ");
  const section = (text: string, name: string) =>
    text.split(`## ${name} `)[1]?.split(" ## ")[0] ?? "";
  const readme = await read("README.md");
  const adr11 = await read("docs/adr/0011-a-lead-start-may-take-60-seconds.md");
  const adr15 = await read(
    "docs/adr/0015-a-blocked-agent-is-reported-within-44-seconds.md",
  );
  const adr16 = await read(
    "docs/adr/0016-a-run-stopped-at-its-bound-is-a-timeout.md",
  );

  // L2: 44 s is invokeAndParse's and 47 s reviewRound's, for a blocked hc
  // wait; before the first message only hc run's answer reports it.
  assert(
    adr15.startsWith(
      "# 0015: A blocked `hc wait` fails a turn within 44 s, and a review round within 47 s ",
    ),
    "ADR-0015 heading",
  );
  const status15 = section(adr15, "Status");
  for (
    const s of [
      "when `hc wait` answers `blocked` and each hc call stops at its bound, `invokeAndParse` fails the turn within 44 s, and `reviewRound`, which then runs one more `hc get`, fails the round within 47 s.",
      "An agent blocked at a dialog before its first message is reported only once `hc run` answers, which can take the rest of the turn's time.",
    ]
  ) assertStringIncludes(status15, s, "ADR-0015 Status");
  for (
    const s of [
      "**A turn whose `hc wait` reports `blocked` fails within 44 s at worst,** as long as each hc call stops at its bound.",
      "A dialog before the first message is reported only once `hc run` answers, and `hc run` can take the rest of the turn's time.",
      "so a review round whose reviewer `hc wait` reports as `blocked` fails within 47 s.",
      "A reviewer that `hc wait` reports as `blocked` fails the round within 47 s at worst, as long as each hc call stops at its bound: the turn's 44 s (see `invokeAndParse`) plus the round's 3 s check that the reviewer is gone.",
      "A reviewer stuck at a dialog before its first message fails the round once `hc run` answers, which can take the rest of the turn's time.",
    ]
  ) assertStringIncludes(readme, s, "README");
  assertEquals(
    readme.includes("A turn with a blocked agent fails within 44 s at worst"),
    false,
  );

  // L1: a stopped run that exits nonzero becomes -1 and names the limit; one
  // that exits 0 keeps its exit 0 and its output.
  assert(
    adr16.startsWith(
      "# 0016: A run stopped at its bound that exits nonzero is a timeout, and a bad edit is caught at validate and run ",
    ),
    "ADR-0016 heading",
  );
  assertStringIncludes(
    section(adr16, "Status"),
    "a run its bound stops that exits nonzero is reported as exit -1 naming the limit, while a stopped run that exits 0 keeps exit 0 and its output, which are read as an answer;",
    "ADR-0016 Status",
  );
  assertStringIncludes(
    section(adr16, "Decision"),
    'Y772 (a): a run its bound stops that exits nonzero is reported as exit -1, with "stopped at its N s limit (exit C)"',
    "ADR-0016 Decision",
  );
  assertStringIncludes(
    section(adr16, "Decision"),
    "A stopped run that exits 0 keeps exit 0 and its output, which are read as an answer.",
    "ADR-0016 Decision",
  );
  assertStringIncludes(
    section(adr16, "Consequences"),
    "A start that runs out of time and exits nonzero says so, with the limit, for both `startLead` and `handAndStartLead`.",
    "ADR-0016 Consequences",
  );
  for (
    const [name, text] of [["README", readme], ["ADR-0011", adr11]] as const
  ) {
    assertStringIncludes(
      text,
      "If the stopped `hc run` exits nonzero, which is how Deno reports a stop unless hc catches it, the start is ended and removed and the answer names the limit",
      name,
    );
    assertStringIncludes(
      text,
      "If it still exits 0, its exit 0 and its output are kept and read as hc's answer, and the answer names no limit.",
      name,
    );
  }
  assertEquals(readme.includes("however the program ended"), false);
});

Deno.test("AX777-1: the README and ADR-0011 say to wait out a pending start before saying the phrase again", async () => {
  const read = (path: string) =>
    Deno.readTextFile(new URL(`../../${path}`, import.meta.url));
  for (
    const path of [
      "README.md",
      "docs/adr/0011-a-lead-start-may-take-60-seconds.md",
    ]
  ) {
    const text = (await read(path)).replace(/\s+/g, " ");
    // A repeat while the first start is pending can start a second lead.
    assertEquals(
      /saying the phrase again names the live lead and starts nothing/
        .test(text),
      false,
      path,
    );
    assertStringIncludes(text, "can start a second lead", path);
    assertStringIncludes(text, "are the leads alive", path);
    assertStringIncludes(text, "(60 s unless set)", path);
  }
  const norm = async (path: string) => (await read(path)).replace(/\s+/g, " ");
  // AX777R2-3: the README's guidance, sentence by sentence.
  const readme = await norm("README.md");
  for (
    const sentence of [
      "**Don't say the phrase again straight away:** while the first start is still waiting for Herdr, a second phrase can start a second lead on the same request.",
      `First wait until the start's limit has passed (60 s unless set), or ask "are the leads alive" and check that the lead is shown as live.`,
      "Once it is live, saying the phrase again names it and starts nothing",
    ]
  ) {
    assertStringIncludes(readme, sentence);
  }
  // AX777R2-1: "How long a phrase takes" no longer promises the next phrase
  // finds a pending lead.
  const phrase = readme.slice(
    readme.indexOf("**How long a phrase takes.**"),
    readme.indexOf("**How long a start may take.**"),
  );
  assert(phrase.length > 0);
  assertEquals(phrase.includes("so the next phrase finds it"), false);
  // AX777R3-1: nor that nothing unsafe follows a repeat.
  assertEquals(phrase.includes("Nothing unsafe follows"), false);
  assertStringIncludes(
    phrase,
    `so a later phrase finds it once it is live; until then a repeat can start a second lead (see "How long a start may take")`,
  );
  // ADR-0011's Consequences: the old line is gone, the new one is there.
  const adr = await norm("docs/adr/0011-a-lead-start-may-take-60-seconds.md");
  const consequences = adr.slice(adr.indexOf("## Consequences"));
  assertEquals(
    consequences.includes("learns of the lead by saying the phrase again or"),
    false,
  );
  assertStringIncludes(
    consequences,
    `learns of the lead with "are the leads alive", or by saying the phrase again once the start's limit has passed. A repeat while the start is pending can start a second lead;`,
  );
});

// ---------------------------------------------------------------- #765 reviewRound

const SHA = "0123456789abcdef0123456789abcdef01234567";
const ROUND_RECORD = (n = 1) =>
  `workspaces/capture/out/capture/ax-765-round-${n}-review-request.md`;
const READY = { text: '{"verdict":"ready","findings":[]}', onWait: 1 };

/**
 * fakeHc, with an hc get that finds no terminal once hc rm has run, unless
 * `left` keeps it there or `getFails` makes hc get fail.
 */
function roundHc(
  script: HcScript & {
    left?: boolean;
    getFails?: boolean;
    /** How hc says the terminal is gone: exit 3, a not_found error, or both. */
    goneAs?: "code" | "stderr";
    runFails?: boolean;
    onRun?: () => Promise<void>;
  },
) {
  const inner = fakeHc(script);
  let removed = false;
  const hc: Exec = async (args, ms) => {
    if (args[0] === "run") {
      if (script.onRun) await script.onRun();
      if (script.runFails) {
        inner.calls.push(args);
        return { code: 1, stdout: "", stderr: "hc: the template failed" };
      }
    }
    if (args[0] === "rm") removed = true;
    if (args[0] === "get") {
      inner.calls.push(args);
      if (script.getFails) {
        return { code: 1, stdout: "", stderr: "hc: server not running" };
      }
      if (removed && !script.left) {
        return {
          code: script.goneAs === "stderr" ? 1 : 3,
          stdout: "",
          stderr: script.goneAs === "code" ? "" : '{"error":"not_found"}',
        };
      }
      return {
        code: 0,
        stdout: JSON.stringify({
          address: "t9",
          state: "live",
          foreground: { argv: ["claude"] },
        }),
        stderr: "",
      };
    }
    return inner.hc(args, ms);
  };
  return { hc, calls: inner.calls };
}

const roundArgs = (over: Record<string, unknown> = {}) =>
  ({
    request: "ax-765",
    round: 1,
    repo: "puddle-works/agent-exchange",
    commit: SHA,
    prompt: "Review the reviewRound change.",
    ...over,
  }) as Parameters<typeof reviewRound>[0];

/** The verdict files in the sender's outbox. */
async function verdictFiles(dir: string): Promise<string[]> {
  const found: string[] = [];
  try {
    for await (
      const e of Deno.readDir(`${dir}/workspaces/capture/out/capture`)
    ) {
      if (e.name.endsWith("-verdict.md")) found.push(e.name);
    }
  } catch { /* no outbox */ }
  return found;
}

Deno.test("RR-AC1: reviewRound commits the request record before the reviewer starts, then a verdict naming it, the repo and the commit", async () => {
  const dir = await exchange();
  let atStart = "";
  const { hc, calls } = roundHc({
    reply: READY,
    onRun: async () => {
      // Committed, not just written, when the reviewer starts.
      atStart = await sh(dir, "show", `HEAD:${ROUND_RECORD()}`);
      assertEquals(await porcelain(dir), "");
    },
  });
  const out = await reviewRound(roundArgs(), settings(dir), deps(dir, { hc }));
  for (
    const line of [
      "review-request: ax-765\n",
      "round: 1\n",
      "repo: puddle-works/agent-exchange\n",
      `commit: ${SHA}\n`,
      "template: claude-reviewer\n",
      "Review the reviewRound change.",
    ]
  ) assertStringIncludes(atStart, line);
  assert(atStart.startsWith("review-request: ax-765\n"), atStart);
  // One reviewer, from the configured template, ended, removed, then looked for.
  assertEquals(verbs(calls), ["run", "wait", "kill", "rm", "get"]);
  const runArgs = calls[0];
  assertEquals(runArgs[runArgs.length - 2], "claude-reviewer");
  assertEquals(runArgs[runArgs.indexOf("--label") + 1], "role=reviewer");
  const prompt = runArgs[runArgs.length - 1];
  for (
    const s of [
      "Review the reviewRound change.",
      SHA,
      "puddle-works/agent-exchange",
      ROUND_RECORD(),
    ]
  ) assertStringIncludes(prompt, s);
  assertEquals(calls[4], ["get", "t9", "--json"]);
  const r = out.round!;
  assertEquals(r.requestRecord, ROUND_RECORD());
  assertEquals(r.verdict, "PASS");
  assertEquals(r.failed, undefined);
  const verdict = await Deno.readTextFile(`${dir}/${r.verdictFile}`);
  assert(verdict.startsWith("verdict: PASS\n"), verdict);
  for (const s of [ROUND_RECORD(), "puddle-works/agent-exchange", SHA]) {
    assertStringIncludes(verdict, s);
  }
  // Two new commits: the request record alone, then the verdict on top.
  assertEquals(await count(dir), 3);
  assertEquals((await sh(dir, "rev-parse", "HEAD^")).trim(), r.requestCommit);
  assertEquals(await head(dir), r.verdictCommit);
  assertEquals(
    await sh(dir, "show", "--name-only", "--format=", r.requestCommit),
    `${ROUND_RECORD()}\n`,
  );
  assertEquals(r.terminal, "t9");
  assertEquals(r.reviewerGone, true);
  assertStringIncludes(out.text, "verdict PASS");
  assertStringIncludes(out.text, "ended and removed");
  assertEquals(await porcelain(dir), "");
});

Deno.test("RR-AC1: a failing answer is committed as verdict: FAIL, as invokeAndParse maps it", async () => {
  const dir = await exchange();
  const { hc } = roundHc({
    reply: { text: '{"verdict":"major_revision"}', onWait: 1 },
  });
  const out = await reviewRound(roundArgs(), settings(dir), deps(dir, { hc }));
  assertEquals(out.round!.verdict, "FAIL");
  const verdict = await Deno.readTextFile(
    `${dir}/${out.round!.verdictFile}`,
  );
  assert(verdict.startsWith("verdict: FAIL\n"), verdict);
  assertStringIncludes(out.text, "verdict FAIL");
});

Deno.test("RR-AC2: a second run for the same request and round is refused before anything starts", async () => {
  const dir = await exchange();
  await reviewRound(
    roundArgs(),
    settings(dir),
    deps(dir, { hc: roundHc({ reply: READY }).hc }),
  );
  const before = await head(dir);
  const again = roundHc({ reply: READY });
  await assertRejects(
    () =>
      reviewRound(
        roundArgs({ prompt: "Again." }),
        settings(dir),
        deps(dir, { hc: again.hc }),
      ),
    Error,
    `${ROUND_RECORD()} already exists`,
  );
  assertEquals(again.calls, []);
  assertEquals(await head(dir), before);
  assertEquals(await porcelain(dir), "");
  // A record written by hand and not committed blocks its round too.
  await Deno.writeTextFile(`${dir}/${ROUND_RECORD(3)}`, "by hand\n");
  await assertRejects(
    () =>
      reviewRound(
        roundArgs({ round: 3 }),
        settings(dir),
        deps(dir, { hc: again.hc }),
      ),
    Error,
    `${ROUND_RECORD(3)} already exists`,
  );
  assertEquals(again.calls, []);
  assertEquals(
    await Deno.readTextFile(`${dir}/${ROUND_RECORD(3)}`),
    "by hand\n",
  );
  // The next round goes ahead.
  const next = await reviewRound(
    roundArgs({ round: 2 }),
    settings(dir),
    deps(dir, { hc: roundHc({ reply: READY }).hc }),
  );
  assertEquals(next.round!.requestRecord, ROUND_RECORD(2));
});

Deno.test("RR-AC3: a short commit ID, a branch name or a bad input is refused and nothing is written", async () => {
  const cases: Array<[Record<string, unknown>, string]> = [
    [{ commit: "06a1cea" }, "full 40-character commit ID"],
    [{ commit: SHA.slice(0, 39) }, "full 40-character commit ID"],
    [{ commit: `${SHA}0` }, "full 40-character commit ID"],
    [{ commit: "main" }, "full 40-character commit ID"],
    [{ commit: "puck/agent-exchange-765-v1" }, "full 40-character commit ID"],
    [{ commit: `refs/heads/${"a".repeat(29)}` }, "full 40-character commit ID"],
    [{ commit: SHA.toUpperCase() }, "full 40-character commit ID"],
    [{ commit: "g".repeat(40) }, "full 40-character commit ID"],
    [{ request: "../ax" }, "request must be lowercase"],
    [{ request: "Ax-765" }, "request must be lowercase"],
    [{ round: 0 }, "round must be a whole number from 1"],
    [{ round: 1.5 }, "round must be a whole number from 1"],
    [{ repo: "" }, "repo must be one line"],
    [{ repo: "puddle-works/x\nverdict: PASS" }, "repo must be one line"],
    [{ repo: "https://bot:t0ken@github.com/puddle-works/x" }, "credentials"],
    [{ repo: "https://t0ken@github.com/puddle-works/x" }, "credentials"],
    [{ repo: "bot:t0ken@github.com:puddle-works/x.git" }, "credentials"],
    [{ repo: "bot:t0ken@github.com" }, "credentials"],
    [{ repo: "bot:t0/ken@github.com/puddle-works/x" }, "credentials"],
    [{ repo: "https://github.com/puddle-works/x?token=abc" }, "credentials"],
    [{
      repo: "https://github.com/puddle-works/x?ref=main&access_token=abc",
    }, "credentials"],
    [
      { repo: "https://gitlab.com/puddle-works/x.git?private_token=abc" },
      "credentials",
    ],
    [{ repo: "https://github.com/puddle-works/x?PASSWORD=abc" }, "credentials"],
    [{ repo: "https://github.com/puddle-works/x?api_key=abc" }, "credentials"],
    [
      { repo: "https://github.com/puddle-works/x?client_secret=abc" },
      "credentials",
    ],
    [
      { repo: "https://github.com/puddle-works/x?authorization=abc" },
      "credentials",
    ],
    [
      { repo: "https://github.com/puddle-works/x#oauth_token=abc" },
      "credentials",
    ],
    [
      { repo: "https://github.com/puddle-works/x?a=1;X-Amz-Signature=abc" },
      "credentials",
    ],
    [{ repo: "https://h.example/x?sv=1&sig=abc" }, "credentials"],
    [{ repo: "ssh://git@github.com/puddle-works/x.git" }, "credentials"],
    [{ prompt: "  " }, "prompt"],
  ];
  for (const [over, why] of cases) {
    const dir = await exchange();
    const { hc, calls } = roundHc({ reply: READY });
    await assertRejects(
      () => reviewRound(roundArgs(over), settings(dir), deps(dir, { hc })),
      Error,
      why,
      JSON.stringify(over),
    );
    assertEquals(calls, [], JSON.stringify(over));
    assertEquals(await count(dir), 1, JSON.stringify(over));
    assertEquals(await porcelain(dir), "", JSON.stringify(over));
  }
  // A worker template gives no verdict, so a round needs a reviewer.
  const dir = await exchange();
  const { hc, calls } = roundHc({ reply: READY });
  await assertRejects(
    () =>
      reviewRound(
        roundArgs(),
        settings(dir, "claude-worker"),
        deps(dir, { hc }),
      ),
    Error,
    "reviewer template",
  );
  assertEquals(calls, []);
  assertEquals(await count(dir), 1);
});

Deno.test("RR-AC3: a refused repo's error never repeats its secret, even with a control character in it", async () => {
  const cases: Array<[string, string]> = [
    // Caught as credentials, though it also ends in a newline.
    ["https://bot:t0ken@github.com/puddle-works/x\n", "credentials"],
    ["https://github.com/puddle-works/x?token=t0ken\r\n", "credentials"],
    // A secret in a shape that isn't detected: refused only for the newline.
    ["https://github.com/puddle-works/t0ken\nmore", "one line"],
  ];
  for (const [repo, why] of cases) {
    const dir = await exchange();
    const { hc, calls } = roundHc({ reply: READY });
    const err = await assertRejects(
      () => reviewRound(roundArgs({ repo }), settings(dir), deps(dir, { hc })),
      Error,
      why,
      JSON.stringify(repo),
    );
    assert(!err.message.includes("t0ken"), err.message);
    assertEquals(calls, [], JSON.stringify(repo));
    assertEquals(await count(dir), 1, JSON.stringify(repo));
  }
  // The argument's description names what is refused.
  const shape = (model.methods.reviewRound.arguments as unknown as {
    shape: { repo: { description?: string } };
  }).shape;
  const describe = shape.repo.description ?? "";
  for (
    const s of [
      "ssh://",
      "no scheme",
      "query or fragment key",
      "exactly sig",
      "passwd",
      "api-key",
      "apikey",
    ]
  ) assertStringIncludes(describe, s);
});

Deno.test("RR-AC3: a key that only starts like sig or a secret word is accepted", async () => {
  const dir = await exchange();
  const repo = "https://github.com/puddle-works/agent-exchange?signal=1";
  const out = await reviewRound(
    roundArgs({ repo }),
    settings(dir),
    deps(dir, { hc: roundHc({ reply: READY }).hc }),
  );
  assertEquals(out.round!.repo, repo);
});

Deno.test("RR-AC3: a repo named without credentials is accepted as given", async () => {
  const dir = await exchange();
  const repos = [
    "puddle-works/agent-exchange",
    "https://github.com/puddle-works/agent-exchange",
    "git@github.com:puddle-works/agent-exchange.git",
    "ssh://github.com/puddle-works/agent-exchange.git",
    "https://github.com/puddle-works/agent-exchange?ref=main&author=x",
    "https://github.com/puddle-works/agent-exchange#readme",
    // An Amp project remote has an @ in its path, not its authority.
    "https://ampcode.com/@puddleworks/agent-exchange",
  ];
  for (const [i, repo] of repos.entries()) {
    const out = await reviewRound(
      roundArgs({ repo, round: i + 1 }),
      settings(dir),
      deps(dir, { hc: roundHc({ reply: READY }).hc }),
    );
    assertEquals(out.round!.repo, repo);
    assertStringIncludes(
      await Deno.readTextFile(`${dir}/${out.round!.requestRecord}`),
      `repo: ${repo}\n`,
    );
  }
});

Deno.test("RR-AC2: a round whose record is committed but gone from disk is refused before anything starts", async () => {
  const dir = await exchange();
  await reviewRound(
    roundArgs(),
    settings(dir),
    deps(dir, { hc: roundHc({ reply: READY }).hc }),
  );
  await Deno.remove(`${dir}/${ROUND_RECORD()}`);
  const before = await head(dir);
  const again = roundHc({ reply: READY });
  await assertRejects(
    () => reviewRound(roundArgs(), settings(dir), deps(dir, { hc: again.hc })),
    Error,
    `${ROUND_RECORD()} already exists in the exchange's last commit`,
  );
  assertEquals(again.calls, []);
  assertEquals(await head(dir), before);
  assertEquals(await porcelain(dir), ` D ${ROUND_RECORD()}\n`);
});

Deno.test("RR-AC2: a round whose committed record git can't check is refused", async () => {
  const dir = await exchange();
  const real = realGit(dir);
  const git: Exec = (args, ms) =>
    args[0] === "cat-file"
      ? Promise.resolve({ code: REFUSED, stdout: "", stderr: "refused" })
      : real(args, ms);
  const { hc, calls } = roundHc({ reply: READY });
  await assertRejects(
    () => reviewRound(roundArgs(), settings(dir), deps(dir, { git, hc })),
    Error,
    `Couldn't check whether ${ROUND_RECORD()} is committed`,
  );
  assertEquals(calls, []);
  assertEquals(await count(dir), 1);
  assertEquals(await porcelain(dir), "");
});

Deno.test("RR-AC1: the verdict comes from the reply, so a verdict file gone after its commit still counts", async () => {
  for (
    const [word, expected] of [
      ["ready", "PASS"],
      ["Ready", "PASS"],
      ["not_safe", "FAIL"],
    ]
  ) {
    const dir = await exchange();
    const real = realGit(dir);
    // Another agent's checkout step removes the file right after the commit.
    const git: Exec = async (args, ms) => {
      const out = await real(args, ms);
      if (args[0] === "commit" && args.some((a) => a.endsWith("-verdict.md"))) {
        for (const f of await verdictFiles(dir)) {
          await Deno.remove(`${dir}/workspaces/capture/out/capture/${f}`);
        }
      }
      return out;
    };
    const { hc } = roundHc({
      reply: { text: JSON.stringify({ verdict: word }), onWait: 1 },
    });
    const out = await reviewRound(
      roundArgs(),
      settings(dir),
      deps(dir, { git, hc }),
    );
    const r = out.round!;
    assertEquals(r.failed, undefined, word);
    assertEquals(r.verdict, expected, word);
    assertEquals(r.verdictCommit, await head(dir), word);
    assert(
      (await sh(dir, "show", `HEAD:${r.verdictFile}`)).startsWith(
        `verdict: ${expected}\n`,
      ),
      word,
    );
    assertStringIncludes(out.text, `verdict ${expected}`);
    assert(!out.text.includes("No verdict was committed"), out.text);
  }
});

Deno.test("RR-AC4: an unparseable reply leaves the request record, commits no verdict and reports the reason", async () => {
  const dir = await exchange();
  const { hc, calls } = roundHc({
    reply: { text: "I think it is fine.", onWait: 1 },
  });
  const out = await reviewRound(roundArgs(), settings(dir), deps(dir, { hc }));
  const r = out.round!;
  assertStringIncludes(r.failed!, "The agent's reply is not JSON");
  assertEquals(r.verdict, undefined);
  assertEquals(r.verdictFile, undefined);
  assertEquals(r.verdictCommit, undefined);
  assertEquals(await count(dir), 2);
  assertEquals(await head(dir), r.requestCommit);
  assertEquals(await sh(dir, "show", `HEAD:${ROUND_RECORD()}`) !== "", true);
  assertEquals(await verdictFiles(dir), []);
  assertEquals(await porcelain(dir), "");
  assertStringIncludes(out.text, "failed");
  assertStringIncludes(out.text, "The agent's reply is not JSON");
  assertStringIncludes(out.text, "No verdict was committed");
  assertStringIncludes(out.text, ROUND_RECORD());
  // The reviewer was still ended, removed and looked for.
  assertEquals(verbs(calls).slice(-3), ["kill", "rm", "get"]);
  assertEquals(r.reviewerGone, true);
});

Deno.test("RR-AC4: a reviewer that never starts is still looked for by the name it was given", async () => {
  const dir = await exchange();
  const { hc, calls } = roundHc({ runFails: true });
  const out = await reviewRound(roundArgs(), settings(dir), deps(dir, { hc }));
  assertStringIncludes(out.round!.failed!, "hc run");
  assertEquals(out.round!.terminal, "ax-k3x9q2");
  assertEquals(calls.at(-1), ["get", "ax-k3x9q2", "--json"]);
  assertEquals(await count(dir), 2);
  assertEquals(await verdictFiles(dir), []);
});

Deno.test("RR-AC4: a verdict whose commit fails is reported as a failed round with no verdict", async () => {
  const dir = await exchange();
  await Deno.writeTextFile(
    `${dir}/.git/hooks/pre-commit`,
    '#!/bin/sh\ngit diff --cached --name-only | grep -q -- "-verdict.md$" && { echo "no verdicts today" >&2; exit 1; }\nexit 0\n',
  );
  await Deno.chmod(`${dir}/.git/hooks/pre-commit`, 0o755);
  const { hc } = roundHc({ reply: READY });
  const out = await reviewRound(roundArgs(), settings(dir), deps(dir, { hc }));
  const r = out.round!;
  assertStringIncludes(r.failed!, "verdict was not committed");
  assertStringIncludes(r.failed!, "no verdicts today");
  assertEquals(r.verdict, undefined);
  assertEquals(r.verdictFile, undefined);
  assertEquals(await count(dir), 2);
  assertEquals(await verdictFiles(dir), []);
  assertStringIncludes(out.text, "No verdict was committed");
});

Deno.test("RR-AC5: a reviewer terminal left behind is reported", async () => {
  const dir = await exchange();
  const { hc } = roundHc({ reply: READY, left: true });
  const out = await reviewRound(roundArgs(), settings(dir), deps(dir, { hc }));
  assertEquals(out.round!.reviewerGone, false);
  assertEquals(out.round!.verdict, "PASS");
  assertStringIncludes(out.text, "The reviewer t9 is still there");
  assert(!out.text.includes("ended and removed"), out.text);
});

Deno.test("RR-AC5: hc's exit 3 and its not_found error each count as gone", async () => {
  for (const goneAs of ["code", "stderr"] as const) {
    const dir = await exchange();
    const { hc } = roundHc({ reply: READY, goneAs });
    const out = await reviewRound(
      roundArgs(),
      settings(dir),
      deps(dir, { hc }),
    );
    assertEquals(out.round!.reviewerGone, true, goneAs);
    assertStringIncludes(out.text, "The reviewer t9 was ended and removed.");
  }
});

Deno.test("RR-AC5: an hc get that fails is reported, not taken as gone", async () => {
  const dir = await exchange();
  const { hc } = roundHc({ reply: READY, getFails: true });
  const out = await reviewRound(roundArgs(), settings(dir), deps(dir, { hc }));
  assertEquals(out.round!.reviewerGone, null);
  assertStringIncludes(
    out.text,
    "Couldn't check whether the reviewer t9 is gone",
  );
  assertStringIncludes(out.text, "hc: server not running");
  assert(!out.text.includes("ended and removed"), out.text);
});

Deno.test("RR: reviewRound writes a result its schema accepts", async () => {
  const dir = await exchange();
  using _ = stub(
    behaviour,
    "deps",
    () => deps(dir, { hc: roundHc({ reply: READY }).hc }),
  );
  const method = model.methods.reviewRound;
  let written: Record<string, unknown> = {};
  const out = await method.execute(method.arguments.parse(roundArgs()), {
    globalArgs: settings(dir),
    writeResource: (_s: string, n: string, d: Record<string, unknown>) => {
      written = d;
      return Promise.resolve({ name: n });
    },
  });
  assertEquals(out.dataHandles.length, 1);
  assertEquals(ResultSchema.safeParse(written).success, true);
  assertEquals(
    (written.round as Record<string, unknown>).requestRecord,
    ROUND_RECORD(),
  );
  assertEquals((written.args as Record<string, unknown>).commit, SHA);
  // The prompt is passed as given, never evaluated.
  const shape = (method.arguments as unknown as {
    shape: Record<string, { meta: () => Record<string, unknown> | undefined }>;
  }).shape;
  assertEquals(shape.prompt.meta()?.data, true);
});

Deno.test("the README and docs write no name:secret@host form, which the secret-unsafe-docs rule reads as a password in a URL", async () => {
  const root = new URL("../../", import.meta.url);
  const files = ["README.md"];
  const walk = async (dir: string) => {
    for await (const e of Deno.readDir(new URL(dir, root))) {
      if (e.isDirectory) await walk(`${dir}${e.name}/`);
      else if (e.name.endsWith(".md")) files.push(`${dir}${e.name}`);
    }
  };
  await walk("docs/");
  // The ADRs are read too, not only the README.
  assert(
    files.includes("docs/adr/0012-a-review-round-wraps-invokeandparse.md"),
  );
  // A package, mailto or image pin has no password, so its scheme is skipped.
  const userAndSecret =
    /(?<![A-Za-z0-9_.~%+-])(?!(?<!\/\/)(?:npm|jsr|mailto|docker):)[A-Za-z0-9_.~%+-]+:[^\s@/`'"]+@[A-Za-z0-9]/i;
  // The pattern itself, on both sides.
  assert(userAndSecret.test("`https://user:password@host/path`"));
  assert(userAndSecret.test("`user:password@host:path`"));
  assert(!userAndSecret.test("`git@github.com:puddle-works/x.git`"));
  assert(!userAndSecret.test("https://ampcode.com/@puddleworks/x"));
  // A skipped pin name straight after // is a user name, not a pin.
  for (
    const url of [
      "https://docker:s3cret@host.example/x",
      "https://npm:s3cret@host.example/x",
      "https://jsr:s3cret@host.example/x",
      "https://mailto:s3cret@host.example/x",
    ]
  ) assert(userAndSecret.test(url), url);
  for (
    const pin of [
      "`npm:zod@4.6.7`",
      'import { z } from "npm:zod@4.6.7";',
      "`npm:lodash-es@4.17.21`",
      "`jsr:@std/assert@1.0.19`",
      "mailto:ops@host.example",
      "docker:image@sha256:abc",
    ]
  ) assert(!userAndSecret.test(pin), pin);
  for (const file of files) {
    const lines = (await Deno.readTextFile(new URL(file, root))).split("\n");
    lines.forEach((line, i) =>
      assert(!userAndSecret.test(line), `${file}:${i + 1}: ${line}`)
    );
  }
});

Deno.test("RR-AC7: the README and ADRs describe reviewRound and each recommended choice", async () => {
  const root = new URL("../../", import.meta.url);
  const readme = await Deno.readTextFile(new URL("README.md", root));
  assertStringIncludes(readme, "### Run a review round (`reviewRound`)");
  assertStringIncludes(readme, "-round-<n>-review-request.md");
  const flat = readme.replace(/\s+/g, " ");
  // L3: the verdict file's name may be cut; the result gives it exactly.
  assertStringIncludes(flat, "cut at 80 characters");
  assertStringIncludes(
    flat,
    "`round.verdictFile` in the result is its exact path",
  );
  // L1: every credential form refused is named, in words.
  for (
    const form of [
      "a user name before the @ and the host",
      "a colon and a password",
      "scp-style address",
      "or is exactly `sig`",
      "`ssh://git@github.com/puddle-works/agent-exchange.git` is refused",
      "`token=`",
      "`access_token=`",
      "`private_token=`",
    ]
  ) assertStringIncludes(flat, form);
  // L5: #233 is 2026.12.27.1 and #757 is 2026.12.27.2.
  assertStringIncludes(
    (await Deno.readTextFile(
      new URL("docs/adr/0014-review-rounds-built-after-757-and-233.md", root),
    )).replace(/\s+/g, " "),
    "after #233 and #757 (2026.12.27.1 and 2026.12.27.2)",
  );
  const adrs: Record<string, string> = {
    "T765-1": "0012-a-review-round-wraps-invokeandparse.md",
    "T765-2": "0013-one-review-round-per-run.md",
    "T765-3": "0014-review-rounds-built-after-757-and-233.md",
  };
  for (const [choice, file] of Object.entries(adrs)) {
    const text = await Deno.readTextFile(new URL(`docs/adr/${file}`, root));
    assertStringIncludes(text, choice, file);
    for (const h of ["Status", "Context", "Decision", "Consequences"]) {
      assertStringIncludes(text, `\n## ${h}\n`, `${file}: ${h}`);
    }
    assertStringIncludes(readme, file, file);
  }
});
