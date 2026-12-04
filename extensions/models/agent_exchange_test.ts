/**
 * Tests for @puddleworks/agent-exchange.
 *
 * Run with the "Test it" command in README.md.
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { assertSpyCallArgs, stub } from "jsr:@std/testing@1.0.21/mock";
import {
  behaviour,
  type GlobalArgs,
  GlobalArgsSchema,
  model,
  ResultSchema,
  RunArgsSchema,
} from "./agent_exchange.ts";

/** Values for the required inputs. */
const REQUIRED = {};

/**
 * Placeholders that only need to pass the schema: these tests stub `run`.
 * Tests of the real behaviour call `run` with working settings of their own.
 */
const SETTINGS: GlobalArgs = {
  exchangeDir: "example",
  captureRepoDir: "example",
  captureAs: "example",
  sender: "example",
  hcBin: "example",
  agentTemplate: "example",
  agentCwd: "example",
};

Deno.test("model type matches the app spec", () => {
  assertEquals(model.type, "@puddleworks/agent-exchange");
});

Deno.test("run arguments are exactly the specification inputs", () => {
  assertEquals(Object.keys(RunArgsSchema.shape).sort(), ["number"]);
});

Deno.test("run arguments apply the specification defaults", () => {
  assertEquals(RunArgsSchema.parse(REQUIRED), { number: 0 });
});

Deno.test("run arguments reject values of the wrong type", () => {
  const wrong: Array<[string, unknown]> = [
    ["number", 1.5],
  ];
  for (const [name, value] of wrong) {
    assertEquals(
      RunArgsSchema.safeParse({ ...REQUIRED, [name]: value }).success,
      false,
      name,
    );
  }
});

Deno.test("every setting must be set", () => {
  assertEquals(GlobalArgsSchema.safeParse({}).success, false);
  assertEquals(GlobalArgsSchema.safeParse(SETTINGS).success, true);
});

Deno.test("run writes one result resource with the arguments it ran with", async () => {
  using runStub = stub(
    behaviour,
    "run",
    () => Promise.resolve({ items: [], text: "" }),
  );
  const args = RunArgsSchema.parse(REQUIRED);
  const writes: Array<{ specName: string; data: Record<string, unknown> }> = [];
  const out = await model.methods.run.execute(args, {
    globalArgs: SETTINGS,
    writeResource: (specName, name, data) => {
      writes.push({ specName, data });
      return Promise.resolve({ name });
    },
  });
  assertEquals(out.dataHandles.length, 1);
  assertSpyCallArgs(runStub, 0, [args, SETTINGS]);
  assertEquals(writes.length, 1);
  assertEquals(writes[0].specName, "result");
  assertEquals(writes[0].data.args, args);
  assertEquals(ResultSchema.safeParse(writes[0].data).success, true);
});

Deno.test("the package is presented as a Herdr agent exchange that needs hc and Nightwire's templates", async () => {
  const root = new URL("../../", import.meta.url);
  const manifest = await Deno.readTextFile(new URL("manifest.yaml", root));
  const description = manifest.match(/^description: "(.*)"$/m)?.[1] ?? "";
  assertEquals(description.startsWith("Herdr agent exchange: "), true);
  assertEquals(
    description.endsWith("needs Herdr (`hc`) and Nightwire's role templates."),
    true,
  );
  const readme = await Deno.readTextFile(new URL("README.md", root));
  assertEquals(readme.startsWith("# Herdr agent exchange"), true);
  const intro = readme.slice(0, readme.indexOf("\n## ")).replace(/\s+/g, " ");
  for (
    const needed of [
      "`hcBin`",
      "`hc`",
      "`claude-reviewer`",
      "`claude-worker`",
      "https://github.com/jpisgeek/nightwire",
      "sh extras/deploy-templates.sh",
      "Exchange panel",
    ]
  ) {
    assertEquals(intro.includes(needed), true, `the intro names ${needed}`);
  }
  assertEquals(/\bherdr agent/.test(readme), false, "Herdr is capitalised");
});
