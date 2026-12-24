/**
 * AX-HOOK: the exchange's git runs with no global or system config, refuses
 * the exchange's own hooks and keeps the user's identity (ADR-0005).
 *
 * Every hook here is a canary that writes a file; none may run. Each test has
 * a control that proves its canary fires under plain git.
 *
 * Run with: make test
 *
 * @module
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import {
  behaviour,
  exchangeGit,
  type GlobalArgs,
  REFUSED,
} from "./agent_exchange.ts";

/**
 * The git these tests run: TEST_GIT, else the one on PATH. Config-defined
 * hooks (hook.<name>.command) need git 2.55 or newer, so an older git fails
 * loudly instead of passing without testing them.
 */
const GIT = Deno.env.get("TEST_GIT") ?? "git";
const version = new TextDecoder().decode(
  (await new Deno.Command(GIT, { args: ["--version"], stdout: "piped" })
    .output()).stdout,
);
const [major, minor] = (/(\d+)\.(\d+)/.exec(version) ?? []).slice(1).map(
  Number,
);
if (!(major > 2 || (major === 2 && minor >= 55))) {
  throw new Error(
    `These tests need git 2.55 or newer for config-defined hooks; ${GIT} is ${version.trim()}. Set TEST_GIT.`,
  );
}

const IDENTITY = [
  "GIT_AUTHOR_NAME",
  "GIT_AUTHOR_EMAIL",
  "GIT_COMMITTER_NAME",
  "GIT_COMMITTER_EMAIL",
];

/** Plain git, with whatever HOME is set now. */
async function plain(dir: string, ...args: string[]) {
  const out = await new Deno.Command(GIT, {
    args: ["-C", dir, ...args],
    stdout: "piped",
    stderr: "piped",
  }).output();
  return { code: out.code, stdout: new TextDecoder().decode(out.stdout) };
}

const exists = (path: string) => Deno.stat(path).then(() => true, () => false);

/**
 * A temp HOME whose .gitconfig plants a hooks folder, a config-defined hook
 * and an includeIf that names the user, and an exchange with no identity of
 * its own. The test runs with HOME pointing there and the identity env unset.
 */
async function world(
  t: (w: {
    dir: string;
    home: string;
    canaries: string[];
  }) => Promise<void>,
) {
  const home = await Deno.makeTempDir({ prefix: "ax-home-" });
  const dir = await Deno.makeTempDir({ prefix: "ax-cut-" });
  const hooks = `${home}/hooks`;
  await Deno.mkdir(hooks);
  const canaries = [`${home}/folder-hook-ran`, `${home}/config-hook-ran`];
  await Deno.writeTextFile(
    `${hooks}/pre-commit`,
    `#!/bin/sh\ntouch ${canaries[0]}\n`,
  );
  await Deno.chmod(`${hooks}/pre-commit`, 0o755);
  await Deno.writeTextFile(
    `${home}/who.gitconfig`,
    "[user]\n\tname = Canary Owner\n\temail = owner@canary.invalid\n" +
      `[hook "inc"]\n\tcommand = touch ${home}/include-hook-ran\n` +
      "\tevent = pre-commit\n",
  );
  canaries.push(`${home}/include-hook-ran`);
  // A system config, and config passed in the environment, each with a hook.
  await Deno.writeTextFile(
    `${home}/system.gitconfig`,
    `[hook "sys"]\n\tcommand = touch ${home}/system-hook-ran\n\tevent = pre-commit\n`,
  );
  canaries.push(
    `${home}/system-hook-ran`,
    `${home}/env-hook-ran`,
    `${home}/param-hook-ran`,
  );
  const planted: Record<string, string> = {
    GIT_CONFIG_SYSTEM: `${home}/system.gitconfig`,
    // What `git -c` passes to the gits it runs (R4, mutant H4).
    GIT_CONFIG_PARAMETERS:
      `'hook.paramhook.command'='touch ${home}/param-hook-ran' 'hook.paramhook.event'='pre-commit'`,
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "hook.envhook.command",
    GIT_CONFIG_VALUE_0: `touch ${home}/env-hook-ran`,
    GIT_CONFIG_KEY_1: "hook.envhook.event",
    GIT_CONFIG_VALUE_1: "pre-commit",
  };
  await Deno.writeTextFile(
    `${home}/.gitconfig`,
    `[core]\n\thooksPath = ${hooks}\n` +
      `[hook "g"]\n\tcommand = touch ${canaries[1]}\n\tevent = pre-commit\n` +
      `[includeIf "gitdir:${dir}/"]\n\tpath = ${home}/who.gitconfig\n` +
      "[commit]\n\tgpgsign = false\n",
  );
  const saved = Object.fromEntries(
    [
      "HOME",
      "XDG_CONFIG_HOME",
      "GIT_CONFIG_NOSYSTEM",
      ...IDENTITY,
      ...Object.keys(planted),
    ]
      .map((k) => [k, Deno.env.get(k)]),
  );
  try {
    Deno.env.set("HOME", home);
    for (const k of ["XDG_CONFIG_HOME", "GIT_CONFIG_NOSYSTEM", ...IDENTITY]) {
      Deno.env.delete(k);
    }
    for (const [k, v] of Object.entries(planted)) Deno.env.set(k, v);
    await plain(dir, "init", "-q", "-b", "main");
    await Deno.writeTextFile(`${dir}/a.txt`, "a\n");
    await plain(dir, "add", "a.txt");
    await t({ dir, home, canaries });
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
    await Deno.remove(home, { recursive: true });
    await Deno.remove(dir, { recursive: true });
  }
}

