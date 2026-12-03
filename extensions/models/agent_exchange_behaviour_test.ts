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
  claim,
  close,
  type Deps,
  type Exec,
  type GlobalArgs,
  invokeAndParse,
  list,
  model,
  open,
  ResponseSchema,
  ResultSchema,
  run,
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
async function exchange(): Promise<string> {
  const dir = await Deno.makeTempDir({ prefix: "ax-test-" });
  await sh(dir, "init", "-q", "-b", "main");
  await sh(dir, "config", "user.name", "Test Desk");
  await sh(dir, "config", "user.email", "desk@invalid");
  await sh(dir, "config", "commit.gpgsign", "false");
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

function deps(dir: string, over: Partial<Deps> = {}): Deps {
  return {
    git: realGit(dir),
    swamp: never,
    hc: never,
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
}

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

/** A swamp that plays Capture's stored data and its two methods. */
function capture(requests: FakeRequest[]) {
  const calls: string[][] = [];
  const swamp: Exec = (args) => {
    calls.push(args);
    const ok = (body: unknown) =>
      Promise.resolve({ code: 0, stdout: JSON.stringify(body), stderr: "" });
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
  assertStringIncludes(text, "start_building");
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

// ---------------------------------------------------------------- R5

const SPEC_URL =
  "http://127.0.0.1:3002/requests/44e19b0f-c032-454e-818b-b9902c14860e";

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
      },
    ]
  ) {
    const args = method.arguments.parse(input);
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
  for (const r of [hand, pickUp]) {
    assertEquals(r.tag.extension, "@puddleworks/agent-exchange");
    assertEquals(r.tag.dataName, "result");
    assertEquals(r.tag.template, "{text}");
    assertEquals(r.tag.source, { url: SPEC_URL, version: 1 });
    assertEquals(r.steps[0].task.modelIdOrName, "agent-exchange-model");
    assertEquals(r.steps[0].task.methodName, "run");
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
  assertEquals(hand.tag.empty, WHEN_EMPTY);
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