Deno.test("AX-HOOK control: under plain git, every planted hook runs", async () => {
  await world(async ({ dir, canaries }) => {
    assertEquals((await plain(dir, "commit", "-q", "-m", "plain")).code, 0);
    for (const c of canaries) assert(await exists(c), c);
  });
});

Deno.test("AX-HOOK: no global, config-defined or included hook runs, and the commit keeps the user's identity", async () => {
  await world(async ({ dir, canaries }) => {
    const git = exchangeGit(dir, GIT);
    const out = await git(["commit", "-q", "-m", "cut"]);
    assertEquals(out.code, 0, out.stderr);
    for (const c of canaries) assertEquals(await exists(c), false, c);
    const who = await plain(dir, "log", "-1", "--format=%an <%ae>|%cn <%ce>");
    assertEquals(
      who.stdout.trim(),
      "Canary Owner <owner@canary.invalid>|Canary Owner <owner@canary.invalid>",
    );
  });
});

Deno.test("AX-HOOK: identity already in the environment wins over the config", async () => {
  await world(async ({ dir }) => {
    Deno.env.set("GIT_AUTHOR_NAME", "Env Author");
    Deno.env.set("GIT_AUTHOR_EMAIL", "env@canary.invalid");
    assertEquals(
      (await exchangeGit(dir, GIT)(["commit", "-q", "-m", "e"])).code,
      0,
    );
    const who = await plain(dir, "log", "-1", "--format=%an <%ae>|%cn");
    assertEquals(
      who.stdout.trim(),
      "Env Author <env@canary.invalid>|Canary Owner",
    );
  });
});

Deno.test("AX-HOOK: the exchange's own hooks are refused, and nothing runs or is committed", async () => {
  const cases: Array<[string, (dir: string, home: string) => Promise<void>]> = [
    ["config-defined hook", async (dir, home) => {
      await plain(dir, "config", "hook.mine.command", `touch ${home}/own-ran`);
      await plain(dir, "config", "hook.mine.event", "pre-commit");
    }],
    ["repo core.hooksPath", async (dir, home) => {
      await plain(dir, "config", "core.hooksPath", `${home}/hooks`);
    }],
    ["hook script in .git/hooks", async (dir, home) => {
      await Deno.writeTextFile(
        `${dir}/.git/hooks/pre-commit`,
        `#!/bin/sh\ntouch ${home}/own-ran\n`,
      );
      await Deno.chmod(`${dir}/.git/hooks/pre-commit`, 0o755);
    }],
  ];
  for (const [name, plant] of cases) {
    await world(async ({ dir, home, canaries }) => {
      await plant(dir, home);
      const out = await exchangeGit(dir, GIT)(["commit", "-q", "-m", "x"]);
      assert(out.code !== 0, name);
      assertStringIncludes(out.stderr, "hook", name);
      assertEquals(await exists(`${home}/own-ran`), false, name);
      for (const c of canaries) assertEquals(await exists(c), false, name);
      assert((await plain(dir, "rev-parse", "HEAD")).code !== 0, name);
    });
  }
});

Deno.test("AX-HOOK: a sample hook git ships is not a hook", async () => {
  await world(async ({ dir }) => {
    await Deno.writeTextFile(
      `${dir}/.git/hooks/pre-commit.sample`,
      "#!/bin/sh\n",
    );
    await Deno.chmod(`${dir}/.git/hooks/pre-commit.sample`, 0o755);
    await Deno.writeTextFile(`${dir}/.git/hooks/notes.txt`, "not run\n");
    assertEquals(
      (await exchangeGit(dir, GIT)(["commit", "-q", "-m", "s"])).code,
      0,
    );
  });
});

Deno.test("AX-HOOK: a hook script that appears after the check still doesn't run", async () => {
  await world(async ({ dir, home }) => {
    // A git that plants a hook in the exchange just before it commits.
    const racer = `${home}/racing-git`;
    await Deno.writeTextFile(
      racer,
      [
        "#!/bin/sh",
        'case " $* " in *" commit "*)',
        `  printf '#!/bin/sh\\ntouch ${home}/late-ran\\n' > ${dir}/.git/hooks/pre-commit`,
        `  chmod +x ${dir}/.git/hooks/pre-commit ;;`,
        "esac",
        `exec ${GIT} "$@"`,
        "",
      ].join("\n"),
    );
    await Deno.chmod(racer, 0o755);
    const out = await exchangeGit(dir, racer)(["commit", "-q", "-m", "r"]);
    assertEquals(out.code, 0, out.stderr);
    assert(await exists(`${dir}/.git/hooks/pre-commit`));
    assertEquals(await exists(`${home}/late-ran`), false);
  });
});

Deno.test("AX-HOOK: the behavior's own git is the cut one", async () => {
  await world(async ({ dir, home }) => {
    await Deno.writeTextFile(
      `${dir}/.git/hooks/pre-commit`,
      `#!/bin/sh\ntouch ${home}/own-ran\n`,
    );
    await Deno.chmod(`${dir}/.git/hooks/pre-commit`, 0o755);
    const deps = behaviour.deps({ exchangeDir: dir } as GlobalArgs);
    const out = await deps.git(["commit", "-q", "-m", "x"]);
    assert(out.code !== 0);
    assertStringIncludes(out.stderr, "hooks of its own");
    assertEquals(await exists(`${home}/own-ran`), false);
  });
});

/** A script that records it ran; git runs it as an fsmonitor hook. */
async function monitor(path: string, ran: string) {
  await Deno.writeTextFile(path, `#!/bin/sh\ntouch ${ran}\nexit 1\n`);
  await Deno.chmod(path, 0o755);
}

Deno.test("AX-HOOK: the exchange's own core.fsmonitor doesn't run on git status (R2)", async () => {
  await world(async ({ dir, home }) => {
    await monitor(`${home}/own-monitor`, `${home}/own-monitor-ran`);
    await plain(dir, "config", "core.fsmonitor", `${home}/own-monitor`);
    const out = await exchangeGit(dir, GIT)(["status", "--porcelain"]);
    assertEquals(out.code, 0, out.stderr);
    assertEquals(await exists(`${home}/own-monitor-ran`), false);
    // Control: plain git runs it.
    await plain(dir, "status", "--porcelain");
    assert(await exists(`${home}/own-monitor-ran`));
  });
});

Deno.test("AX-HOOK: git status runs no global post-index-change hook or fsmonitor (HOOKFIX c)", async () => {
  await world(async ({ dir, home }) => {
    await monitor(`${home}/monitor`, `${home}/monitor-ran`);
    await Deno.writeTextFile(
      `${home}/.gitconfig`,
      `[hook "idx"]\n\tcommand = touch ${home}/index-hook-ran\n\tevent = post-index-change\n` +
        `[core]\n\tfsmonitor = ${home}/monitor\n`,
      { append: true },
    );
    const stale = async () => {
      await Deno.writeTextFile(`${dir}/a.txt`, "a\n");
      await Deno.utime(`${dir}/a.txt`, 1, 1);
    };
    await stale();
    const out = await exchangeGit(dir, GIT)(["status", "--porcelain"]);
    assertEquals(out.code, 0, out.stderr);
    for (const c of ["index-hook-ran", "monitor-ran"]) {
      assertEquals(await exists(`${home}/${c}`), false, c);
    }
    await stale();
    await plain(dir, "status", "--porcelain");
    for (const c of ["index-hook-ran", "monitor-ran"]) {
      assert(await exists(`${home}/${c}`), `control: ${c}`);
    }
  });
});

Deno.test("AX-HOOK: an exchange whose config can't be read is refused, with its own exit code (R4 H11, R3)", async () => {
  await world(async ({ dir, home }) => {
    await Deno.writeTextFile(
      `${dir}/.git/config`,
      `[hook "mine"]\n\tcommand = touch ${home}/own-ran\n\tevent = pre-commit\n[[broken\n`,
    );
    const out = await exchangeGit(dir, GIT)(["commit", "-q", "-m", "x"]);
    assertEquals(out.code, REFUSED, out.stderr);
    assertStringIncludes(out.stderr, "Can't tell whether the exchange");
    assertEquals(await exists(`${home}/own-ran`), false);
  });
});

Deno.test("AX-HOOK: a refusal has its own exit code, so a caller can't read it as git's answer (R3)", async () => {
  await world(async ({ dir, home }) => {
    await plain(dir, "config", "hook.mine.command", `touch ${home}/own-ran`);
    await plain(dir, "config", "hook.mine.event", "pre-commit");
    const out = await exchangeGit(dir, GIT)(["cat-file", "-e", "HEAD:a.txt"]);
    assertEquals(out.code, REFUSED);
    assert(![0, 1, 128].includes(out.code), String(out.code));
  });
});
