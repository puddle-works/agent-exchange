/**
 * @puddleworks/agent-exchange — Herdr agent exchange: hand work between Capture, Factory and Herdr agents
 *
 * Hand work between Capture, Factory and Herdr agents as handoffs committed to a Git exchange, start a factory lead on a claimed handoff, and, in one phrase, hand a request to factory and start a factory lead on it, shown in a tab of the Herdr window and told to build; and run fresh Herdr reviewers or workers whose replies are recorded there. Needs Herdr (`hc`, and `herdr-app` for the tab) and Nightwire's role templates.
 *
 * Output: The handoff it opened or claimed, as text: its path in the exchange,
 * the request number and title, the outcome spec path and the exchange commit,
 * or the whenEmpty line when there is nothing to pick up. For startLead, the
 * factory lead it started on a claimed handoff: the lead's terminal and how to
 * attach to it, the handoff's path and the lead record's exchange commit, or
 * why it started nothing. For handAndStartLead, request #N handed, claimed and
 * given a factory lead that is building it: the lead's terminal and its tab in
 * the Herdr window (or the hc attach line when the window is not open), the
 * handoff's path and the lead record's exchange commit; a lead already live on
 * it, named with its tab, with nothing started; the step that failed and what
 * is left; or the whenEmpty line when the request isn't agreed.
 *
 * The exchange layout it reads and writes:
 *
 * - `workspaces/<to>/in/from-<sender>/<handoff>/syn.md` open, `syn-ack.md`
 *   claimed, `ack.md` closed, `cancel.md` cancelled.
 * - Every other record in `workspaces/<sender>/out/<sender>/`: the exported
 *   spec `outcome-spec-<id>.v<version>.json`, and a reviewer's
 *   `<tags>-<time>-verdict.md`.
 * - A factory lead's record, `workspaces/factory/out/factory/<handoff>-lead.md`,
 *   whose first line is `terminal: <address>`: startLead and handAndStartLead
 *   write it (a new commit each time a lead is started), as `/lead` does.
 *
 * Each record is written as a new file (never over one that exists) and
 * committed by itself straight away, with the exchange's own git identity;
 * the one exception is a lead record whose lead is no longer live, which
 * the lead step writes over in a new commit. History is only added to.
 *
 * Out of scope:
 * - Any change to Capture itself. herdr agents connect through the existing invokeAndParse seam.
 * - Any Capture step after start_building (record_build_result and the rest): the lead takes those with the owner's yes.
 * - Merging, pushing, releasing or publishing without the owner's approval of the exact commit ID: the go-ahead to build does not change this.
 * - Answering a dialog a new agent waits at, such as Claude Code's folder-trust prompt, or attaching to its terminal for the owner.
 * - Leads for any recipient other than factory.
 * - Changes to the hc role templates, to /lead, to Herdr or to the Nightwire mods and Exchange panel.
 * - Choosing which Herdr space the lead's tab goes in beyond what terminal.keep does.
 * - A remote for the exchange, or pushing it anywhere.
 *
 * @module
 */
import { z } from "npm:zod@4.6.7";

/** Settings fixed once per model instance by the builder, not the person running it. */
export const GlobalArgsSchema = z.object({
  exchangeDir: z.string().min(1).describe(
    "Absolute path of the agent exchange Git repo, such as ~/git/agent-exchange expanded.",
  ),
  captureRepoDir: z.string().min(1).describe(
    "Absolute path of the swamp repo that runs Capture (the desk).",
  ),
  captureAs: z.string().min(1).describe(
    "Your email in Capture's people list; Capture commands act as this person.",
  ),
  sender: z.string().min(1).describe(
    "The exchange name handoffs come from, such as capture: they are written under in/from-<sender>/.",
  ),
  hcBin: z.string().min(1).describe("The herdr-core binary or its hc alias."),
  agentTemplate: z.string().min(1).describe(
    "The hc template invokeAndParse starts: claude-reviewer (its verdict is committed to the exchange) or claude-worker. reviewRound needs a reviewer.",
  ),
  agentCwd: z.string().min(1).describe(
    "Working directory the herdr agent starts in.",
  ),
  leadTemplate: z.string().min(1).optional().describe(
    "The hc lead template startLead starts, such as claude-lead. Leave it unset if you don't start leads; startLead then refuses and names it.",
  ),
  leadCwd: z.string().min(1).optional().describe(
    "The builder's folder the factory lead starts in, such as ~/dev/builder-workbench expanded. Leave it unset if you don't start leads; startLead then refuses and names it.",
  ),
  startTimeoutMs: z.coerce.number().int().min(10_000).max(600_000).optional()
    .describe(
      "How long startLead and handAndStartLead wait for Herdr to confirm a lead's start, in milliseconds, from 10000 to 600000. Leave it unset for 60000 (60 s). A start not confirmed in time is ended and removed.",
    ),
});
/** The settings, as the run method receives them. */
export type GlobalArgs = z.infer<typeof GlobalArgsSchema>;

/** Arguments for `run` — one per specification input. */
export const RunArgsSchema = z.object({
  number: z.number().int().default(0).describe(
    "The Capture request to hand to factory, such as 42. Leave it at 0 to pick up the last thing instead: the newest open handoff to factory, or else the most recently agreed request you are on.",
  ),
});
/** The inputs of one run. */
export type RunArgs = z.infer<typeof RunArgsSchema>;

const to = z.string().describe(
  "Who the handoff is addressed to, such as factory: workspaces/<to>/in/.",
);
const handoff = z.string().describe(
  "The handoff's folder name, such as request-42-v1.",
);

/** Arguments for `open`. */
export const OpenArgsSchema = z.object({
  to,
  handoff,
  // Data, as it is committed as given: a swamp that honours data: true passes
  // `${{ ... }}` in it through unevaluated (AX716-F3).
  body: z.string().describe("The brief: what syn.md says.").meta({
    data: true,
  }),
});
/** Arguments for `claim`. */
export const ClaimArgsSchema = z.object({ to, handoff });
/** Arguments for `cancel`. */
export const CancelArgsSchema = z.object({
  to,
  handoff,
  reason: z.string().min(1).max(500).describe(
    "Why the work stops, such as the request being withdrawn in Capture.",
  ).meta({ data: true }),
  stopLead: z.boolean().default(false).describe(
    "End a factory lead that is still live on the handoff. Without it, a live lead stops the cancel.",
  ),
});
/** Arguments for `close`. */
export const CloseArgsSchema = z.object({
  to,
  handoff,
  buildResult: z.string().describe(
    "Absolute path of the build result the build recorded (record_build_result); ~/ is expanded.",
  ),
});
/** Arguments for `list`. */
export const ListArgsSchema = z.object({ to });
// Data, so a swamp that honours data: true passes `${{ ... }}` in it through
// unevaluated (AX757-4).
const recordText = z.string().describe(
  "What the record says, as given: it is written as is, so put no credentials in it.",
).meta({ data: true });
/** Arguments for `question` and `receipt`. */
export const NoteArgsSchema = z.object({ to, handoff, text: recordText });
/** Arguments for `decision`. */
export const DecisionArgsSchema = z.object({
  to,
  handoff,
  question: z.number().int().min(1).optional().describe(
    "The number of the question this decides, such as 2 for question-2.md. Leave it out for a decision that answers no question.",
  ),
  text: recordText,
});
/** Arguments for `startLead`. */
export const StartLeadArgsSchema = z.object({
  number: z.number().int().min(1).describe(
    "The Capture request whose claimed handoff to factory gets a lead, such as 42.",
  ),
});
/** Arguments for `handAndStartLead`. */
export const HandAndStartLeadArgsSchema = z.object({
  number: z.number().int().min(1).describe(
    "The Capture request to hand to factory and start a factory lead on, such as 42.",
  ),
  allowBuilding: z.boolean().default(false).describe(
    "Hand over a request that Capture already shows as building, which another builder may be working on. Off by default.",
  ),
});
/** Arguments for `invokeAndParse`, as Capture's review and stand-in workflows pass them. */
export const InvokeArgsSchema = z.object({
  prompt: z.string().min(1).describe("What the agent is asked."),
  tags: z.record(z.string(), z.coerce.string()).default({}).describe(
    "Labels for the run, such as capture-request: <id>; they name the verdict file.",
  ),
  wallTimeoutMs: z.number().int().min(1000).max(3_600_000).optional().describe(
    "How long the turn may take in all, in milliseconds, such as Capture's stand-in turn length. From 1 s to 1 hour. The agent is stopped then, whether or not it has finished, and a reply first seen after it fails the turn. Leave it unset for the model's own 25 minutes.",
  ),
});
/** Arguments for `reviewRound`: one round of review of one exact commit. */
export const ReviewRoundArgsSchema = z.object({
  request: z.string().describe(
    "What is being reviewed, as a name: lowercase letters, digits, '.', '_' or '-', such as agent-exchange-765. It names the request record.",
  ),
  round: z.number().describe(
    "The round number, a whole number from 1. The caller decides whether another round is needed.",
  ),
  repo: z.string().describe(
    "The candidate repo, on one line, such as puddle-works/agent-exchange. Refused when it carries credentials: a URL with any user name before the @ and the host, ssh:// URLs included; a user name, a colon and a password before the @ with no scheme; or a query or fragment key that names a secret (containing token, secret, password or passwd, api_key, api-key or apikey, auth, signature or credential, or exactly sig).",
  ),
  commit: z.string().describe(
    "The candidate's full 40-character commit ID in lowercase hex. Short IDs and branch names are refused.",
  ),
  // Data, so a swamp that honours data: true passes it through unevaluated.
  prompt: z.string().describe(
    "What the reviewer is asked, as given. It goes into the request record, so put no credentials in it.",
  ).meta({ data: true }),
});

/** Arguments for `status`. */
export const StatusArgsSchema = z.object({
  to: z.string().default("factory").describe(
    "Who the handoff is addressed to, such as factory: workspaces/<to>/in/. Leave it unset for factory.",
  ),
  // A string or a whole number, so a recipe's int capture passed with
  // --literal-inputs fits; the method reads it as text (AX960-P6).
  handoff: z.union([z.string(), z.number().int().positive()]).describe(
    "The handoff's folder name, such as request-791-v1, or a Capture request number, such as 791, meaning that request's handoff with the highest version.",
  ),
});

/** One handoff in an answer. */
export const ItemSchema = z.object({
  to: z.string(),
  from: z.string(),
  name: z.string(),
  /** The handoff's folder, relative to the exchange. */
  path: z.string(),
  state: z.enum(["open", "claimed", "closed", "cancelled"]),
  number: z.number().int().optional(),
  title: z.string().optional(),
  /** The outcome spec's absolute path. */
  spec: z.string().optional(),
  /** The exchange commit that wrote this record, when this run wrote one. */
  commit: z.string().optional(),
  /** startLead: the lead's Herdr terminal address. */
  terminal: z.string().optional(),
  /**
   * startLead: the lead record's path; question, decision and receipt: the
   * file they wrote. Relative to the exchange.
   */
  record: z.string().optional(),
  /** list: an open handoff's questions with no decision, when it has any. */
  questions: z.array(z.string()).optional(),
});
/** One handoff in an answer. */
export type Item = z.infer<typeof ItemSchema>;

/** One lead or helper terminal in a terminals answer. */
export const TerminalSchema = z.object({
  /** The hc terminal address. */
  address: z.string(),
  /** Its role label; a terminal only a lead record names counts as a lead. */
  role: z.enum(["lead", "helper"]),
  /** Live by /lead's rule: hc shows it live, running a program, not a shell. */
  live: z.boolean(),
  /** The exchange's lead records naming it, relative to the exchange. */
  records: z.array(z.string()),
  /** The Capture request numbers of those records. */
  requests: z.array(z.number().int()),
  /** "<space> / <tab>" as the open Herdr window shows it, or null. */
  tab: z.string().nullable(),
  /** Why there is no tab to name. */
  why: z.string().optional(),
});
/** One lead or helper terminal in a terminals answer. */
export type Terminal = z.infer<typeof TerminalSchema>;

/** One review round from reviewRound. */
export const ReviewRoundSchema = z.object({
  request: z.string(),
  round: z.number().int(),
  repo: z.string(),
  /** The candidate's full commit ID. */
  commit: z.string(),
  /** The review request record, relative to the exchange. */
  requestRecord: z.string(),
  /** The exchange commit that holds the request record alone. */
  requestCommit: z.string(),
  /** The reviewer's hc terminal, or the name it was started with. */
  terminal: z.string(),
  /** PASS or FAIL, as the committed verdict file starts. */
  verdict: z.enum(["PASS", "FAIL"]).optional(),
  /** The verdict file, relative to the exchange. */
  verdictFile: z.string().optional(),
  verdictCommit: z.string().optional(),
  /** Why the round has no committed verdict. */
  failed: z.string().optional(),
  /** Whether hc no longer has the reviewer's terminal; null when hc get failed. */
  reviewerGone: z.boolean().nullable(),
});
/** One review round from reviewRound. */
export type ReviewRound = z.infer<typeof ReviewRoundSchema>;

/** One record of a handoff, with the commit that added it. */
export const DatedRecordSchema = z.object({
  /** The file's name. */
  name: z.string(),
  /** Its path, relative to the exchange. */
  path: z.string(),
  /** The short id of the commit that added it, or null when uncommitted. */
  commit: z.string().nullable(),
  /** That commit's date, "YYYY-MM-DD HH:MM" in its own offset, or null. */
  date: z.string().nullable(),
  /** Whether it is in the working tree but not committed. */
  uncommitted: z.boolean(),
});
/** One record of a handoff, with the commit that added it. */
export type DatedRecord = z.infer<typeof DatedRecordSchema>;

/** One lead terminal a handoff's lead record names, as `hc get` shows it. */
export const LeadStatusSchema = z.object({
  terminal: z.string(),
  /** live and not live by terminals' rule; not found when hc doesn't know it. */
  status: z.enum(["live", "not live", "not found", "unknown"]),
  /** hc's status.state, such as working, when hc answered. */
  state: z.string().optional(),
  /** The terminal's title, when hc answered. */
  title: z.string().optional(),
  /** Why it is unknown. */
  reason: z.string().optional(),
});
/** One lead terminal in a status answer. */
export type LeadStatus = z.infer<typeof LeadStatusSchema>;

/** The latest verdict file of one review kind and round. */
export const VerdictStatusSchema = z.object({
  /** The name's kind, such as plan or code; review when the name has none. */
  kind: z.string(),
  /** The name's rN, or null when it has none. */
  round: z.number().int().nullable(),
  /** The first line's verdict, or unreadable. */
  verdict: z.enum(["PASS", "FAIL", "unreadable"]),
  /** The file, relative to the exchange. */
  file: z.string(),
});
/** The latest verdict of one kind and round. */
export type VerdictStatus = z.infer<typeof VerdictStatusSchema>;

/** One handoff's whole picture, from `status`. */
export const HandoffStatusSchema = z.object({
  to: z.string(),
  from: z.string(),
  name: z.string(),
  /** The handoff's folder, relative to the exchange. */
  path: z.string(),
  stage: z.enum(["open", "claimed", "closed", "cancelled"]),
  /** syn.md, syn-ack.md, ack.md and cancel.md, those that exist. */
  records: z.array(DatedRecordSchema),
  notes: z.object({
    questions: z.number().int(),
    decisions: z.number().int(),
    receipts: z.number().int(),
    /** Question numbers no decision answers. */
    unanswered: z.array(z.number().int()),
    /** Notes in the folder that are not committed. */
    uncommitted: z.array(z.string()),
  }),
  /** workspaces/<to>/out/<to>/<handoff>-lead.md, or null when there is none. */
  leadRecord: z.string().nullable(),
  leads: z.array(LeadStatusSchema),
  /** Every file in workspaces/<to>/out/<to>/ named <handoff>-…, by name. */
  outRecords: z.array(DatedRecordSchema),
  /** The latest verdict per kind and round. */
  verdicts: z.array(VerdictStatusSchema),
  exchange: z.object({
    clean: z.boolean(),
    /** Changed and untracked paths in the working tree. */
    changed: z.number().int(),
    /** Those under this handoff's folder or its out/ records. */
    underHandoff: z.array(z.string()),
  }),
  /** Stage, records, notes, lead, out/ and exchange lines. */
  text: z.string(),
  /** Stage, lead, out/ and exchange lines. */
  shortText: z.string(),
  /** One line: the lead's liveness. */
  leadText: z.string(),
});
/** One handoff's whole picture, from `status`. */
export type HandoffStatus = z.infer<typeof HandoffStatusSchema>;

/** What the result resource holds: the app spec's output. */
const RESULT_DESCRIPTION = [
  "The handoff it opened or claimed, as text: its path in the exchange, ",
  "the request number and title, the outcome spec path and the exchange ",
  "commit, or the whenEmpty line when there is nothing to pick up. For ",
  "startLead, the factory lead it started on a claimed handoff: the ",
  "lead's terminal and how to attach to it, the handoff's path and the ",
  "lead record's exchange commit, or why it started nothing. For ",
  "handAndStartLead, request #N handed, claimed and given a factory lead ",
  "that is building it: the lead's terminal and its tab in the Herdr ",
  "window (or the hc attach line when the window is not open), the ",
  "handoff's path and the lead record's exchange commit; a lead already ",
  "live on it, named with its tab, with nothing started; the step that ",
  "failed and what is left; or the whenEmpty line when the request isn't ",
  "agreed. For terminals, one line per lead or helper terminal: live or ",
  "not, its request and lead record, and its tab or why it has none, with ",
  'the same in terminals; or "No lead or helper terminals.". For ',
  "giveTab, the tab the window reads back, or why it has none. For ",
  "reviewRound, the round's request record, its verdict or why it has ",
  "none, and whether the reviewer's terminal is gone, with the same in ",
  "round.",
].join("");

/**
 * One run's result. The handoff it opened or claimed, as text: its path in the
 * exchange, the request number and title, the outcome spec path and the
 * exchange commit, or the whenEmpty line when there is nothing to pick up. For
 * startLead, the factory lead it started on a claimed handoff: the lead's
 * terminal and how to attach to it, the handoff's path and the lead record's
 * exchange commit, or why it started nothing. For handAndStartLead, request #N
 * handed, claimed and given a factory lead that is building it: the lead's
 * terminal and its tab in the Herdr window (or the hc attach line when the
 * window is not open), the handoff's path and the lead record's exchange
 * commit; a lead already live on it, named with its tab, with nothing started;
 * the step that failed and what is left; or the whenEmpty line when the
 * request isn't agreed. For terminals, one line per lead or helper terminal,
 * with the same in `terminals`; for giveTab, the tab read back; for
 * reviewRound, the round, with the same in `round`.
 */
export const ResultSchema = z.object({
  /** The method's own arguments: each method writes its own. */
  args: z.record(z.string(), z.unknown()),
  items: z.array(ItemSchema),
  text: z.string(),
  /** terminals: each lead and helper terminal. */
  terminals: z.array(TerminalSchema).optional(),
  /** reviewRound: the round. */
  round: ReviewRoundSchema.optional(),
  /** status: each handoff found, one per sender. */
  status: z.array(HandoffStatusSchema).optional(),
  ranAt: z.iso.datetime(),
});
/** One run's result, as written to the result resource. */
export type Result = z.infer<typeof ResultSchema>;

/** What invokeAndParse writes; Capture's workflows read `parsedResponse`. */
export const ResponseSchema = z.object({
  parsedResponse: z.record(z.string(), z.unknown()),
  rawResponse: z.string(),
  terminal: z.string(),
  tags: z.record(z.string(), z.string()),
  verdictFile: z.string().optional(),
  commit: z.string().optional(),
  commitError: z.string().optional(),
  ranAt: z.iso.datetime(),
});
/** What invokeAndParse returns and writes. */
export type Response = z.infer<typeof ResponseSchema>;

/** What a method's behaviour returns. */
export interface Answer {
  items: Item[];
  text: string;
  /** terminals: each lead and helper terminal. */
  terminals?: Terminal[];
  /** reviewRound: the round. */
  round?: ReviewRound;
  /** status: each handoff found, one per sender. */
  status?: HandoffStatus[];
}

// ------------------------------------------------------------ outside calls

/** Result of one command. */
export interface Ran {
  code: number;
  stdout: string;
  stderr: string;
}
/**
 * Runs one program with these arguments (never through a shell), within
 * `timeoutMs` when it is given, else the program's own bound.
 */
export type Exec = (args: string[], timeoutMs?: number) => Promise<Ran>;

/** Everything outside the model: injected so tests can fake swamp and hc. */
export interface Deps {
  /** `git -C <exchangeDir> …` */
  git: Exec;
  /** `swamp …` */
  swamp: Exec;
  /** `<hcBin> …` */
  hc: Exec;
  /** `herdr-app …`: the Herdr window, for the lead's tab. */
  herdrApp: Exec;
  now: () => Date;
  /** A short random suffix for an agent's name. */
  suffix: () => string;
  limits: {
    /** Seconds each `hc wait` may take before it checks in. */
    waitSeconds: number;
    /** How long invokeAndParse waits for a reply in all. */
    totalMs: number;
  };
  /** Waits between retries (default: a real timer). */
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Runs `program` with `args` (never through a shell) within `timeoutMs`. A run
 * the bound stops that exits nonzero, or one that can't start, comes back as
 * code -1, with the reason in stderr. A run the bound stops that still exits 0
 * keeps code 0 and its output (Y772 a, ADR-0016). Exported so tests can run
 * stand-in programs through it.
 */
export async function exec(
  program: string,
  args: string[],
  timeoutMs: number,
  env?: Record<string, string>,
): Promise<Ran> {
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  const bound = AbortSignal.timeout(timeoutMs);
  try {
    // swamp-quality-ignore deno-command: the exchange is a Git repo, Capture is read through the swamp CLI, agents are started with hc and given a tab with herdr-app; arguments are passed as an array, never through a shell
    const out = await new Deno.Command(program, {
      args,
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
      signal: bound,
      env,
    }).output();
    // Deno stops a run at its bound with SIGTERM and reports exit 143 (or
    // what a program that catches the signal exits with). Report it as -1,
    // like a run that couldn't start, naming the limit (Y772 a, ADR-0016).
    // A run that still exits 0 is taken as it is.
    if (bound.aborted && out.code !== 0) {
      const said = decode(out.stderr).trim();
      return {
        code: -1,
        stdout: decode(out.stdout),
        stderr: `${program}: stopped at its ${
          timeoutMs / 1000
        } s limit (exit ${out.code})${said ? `: ${said}` : ""}`,
      };
    }
    return {
      code: out.code,
      stdout: decode(out.stdout),
      stderr: decode(out.stderr),
    };
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    return { code: -1, stdout: "", stderr: `${program}: ${why}` };
  }
}

/**
 * The router allows a recipe 15 s; each swamp read stays well inside it. A
 * lead's start may take longer (ADR-0011).
 */
const SWAMP_TIMEOUT_MS = 8000;
const GIT_TIMEOUT_MS = 10_000;
const HC_TIMEOUT_MS = 30_000;
/**
 * startLead's `hc run` bound when the instance sets no startTimeoutMs. It can
 * outlast the router's 15 s: the router may stop waiting for the answer, but
 * the lead still starts and is recorded (ADR-0011).
 */
const START_TIMEOUT_MS = 60_000;
/** Every call after a lead's `hc run`: herdr-app's ls and keep, a screen read. */
const AFTER_START_MS = 3000;
/** startLead's `hc ls` and each `hc get`, before and after its `hc run`. */
const LOOK_MS = 3000;
/** How long to wait before reading the window once more after a keep. */
const RELIST_MS = 500;

/** How long a `hc wait` may run past its own `--timeout`. */
const WAIT_MARGIN_MS = 5000;

/**
 * The bound for one hc call: the caller's, else 30 s. A wait gets its own
 * `--timeout` plus 5 s, or waitSeconds plus 30 s when it gives none.
 */
export function hcTimeoutMs(
  args: string[],
  timeoutMs: number | undefined,
  waitSeconds: number,
): number {
  if (timeoutMs !== undefined) return timeoutMs;
  if (args[0] !== "wait") return HC_TIMEOUT_MS;
  const at = args.indexOf("--timeout");
  const seconds = at >= 0 ? Number(args[at + 1]) : NaN;
  return Number.isFinite(seconds) && seconds > 0
    ? seconds * 1000 + WAIT_MARGIN_MS
    : (waitSeconds + 30) * 1000;
}

/**
 * What every exchange git call runs without (AX-HOOK, ADR-0005): the global
 * and system config, and any config passed in the environment. Settings in
 * the exchange repo's own config still apply.
 */
const CUT_CONFIG: Record<string, string> = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_COUNT: "0",
  GIT_CONFIG_PARAMETERS: "",
};
/**
 * The exit code of a call the exchange's git refuses, unused by git itself, so
 * a caller can tell a refusal from git's own answer (R3).
 */
export const REFUSED = 125;
const IDENTITY_ENV: Array<[string, "user.name" | "user.email"]> = [
  ["GIT_AUTHOR_NAME", "user.name"],
  ["GIT_COMMITTER_NAME", "user.name"],
  ["GIT_AUTHOR_EMAIL", "user.email"],
  ["GIT_COMMITTER_EMAIL", "user.email"],
];

/**
 * The exchange's git. Each call runs with the global and system config cut
 * and hooks pinned off (`core.hooksPath=/dev/null`), and is refused when the
 * exchange defines hooks of its own: a `hook.*` setting, a `core.hooksPath`,
 * or a hook script in its hooks folder. The user's name and email are read
 * once from the real config, before the cut, and passed back as
 * GIT_AUTHOR_* and GIT_COMMITTER_*; ones already in the environment win.
 */
export function exchangeGit(dir: string, gitBin = "git"): Exec {
  const cut = (
    args: string[],
    ms: number,
    env: Record<string, string> = {},
    pin = true,
  ) =>
    exec(
      gitBin,
      [
        "-C",
        dir,
        ...(pin
          ? ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"]
          : []),
        ...args,
      ],
      ms,
      { ...CUT_CONFIG, ...env },
    );
  let identity: Promise<Record<string, string>> | null = null;
  const who = () =>
    identity ??= (async () => {
      const read = async (key: string) => {
        const out = await exec(
          gitBin,
          ["-C", dir, "config", "--get", key],
          GIT_TIMEOUT_MS,
        );
        return out.code === 0 ? out.stdout.trim() : "";
      };
      const values = {
        "user.name": await read("user.name"),
        "user.email": await read("user.email"),
      };
      const env: Record<string, string> = {};
      for (const [name, key] of IDENTITY_ENV) {
        if (values[key] && Deno.env.get(name) === undefined) {
          env[name] = values[key];
        }
      }
      return env;
    })();
  let hooksDir: Promise<string | null> | null = null;
  const hooksFolder = () =>
    hooksDir ??= cut(
      ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      GIT_TIMEOUT_MS,
    ).then((out) => out.code === 0 ? `${out.stdout.trim()}/hooks` : null);
  const refused = (why: string) => ({
    code: REFUSED,
    stdout: "",
    stderr:
      `The exchange ${dir} has hooks of its own (${why}), so agent-exchange doesn't run git there. Remove them from the exchange; agent-exchange runs no hooks.`,
  });
  return async (args, timeoutMs) => {
    const config = await cut(
      [
        "config",
        "--show-scope",
        "--get-regexp",
        "^(hook\\..*|core\\.hookspath)$",
      ],
      GIT_TIMEOUT_MS,
      {},
      false,
    ); // read-only, and the pin would list itself
    if (config.code === 0 && config.stdout.trim()) {
      const keys = config.stdout.trim().split("\n").map((l) =>
        l.split(/\s+/)[1]
      );
      return refused(`git config ${[...new Set(keys)].join(", ")}`);
    }
    if (config.code !== 1 && config.code !== 0) {
      return {
        ...config,
        code: REFUSED,
        stderr: `Can't tell whether the exchange ${dir} has hooks: ${
          (config.stderr || config.stdout).trim().slice(0, 300)
        }`,
      };
    }
    const folder = await hooksFolder();
    if (folder) {
      try {
        for await (const entry of Deno.readDir(folder)) {
          if (entry.name.endsWith(".sample")) continue;
          const info = await Deno.stat(`${folder}/${entry.name}`);
          if (info.isFile && ((info.mode ?? 0) & 0o111) !== 0) {
            return refused(`${folder}/${entry.name}`);
          }
        }
      } catch (e) {
        if (!(e instanceof Deno.errors.NotFound)) throw e;
      }
    }
    return cut(args, timeoutMs ?? GIT_TIMEOUT_MS, await who());
  };
}

/**
 * How often a turn's `hc wait` checks in, in seconds. hc answers `blocked` by
 * the check-in; the wait's bound is the check-in plus 5 s. A `blocked` answer
 * is then followed by the screen read, kill and rm at 3 s each (a wait cut at
 * its bound by kill and rm only): 44 s at worst (Y739 a, ADR-0015). It was
 * 60 s, a 74 s worst case.
 */
const WAIT_SECONDS = 30;

function realDeps(settings: GlobalArgs): Deps {
  const waitSeconds = WAIT_SECONDS;
  return {
    git: exchangeGit(settings.exchangeDir),
    swamp: (args) => exec("swamp", args, SWAMP_TIMEOUT_MS),
    hc: (args, timeoutMs) =>
      exec(settings.hcBin, args, hcTimeoutMs(args, timeoutMs, waitSeconds)),
    herdrApp: (args, timeoutMs) =>
      exec("herdr-app", args, timeoutMs ?? AFTER_START_MS),
    now: () => new Date(),
    suffix,
    limits: { waitSeconds, totalMs: 25 * 60_000 },
  };
}

/** Eight random letters and digits: `ax-` plus these fits hc's name rule. */
function suffix(): string {
  const abc = "abcdefghijklmnopqrstuvwxyz0123456789";
  return Array.from(
    crypto.getRandomValues(new Uint8Array(8)),
    (b) => abc[b % abc.length],
  ).join("");
}

// ---------------------------------------------------------------- the layout

const NAME = /^[a-z0-9][a-z0-9._-]*$/;
const RECIPIENT = "factory";
const WHEN_EMPTY =
  "Nothing to pick up: no open handoff for factory and no agreed request you're on.";
const REQUEST_HANDOFF = /^request-([1-9][0-9]*)-v([1-9][0-9]*)$/;

function checkName(what: string, value: string): string {
  if (!NAME.test(value) || value.includes("..")) {
    throw new Error(
      `${what} must be lowercase letters, digits, '.', '_' or '-', with no '/' or '..': ${
        JSON.stringify(value)
      }`,
    );
  }
  return value;
}

const inbox = (recipient: string) => `workspaces/${recipient}/in`;
const handoffDir = (recipient: string, from: string, name: string) =>
  `${inbox(recipient)}/from-${from}/${name}`;
const outbox = (sender: string) => `workspaces/${sender}/out/${sender}`;

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.lstat(path);
    return true;
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return false;
    throw e;
  }
}

/** A handoff's state from the files in its folder. */
async function stateOf(abs: string): Promise<Item["state"] | null> {
  if (await exists(`${abs}/cancel.md`)) return "cancelled";
  if (await exists(`${abs}/ack.md`)) return "closed";
  if (await exists(`${abs}/syn-ack.md`)) return "claimed";
  if (await exists(`${abs}/syn.md`)) return "open";
  return null;
}

/** Every handoff of that name addressed to `recipient`, from any sender. */
async function findHandoff(
  dir: string,
  recipient: string,
  name: string,
): Promise<Array<{ from: string; path: string }>> {
  const found: Array<{ from: string; path: string }> = [];
  try {
    for await (const entry of Deno.readDir(`${dir}/${inbox(recipient)}`)) {
      if (!entry.isDirectory || !entry.name.startsWith("from-")) continue;
      const from = entry.name.slice("from-".length);
      const path = handoffDir(recipient, from, name);
      if (await exists(`${dir}/${path}/syn.md`)) found.push({ from, path });
    }
  } catch (e) {
    if (!(e instanceof Deno.errors.NotFound)) throw e;
  }
  return found;
}

// ------------------------------------------------------------ writing records

async function git(deps: Deps, args: string[]): Promise<string> {
  const out = await deps.git(args);
  if (out.code !== 0) {
    throw new Error(
      `git ${
        args.find((a) => !a.startsWith("-")) ?? args[0]
      } failed in the exchange: ${
        (out.stderr || out.stdout).trim().slice(0, 400)
      }`,
    );
  }
  return out.stdout;
}

/**
 * Write new files and commit exactly them in one commit; returns its id.
 *
 * A path that exists is refused before anything is written. If the commit
 * fails, each path that is not in HEAD is unstaged and removed, so the tree
 * and the index are as they were; a path that is in HEAD (another agent's
 * commit took it) is left alone.
 */
async function commitRecords(
  dir: string,
  deps: Deps,
  files: Array<{ path: string; text: string }>,
  message: string,
): Promise<string> {
  for (const f of files) {
    if (await exists(`${dir}/${f.path}`)) {
      throw new Error(
        `${f.path} already exists in the exchange; nothing was written`,
      );
    }
  }
  const paths = files.map((f) => f.path);
  const made: string[] = [];
  const madeDirs: string[] = [];
  try {
    for (const f of files) {
      const parts = f.path.split("/");
      for (let i = 1; i < parts.length; i++) {
        const sub = `${dir}/${parts.slice(0, i).join("/")}`;
        if (!(await exists(sub))) {
          await Deno.mkdir(sub);
          madeDirs.push(sub);
        }
      }
      await Deno.writeTextFile(`${dir}/${f.path}`, f.text, { createNew: true });
      made.push(f.path);
    }
    await git(deps, ["add", "--", ...paths]);
    await git(deps, ["commit", "-q", "-m", message, "--", ...paths]);
    return (await git(deps, ["rev-parse", "HEAD"])).trim();
  } catch (e) {
    const left: string[] = [];
    for (const path of made) {
      const inHead = await deps.git(["cat-file", "-e", `HEAD:${path}`]);
      if (inHead.code === 0) continue;
      // A refusal isn't "not in HEAD": the file may be committed, so keep it.
      if (inHead.code === REFUSED) {
        left.push(path);
        continue;
      }
      await deps.git(["rm", "--cached", "-q", "--ignore-unmatch", "--", path]);
      await Deno.remove(`${dir}/${path}`).catch(() => {});
    }
    for (const sub of madeDirs.reverse()) {
      await Deno.remove(sub).catch(() => {});
    }
    const why = e instanceof Error ? e.message : String(e);
    if (left.length) {
      throw new Error(
        `The exchange commit failed: ${why}. git was refused while checking whether ${
          left.join(", ")
        } is committed, so it was left in place; check it with git status in the exchange.`,
      );
    }
    throw new Error(
      `The exchange commit failed, so nothing was recorded: ${why}`,
    );
  }
}

// ------------------------------------------------------------- front matter

/** The facts a Capture handoff's syn.md starts with. */
interface Facts {
  request: string;
  number: number;
  title: string;
  version: number;
  specHash: string;
  /** The spec's path, relative to the exchange. */
  spec: string;
  page: string;
}

/** Front matter with every value as JSON, so no title can break it. */
function frontMatter(facts: Facts): string {
  const lines = Object.entries(facts).map(([k, v]) =>
    `${k}: ${JSON.stringify(v)}`
  );
  return `---\n${lines.join("\n")}\n---\n`;
}

function readFacts(text: string): Facts | null {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return null;
  const facts: Record<string, unknown> = {};
  for (const line of m[1].split("\n")) {
    const at = line.indexOf(": ");
    if (at < 1) return null;
    try {
      facts[line.slice(0, at)] = JSON.parse(line.slice(at + 2));
    } catch {
      return null;
    }
  }
  const ok = typeof facts.request === "string" &&
    Number.isInteger(facts.number) && typeof facts.spec === "string" &&
    Number.isInteger(facts.version);
  return ok ? facts as unknown as Facts : null;
}

/** A title on one line, with no terminal control characters, for answers. */
function oneLine(text: string): string {
  // deno-lint-ignore no-control-regex
  return text.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
}

// -------------------------------------------------------- open, claim, close

/** Open a handoff: write and commit its syn.md. */
export async function open(
  args: z.infer<typeof OpenArgsSchema>,
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Answer> {
  const recipient = checkName("to", args.to);
  const name = checkName("handoff", args.handoff);
  const sender = checkName("sender", settings.sender);
  if (args.body.trim() === "") throw new Error("The body is empty");
  const path = handoffDir(recipient, sender, name);
  if (await exists(`${settings.exchangeDir}/${path}`)) {
    throw new Error(`The handoff ${path} already exists`);
  }
  const commit = await commitRecords(
    settings.exchangeDir,
    deps,
    [{ path: `${path}/syn.md`, text: args.body }],
    `${sender}: open ${name} for ${recipient}`,
  );
  return {
    items: [{ to: recipient, from: sender, name, path, state: "open", commit }],
    text: `Opened ${path}/syn.md (exchange commit ${commit.slice(0, 7)}).`,
  };
}

async function onlyHandoff(
  settings: GlobalArgs,
  recipient: string,
  name: string,
): Promise<{ from: string; path: string }> {
  const found = await findHandoff(settings.exchangeDir, recipient, name);
  if (found.length === 0) {
    throw new Error(`There is no handoff ${name} for ${recipient}`);
  }
  if (found.length > 1) {
    throw new Error(
      `${name} is a handoff for ${recipient} from more than one sender: ${
        found.map((f) => f.from).join(", ")
      }`,
    );
  }
  return found[0];
}

async function claimAt(
  settings: GlobalArgs,
  deps: Deps,
  recipient: string,
  from: string,
  name: string,
): Promise<string> {
  const path = handoffDir(recipient, from, name);
  const state = await stateOf(`${settings.exchangeDir}/${path}`);
  if (state !== "open") {
    throw new Error(`The handoff ${path} is ${state ?? "missing"}, not open`);
  }
  return await commitRecords(
    settings.exchangeDir,
    deps,
    [{
      path: `${path}/syn-ack.md`,
      text: `claimed by ${recipient}, ${deps.now().toISOString()}\n`,
    }],
    `${recipient}: claim ${name} from ${from}`,
  );
}

/** The factory leads live on handoff `name`: its record's, then labelled ones. */
async function liveLeads(
  settings: GlobalArgs,
  deps: Deps,
  name: string,
): Promise<string[]> {
  const live = new Set<string>();
  const recordPath = `${settings.exchangeDir}/${
    outbox(RECIPIENT)
  }/${name}-lead.md`;
  if (await exists(recordPath)) {
    const m = RECORD_LINE.exec(
      (await Deno.readTextFile(recordPath)).split("\n")[0],
    );
    if (m && ADDRESS.test(m[1]) && await isLive(deps, m[1])) live.add(m[1]);
  }
  for (const t of await labelled(deps, `handoff=${name}`)) {
    if (!live.has(t.address) && await isLive(deps, t.address)) {
      live.add(t.address);
    }
  }
  return [...live];
}

/**
 * Cancel an open or claimed handoff whose work stops without a build (#16):
 * commit its cancel.md with the reason. A live factory lead on it stops the
 * cancel, unless `stopLead` ends it first; the answer says which. A cancelled
 * handoff can't be claimed, listed or given a lead. Cancelling again answers
 * with the first cancel; a closed handoff, whose build is recorded, is
 * refused.
 */
export async function cancel(
  args: z.input<typeof CancelArgsSchema>,
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Answer> {
  const recipient = checkName("to", args.to);
  const name = checkName("handoff", args.handoff);
  const reason = oneLine(args.reason ?? "");
  if (!reason) throw new Error("Give the reason the work stops");
  const { from, path } = await onlyHandoff(settings, recipient, name);
  const dir = settings.exchangeDir;
  const state = await stateOf(`${dir}/${path}`);
  if (state === "closed") {
    throw new Error(
      `The handoff ${path} is closed: its build is recorded (ack.md), so it isn't cancelled`,
    );
  }
  if (state === "cancelled") {
    const first = await Deno.readTextFile(`${dir}/${path}/cancel.md`);
    const commit = (await git(deps, [
      "log",
      "-1",
      "--format=%H",
      "--",
      `${path}/cancel.md`,
    ])).trim();
    const why = /^reason: (.*)$/m.exec(first)?.[1] ?? "";
    return {
      items: [{ to: recipient, from, name, path, state: "cancelled", commit }],
      text: `${path} is already cancelled (exchange commit ${
        commit.slice(0, 7)
      }): ${why}. Nothing was changed.`,
    };
  }

  let live: string[] = [];
  if (recipient === RECIPIENT) {
    try {
      live = await liveLeads(settings, deps, name);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(
        `${why.replace(NOTHING_STARTED, "").trim()} Nothing was cancelled.`,
      );
    }
  }
  if (live.length && !args.stopLead) {
    throw new Error(
      `A factory lead is live on ${name}: terminal ${
        live.join(", ")
      }. Nothing was cancelled. Pass stopLead: true to end it and cancel.`,
    );
  }
  for (const t of live) {
    await endTerminal(deps, t);
    let still: boolean;
    try {
      still = await isLive(deps, t);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(
        `hc kill ${t} ran, but hc can't tell whether the lead ended (${why}), so nothing was cancelled. Check it with hc get ${t} and cancel again.`,
      );
    }
    if (still) {
      throw new Error(
        `The lead ${t} is still live after hc kill, so nothing was cancelled. End it yourself (hc kill ${t}) and cancel again.`,
      );
    }
  }
  const lead = live.length ? `${live.join(", ")} stopped` : "none found";
  let commit: string;
  try {
    commit = await commitRecords(
      dir,
      deps,
      [{
        path: `${path}/cancel.md`,
        text:
          `cancelled, ${deps.now().toISOString()}\n\nreason: ${reason}\nlead: ${lead}\n`,
      }],
      `${recipient}: cancel ${name} from ${from}`,
    );
  } catch (e) {
    if (!live.length) throw e;
    // R1: the stop happened, so say so; a retry finds no live lead.
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(
      `The lead ${
        live.join(", ")
      } was stopped, but the cancel isn't recorded: ${why}. Cancel again once the exchange can commit; it will record "lead: none found", because the lead has already ended.`,
    );
  }
  return {
    items: [{ to: recipient, from, name, path, state: "cancelled", commit }],
    text: `Cancelled ${path}: ${reason} (exchange commit ${
      commit.slice(0, 7)
    }). ${
      live.length
        ? `Stopped the lead ${live.join(", ")}.`
        : "No lead was found on it."
    }`,
  };
}

/** Claim an open handoff: write and commit its syn-ack.md. */
export async function claim(
  args: z.infer<typeof ClaimArgsSchema>,
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Answer> {
  const recipient = checkName("to", args.to);
  const name = checkName("handoff", args.handoff);
  const { from, path } = await onlyHandoff(settings, recipient, name);
  const commit = await claimAt(settings, deps, recipient, from, name);
  return {
    items: [{ to: recipient, from, name, path, state: "claimed", commit }],
    text: `Claimed ${path} (exchange commit ${commit.slice(0, 7)}).`,
  };
}

function expandHome(path: string): string {
  if (!path.startsWith("~/")) return path;
  const home = Deno.env.get("HOME");
  if (!home) throw new Error("HOME is not set, so ~/ can't be expanded");
  return `${home}/${path.slice(2)}`;
}

/** Close a claimed handoff: write and commit its ack.md with the build result's path. */
export async function close(
  args: z.infer<typeof CloseArgsSchema>,
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Answer> {
  const recipient = checkName("to", args.to);
  const name = checkName("handoff", args.handoff);
  const { from, path } = await onlyHandoff(settings, recipient, name);
  const state = await stateOf(`${settings.exchangeDir}/${path}`);
  if (state !== "claimed") {
    throw new Error(
      `The handoff ${path} is ${state}, not claimed: claim it before closing it`,
    );
  }
  const wanted = expandHome(args.buildResult.trim());
  if (!wanted.startsWith("/")) {
    throw new Error(`buildResult must be an absolute path: ${wanted}`);
  }
  let buildResult: string;
  try {
    buildResult = await Deno.realPath(wanted);
  } catch {
    throw new Error(`The build result ${wanted} does not exist`);
  }
  const commit = await commitRecords(
    settings.exchangeDir,
    deps,
    [{
      path: `${path}/ack.md`,
      text:
        `closed by ${recipient}, ${deps.now().toISOString()}\n\nbuild result: ${buildResult}\n`,
    }],
    `${recipient}: close ${name} from ${from}`,
  );
  return {
    items: [{ to: recipient, from, name, path, state: "closed", commit }],
    text: `Closed ${path}: ack.md holds ${buildResult} (exchange commit ${
      commit.slice(0, 7)
    }).`,
  };
}

// ----------------------------------- questions, decisions and receipts

/** The records an agent leaves beside a handoff's syn.md (ADR-0010). */
type NoteKind = "question" | "decision" | "receipt";
/**
 * A decision's answers line. `decision` writes it only as the record's second
 * line, under its header, so only that line is read: the same words in the
 * decision's text answer nothing (AX757-2).
 */
const ANSWERS = /^answers: question-([1-9][0-9]*)\.md$/;

/**
 * The numbers of the `kind` files in handoff folder `path`: those on disk,
 * committed or not, and those in HEAD, even if deleted from the work tree.
 */
async function numbersOf(
  settings: GlobalArgs,
  deps: Deps,
  path: string,
  kind: NoteKind,
): Promise<number[]> {
  const shape = new RegExp(`^${kind}-([1-9][0-9]*)\\.md$`);
  const names: string[] = [];
  for await (const entry of Deno.readDir(`${settings.exchangeDir}/${path}`)) {
    names.push(entry.name);
  }
  const tree = await git(deps, [
    "ls-tree",
    "--name-only",
    "HEAD",
    "--",
    `${path}/`,
  ]);
  for (const line of tree.split("\n")) {
    if (line.startsWith(`${path}/`)) names.push(line.slice(path.length + 1));
  }
  const numbers = new Set<number>();
  for (const name of names) {
    const m = shape.exec(name);
    if (m) numbers.add(Number(m[1]));
  }
  return [...numbers].sort((a, b) => a - b);
}

/**
 * Write the next `<kind>-<n>.md` in an open or claimed handoff's folder and
 * commit it by itself. `n` is one more than the highest of that kind in the
 * folder or in HEAD, so no file, written or committed, is ever written over.
 */
async function note(
  settings: GlobalArgs,
  deps: Deps,
  args: { to: string; handoff: string; text: string },
  kind: NoteKind,
  answers?: number,
): Promise<Answer> {
  const recipient = checkName("to", args.to);
  const name = checkName("handoff", args.handoff);
  const sender = checkName("sender", settings.sender);
  if (args.text.trim() === "") throw new Error(`The ${kind}'s text is empty`);
  const { from, path } = await onlyHandoff(settings, recipient, name);
  const abs = `${settings.exchangeDir}/${path}`;
  const state = await stateOf(abs);
  if (state !== "open" && state !== "claimed") {
    throw new Error(
      `The handoff ${path} is ${state}, so it takes no more records`,
    );
  }
  if (
    answers !== undefined &&
    !(await numbersOf(settings, deps, path, "question")).includes(answers)
  ) {
    throw new Error(
      `${path} has no question-${answers}.md for this decision to answer`,
    );
  }
  const n = ((await numbersOf(settings, deps, path, kind)).at(-1) ?? 0) + 1;
  const file = `${path}/${kind}-${n}.md`;
  const text = [
    `${kind} ${n} by ${sender}, ${deps.now().toISOString()}`,
    ...(answers === undefined ? [] : [`answers: question-${answers}.md`]),
    "",
    args.text.endsWith("\n") ? args.text : `${args.text}\n`,
  ].join("\n");
  const commit = await commitRecords(
    settings.exchangeDir,
    deps,
    [{ path: file, text }],
    `${sender}: ${kind} ${n} on ${name} for ${recipient}`,
  );
  const did = kind === "question"
    ? `Asked question ${n}`
    : `Recorded ${kind} ${n}`;
  return {
    items: [{
      to: recipient,
      from,
      name,
      path,
      state,
      commit,
      record: file,
    }],
    text: `${did} on ${path}${
      answers === undefined ? "" : `, answering question-${answers}.md`
    }: ${file} (exchange commit ${commit.slice(0, 7)}).`,
  };
}

/** Ask a question on a handoff: commit its next question-<n>.md. */
export function question(
  args: z.infer<typeof NoteArgsSchema>,
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Answer> {
  return note(settings, deps, args, "question");
}

/** Record a decision on a handoff, answering a question if one is named. */
export function decision(
  args: z.infer<typeof DecisionArgsSchema>,
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Answer> {
  return note(settings, deps, args, "decision", args.question);
}

/** Record a receipt on a handoff: what was received or done. */
export function receipt(
  args: z.infer<typeof NoteArgsSchema>,
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Answer> {
  return note(settings, deps, args, "receipt");
}

/**
 * The committed questions in handoff folder `path` that no committed
 * decision names, in number order. `files` is HEAD's tree.
 */
async function unanswered(
  deps: Deps,
  files: Set<string>,
  path: string,
): Promise<string[]> {
  const asked: number[] = [];
  const decided = new Set<number>();
  for (const file of files) {
    if (!file.startsWith(`${path}/`)) continue;
    const base = file.slice(path.length + 1);
    const q = /^question-([1-9][0-9]*)\.md$/.exec(base);
    if (q) asked.push(Number(q[1]));
    if (/^decision-[1-9][0-9]*\.md$/.test(base)) {
      const record = await git(deps, ["show", `HEAD:${file}`]);
      const m = ANSWERS.exec(record.split(/\r?\n/)[1] ?? "");
      if (m) decided.add(Number(m[1]));
    }
  }
  return asked.sort((a, b) => a - b).filter((n) => !decided.has(n)).map((n) =>
    `question-${n}.md`
  );
}

// ------------------------------------------------------------------- list

/** The open handoffs for `recipient`, newest first by the commit that added their syn.md. */
async function openHandoffs(
  deps: Deps,
  recipient: string,
): Promise<Item[]> {
  const root = inbox(recipient);
  const tree = await deps.git([
    "ls-tree",
    "-r",
    "--name-only",
    "HEAD",
    "--",
    root,
  ]);
  if (tree.code !== 0) {
    if (/not a valid object name|bad revision/i.test(tree.stderr)) return [];
    throw new Error(
      `git ls-tree failed in the exchange: ${tree.stderr.trim()}`,
    );
  }
  const files = new Set(tree.stdout.split("\n").filter(Boolean));
  const log = await git(deps, [
    "log",
    "--diff-filter=A",
    "--name-only",
    "--format=",
    "--",
    root,
  ]);
  const order = new Map<string, number>();
  for (const line of log.split("\n")) {
    if (line && !order.has(line)) order.set(line, order.size);
  }
  const shape = new RegExp(
    `^${root.replaceAll(".", "\\.")}/from-([^/]+)/([^/]+)/syn\\.md$`,
  );
  const items: Array<Item & { rank: number }> = [];
  for (const file of files) {
    const m = shape.exec(file);
    if (!m) continue;
    const path = file.slice(0, -"/syn.md".length);
    if (
      files.has(`${path}/syn-ack.md`) || files.has(`${path}/ack.md`) ||
      files.has(`${path}/cancel.md`)
    ) {
      continue;
    }
    const questions = await unanswered(deps, files, path);
    items.push({
      to: recipient,
      from: m[1],
      name: m[2],
      path,
      state: "open",
      ...(questions.length ? { questions } : {}),
      rank: order.get(file) ?? Number.MAX_SAFE_INTEGER,
    });
  }
  return items
    .sort((a, b) => a.rank - b.rank || a.path.localeCompare(b.path))
    .map(({ rank: _rank, ...item }) => item);
}

/** List a recipient's open handoffs, newest first. */
export async function list(
  args: z.infer<typeof ListArgsSchema>,
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Answer> {
  const recipient = checkName("to", args.to);
  const items = await openHandoffs(deps, recipient);
  const lines = items.map((i) =>
    `${i.path} (from ${i.from})${
      i.questions ? `, unanswered: ${i.questions.join(", ")}` : ""
    }`
  );
  return {
    items,
    text: items.length
      ? [`${items.length} open for ${recipient}, newest first:`, ...lines].join(
        "\n",
      )
      : `No open handoff for ${recipient}.`,
  };
}

// --------------------------------------------------------- reading Capture

const StoredRequestSchema = z.object({
  id: z.string(),
  number: z.number().int(),
  title: z.string(),
  status: z.string(),
  specifications: z.array(
    z.object({ version: z.number().int(), status: z.string() }).loose(),
  ).default([]),
  agreements: z.array(
    z.object({ specVersion: z.number().int(), agreedAt: z.string() }).loose(),
  ).default([]),
  participants: z.array(
    z.object({ userId: z.string().optional(), email: z.string().nullish() })
      .loose(),
  ).default([]),
  transitions: z.array(
    z.object({ to: z.string().optional(), by: z.string().optional() }).loose(),
  ).default([]),
}).loose();
type StoredRequest = z.infer<typeof StoredRequestSchema>;

/**
 * Whether Capture's last move of the request to building was made as
 * captureAs (Y556). No record of it counts as another builder's.
 */
function builtByOwner(r: StoredRequest, captureAs: string): boolean {
  const me = r.participants.find((p) =>
    typeof p.email === "string" &&
    p.email.toLowerCase() === captureAs.toLowerCase()
  )?.userId;
  const last = r.transitions.filter((t) => t.to === "building").at(-1);
  return Boolean(me && last && last.by === me);
}

/** The version a request is agreed at now, or null when it is not agreed. */
function agreedVersion(r: StoredRequest): number | null {
  if (r.status !== "agreed") return null;
  return r.specifications.find((s) => s.status === "agreed")?.version ?? null;
}

function failed(what: string, out: Ran): Error {
  return new Error(
    `${what} failed (exit ${out.code}): ${
      (out.stderr || out.stdout).trim().slice(0, 400)
    }`,
  );
}

/** Capture's stored requests, read without running Capture. */
async function storedRequests(
  settings: GlobalArgs,
  deps: Deps,
): Promise<StoredRequest[]> {
  const out = await deps.swamp([
    "data",
    "query",
    'modelName == "capture" && isLatest && specName == "request"',
    "--repo-dir",
    settings.captureRepoDir,
    "--select",
    "content",
    "--json",
  ]);
  if (out.code !== 0) throw failed("Reading Capture's requests", out);
  try {
    return z.object({ results: z.array(StoredRequestSchema) })
      .parse(JSON.parse(out.stdout)).results;
  } catch {
    throw new Error(
      `Capture in ${settings.captureRepoDir} gave requests that can't be read`,
    );
  }
}

/** The data a nested `swamp behavior run … --json` wrote, by name. */
function artifact(out: Ran, name: string): Record<string, unknown> {
  // Skip any {"event": …} progress lines before the result.
  const text = out.stdout.split("\n").filter((l) => !/^\{"event":/.test(l))
    .join("\n");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("Capture's answer was not JSON");
  }
  const found = (parsed as { dataArtifacts?: unknown[] }).dataArtifacts?.find(
    (a) => (a as { name?: unknown }).name === name,
  ) as { attributes?: unknown } | undefined;
  if (!found || typeof found.attributes !== "object" || !found.attributes) {
    throw new Error(`Capture wrote no ${name}`);
  }
  return found.attributes as Record<string, unknown>;
}

/** The ids of the agreed requests the owner is on (Capture's list_requests). */
async function mineAgreed(
  settings: GlobalArgs,
  deps: Deps,
): Promise<Set<string>> {
  const out = await deps.swamp([
    "behavior",
    "run",
    "capture",
    "list_requests",
    "--repo-dir",
    settings.captureRepoDir,
    "--input",
    "scope=mine",
    "--input",
    "status=agreed",
    "--input",
    `as=${settings.captureAs}`,
    "--json",
  ]);
  if (out.code !== 0) throw failed("Capture's list_requests", out);
  const items = artifact(out, "requests-mine-agreed").items;
  if (!Array.isArray(items)) throw new Error("Capture's list has no items");
  return new Set(
    items.map((i) => (i as { id?: unknown }).id).filter((id): id is string =>
      typeof id === "string"
    ),
  );
}

/** Every `email` field emptied: the exchange holds no email addresses. */
function withoutEmails(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutEmails);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map((
      [k, v],
    ) => [k, k === "email" && typeof v === "string" ? "" : withoutEmails(v)]),
  );
}

/** Export the agreed outcome spec with Capture's export_outcome_spec. */
async function exportSpec(
  settings: GlobalArgs,
  deps: Deps,
  request: StoredRequest,
  version: number,
): Promise<Record<string, unknown>> {
  const out = await deps.swamp([
    "behavior",
    "run",
    "capture",
    "export_outcome_spec",
    "--repo-dir",
    settings.captureRepoDir,
    "--input",
    `id=${request.id}`,
    "--input",
    `as=${settings.captureAs}`,
    "--json",
  ]);
  if (out.code !== 0) throw failed("Capture's export_outcome_spec", out);
  const spec = artifact(out, `outcome-spec-${request.id}`);
  const doc = spec as {
    request?: { id?: unknown };
    specification?: { version?: unknown };
  };
  if (
    doc.request?.id !== request.id || doc.specification?.version !== version
  ) {
    throw new Error(
      `Capture exported a spec for another request or version than #${request.number} v${version}`,
    );
  }
  return withoutEmails(spec) as Record<string, unknown>;
}

// ------------------------------------------------------------------ run

const requestHandoff = (r: StoredRequest, version: number) =>
  `request-${r.number}-v${version}`;

/** The owner's go-ahead: in every new syn.md and every lead's first task. */
function goAhead(number: number): string {
  return `The owner has asked for the build to start. Picking up this handoff moves #${number} to building in Capture; if Capture still shows it as agreed, run start_building on #${number}. Go straight on into the build without asking first. If #${number} is neither agreed nor building, stop and tell the owner instead of building. If #${number} is building but this handoff had no syn-ack.md when you found it, someone else is building it: stop and tell the owner instead of building. Questions on the spec, and approvals before merge, push, release or publish, still come to the owner.`;
}

/** What a lead's task adds when its request is already building. */
function buildingOk(number: number): string {
  return `#${number} is already building, and the owner allows this lead to go on with it: skip start_building and build.`;
}

/** Capture's reason from a failed nested swamp run, without its JSON wrapper. */
function reason(out: Ran): string {
  const text = (out.stderr || out.stdout).trim();
  try {
    const why = (JSON.parse(text) as { error?: unknown }).error;
    if (typeof why === "string") return oneLine(why).slice(0, 400);
  } catch {
    // Not JSON: show it as it is.
  }
  return oneLine(text).slice(0, 400) || `exit ${out.code}`;
}

/** What markBuilding found: `taken` when another builder moved it first. */
interface Marked {
  building: boolean;
  taken: boolean;
  line: string | null;
}

/**
 * Move a just-claimed request to building with Capture's start_building, as
 * the owner. Only an agreed request is moved. A refusal is reported, not
 * thrown: the claim is committed already and stays.
 */
async function markBuilding(
  settings: GlobalArgs,
  deps: Deps,
  request: StoredRequest,
  handoff: string,
): Promise<Marked> {
  if (request.status !== "agreed") {
    return { building: false, taken: false, line: null };
  }
  const out = await deps.swamp([
    "behavior",
    "run",
    "capture",
    "start_building",
    "--repo-dir",
    settings.captureRepoDir,
    "--input",
    `id=${request.id}`,
    "--input",
    `as=${settings.captureAs}`,
    "--json",
  ]);
  const not = (why: string): Marked => ({
    building: false,
    taken: false,
    line: `Capture didn't move #${request.number} to building: ${why}`,
  });
  if (out.code !== 0) {
    // Read Capture again (Y526, Y556): building now means either this call's
    // write landed before a timeout, or another builder won the race between
    // this exchange's read and its start_building.
    let now: StoredRequest | undefined;
    try {
      now = (await storedRequests(settings, deps)).find((r) =>
        r.id === request.id
      );
    } catch {
      now = undefined;
    }
    if (now?.status === "building") {
      if (builtByOwner(now, settings.captureAs)) {
        return {
          building: true,
          taken: false,
          line: `Capture now shows #${request.number} as building.`,
        };
      }
      return {
        building: false,
        taken: true,
        line:
          `Another builder moved #${request.number} to building first, so this exchange won't build it. The claim on ${handoff} stays. Cancel it unless you mean to build #${request.number}: swamp behavior run agent-exchange-model cancel --input to=${RECIPIENT} --input handoff=${handoff} --input reason=<why>. To build it anyway, run handAndStartLead with allowBuilding: true.`,
      };
    }
    if (out.code === -1) {
      return {
        building: false,
        taken: false,
        line: `Capture may not have moved #${request.number} to building: ${
          reason(out)
        }. Check its status before building.`,
      };
    }
    return not(reason(out));
  }
  try {
    const status = artifact(out, `request-${request.id}`).status;
    if (status !== "building") {
      return not(`its answer shows it as ${oneLine(String(status))}.`);
    }
  } catch (e) {
    return not(e instanceof Error ? e.message : String(e));
  }
  return {
    building: true,
    taken: false,
    line: `Capture now shows #${request.number} as building.`,
  };
}

/** The phrase that starts a factory lead on #number. */
const nextStep = (number: number) =>
  `Next step: say "start a factory lead for #${number}".`;

function closeLine(name: string): string {
  return `When the build result is recorded, close it: swamp behavior run agent-exchange-model close --input to=${RECIPIENT} --input handoff=${name} --input buildResult=<the build result's absolute path>`;
}

/** Hand an agreed request to factory: export its spec and open a handoff in one commit. */
async function hand(
  settings: GlobalArgs,
  deps: Deps,
  request: StoredRequest,
  version: number,
): Promise<Item> {
  const sender = checkName("sender", settings.sender);
  const name = requestHandoff(request, version);
  const path = handoffDir(RECIPIENT, sender, name);
  const specPath = `${
    outbox(sender)
  }/outcome-spec-${request.id}.v${version}.json`;
  const spec = await exportSpec(settings, deps, request, version);
  const agreement = (spec.agreement ?? {}) as { specHash?: unknown };
  const facts: Facts = {
    request: request.id,
    number: request.number,
    title: request.title,
    version,
    specHash: typeof agreement.specHash === "string" ? agreement.specHash : "",
    spec: specPath,
    page: String((spec.request as { url?: unknown })?.url ?? ""),
  };
  const body = `${frontMatter(facts)}
Capture request #${request.number}, agreed at version ${version}, is handed to ${RECIPIENT}.

The agreed outcome spec is in this exchange at
${specPath}

${goAhead(request.number)}
`;
  const commit = await commitRecords(
    settings.exchangeDir,
    deps,
    [
      { path: specPath, text: `${JSON.stringify(spec, null, 2)}\n` },
      { path: `${path}/syn.md`, text: body },
    ],
    `${sender}: hand #${request.number} v${version} to ${RECIPIENT} (${name})`,
  );
  return {
    to: RECIPIENT,
    from: sender,
    name,
    path,
    state: "open",
    number: request.number,
    title: request.title,
    spec: `${settings.exchangeDir}/${specPath}`,
    commit,
  };
}

async function handNumber(
  settings: GlobalArgs,
  deps: Deps,
  number: number,
): Promise<Answer> {
  const request = (await storedRequests(settings, deps)).find((r) =>
    r.number === number
  );
  if (!request) {
    return { items: [], text: `There is no request #${number} in Capture.` };
  }
  const title = oneLine(request.title);
  const version = agreedVersion(request);
  if (version === null) {
    return {
      items: [],
      text:
        `Request #${number} (${title}) is ${request.status}, not agreed, so nothing was handed to ${RECIPIENT}.`,
    };
  }
  const name = requestHandoff(request, version);
  const path = handoffDir(
    RECIPIENT,
    checkName("sender", settings.sender),
    name,
  );
  const state = await stateOf(`${settings.exchangeDir}/${path}`);
  if (state) {
    return {
      items: [],
      text:
        `Request #${number} v${version} was already handed to ${RECIPIENT}: ${path} is ${state}. Nothing new was opened.`,
    };
  }
  const item = await hand(settings, deps, request, version);
  return {
    items: [item],
    text: [
      `Handed #${number} ${title} to ${RECIPIENT}: ${item.path}/syn.md (exchange commit ${
        item.commit!.slice(0, 7)
      }).`,
      `Spec: ${item.spec}`,
      nextStep(number),
    ].join("\n"),
  };
}

function pickedUp(item: Item, how: string, marked: Marked): Answer {
  // Picking up again would claim the next request, so a retry is the lead
  // phrase; when another builder has it, there is nothing to retry or start.
  const building = marked.line && !marked.building && !marked.taken
    ? `${marked.line} To try again, say "start a factory lead for #${item.number}".`
    : marked.line;
  const next = marked.taken
    ? []
    : [nextStep(item.number!), closeLine(item.name)];
  return {
    items: [item],
    text: [
      `Picked up #${item.number} ${oneLine(item.title ?? "")} (${how}).`,
      `Handoff: ${item.name}, claimed at ${item.path} (exchange commit ${
        item.commit!.slice(0, 7)
      }).`,
      ...(building ? [building] : []),
      `Spec: ${item.spec}`,
      ...next,
    ].join("\n"),
  };
}

async function pickUp(settings: GlobalArgs, deps: Deps): Promise<Answer> {
  const sender = checkName("sender", settings.sender);
  const dir = settings.exchangeDir;
  // All reads first: the open handoffs, their facts and Capture's requests.
  const candidates: Array<{ item: Item; facts: Facts }> = [];
  for (const item of await openHandoffs(deps, RECIPIENT)) {
    const m = REQUEST_HANDOFF.exec(item.name);
    if (item.from !== sender || !m) continue;
    const facts = readFacts(
      await Deno.readTextFile(`${dir}/${item.path}/syn.md`),
    );
    if (
      !facts || facts.number !== Number(m[1]) || facts.version !== Number(m[2])
    ) continue;
    candidates.push({ item, facts });
  }
  const requests = await storedRequests(settings, deps);
  const byId = new Map(requests.map((r) => [r.id, r]));
  for (const { item, facts } of candidates) {
    const request = byId.get(facts.request);
    if (!request || agreedVersion(request) !== facts.version) continue;
    const commit = await claimAt(settings, deps, RECIPIENT, sender, item.name);
    const marked = await markBuilding(settings, deps, request, item.name);
    return pickedUp(
      {
        ...item,
        state: "claimed",
        number: facts.number,
        title: facts.title,
        spec: `${dir}/${facts.spec}`,
        commit,
      },
      "the newest open handoff",
      marked,
    );
  }
  // None: the most recently agreed request the owner is on, handed then claimed.
  const mine = await mineAgreed(settings, deps);
  const agreedAt = (r: StoredRequest, v: number) =>
    r.agreements.filter((a) => a.specVersion === v).map((a) => a.agreedAt)
      .sort().at(-1) ?? "";
  const ranked = requests
    .filter((r) => mine.has(r.id) && agreedVersion(r) !== null)
    .map((r) => ({
      r,
      v: agreedVersion(r)!,
      at: agreedAt(r, agreedVersion(r)!),
    }))
    .sort((a, b) => b.at.localeCompare(a.at) || b.r.number - a.r.number);
  for (const { r, v } of ranked) {
    const path = handoffDir(RECIPIENT, sender, requestHandoff(r, v));
    if (await stateOf(`${dir}/${path}`)) continue;
    const item = await hand(settings, deps, r, v);
    const commit = await claimAt(settings, deps, RECIPIENT, sender, item.name);
    const marked = await markBuilding(settings, deps, r, item.name);
    return pickedUp(
      { ...item, state: "claimed", commit },
      "no handoff was open, so the most recently agreed request you're on was handed and claimed",
      marked,
    );
  }
  return { items: [], text: WHEN_EMPTY };
}

/**
 * The recipes' method. A number above 0 hands that Capture request to
 * factory; 0 picks up the last thing: the newest open Capture handoff to
 * factory, or else the most recently agreed request the owner is on.
 */
export function run(
  args: RunArgs,
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Answer> {
  if (args.number < 0) {
    return Promise.reject(
      new Error(
        "number must be a request number, or 0 to pick up the last thing",
      ),
    );
  }
  return args.number > 0
    ? handNumber(settings, deps, args.number)
    : pickUp(settings, deps);
}

// ----------------------------------------------------------- invokeAndParse

/** The last top-level JSON object in a screen's history, or null. */
function lastJsonObject(
  text: string,
  excluded: Set<string> = new Set(),
): Record<string, unknown> | null {
  let last: Record<string, unknown> | null = null;
  for (let i = text.indexOf("{"); i >= 0; i = text.indexOf("{", i + 1)) {
    const end = matchingBrace(text, i);
    if (end < 0) continue;
    try {
      const v = JSON.parse(text.slice(i, end + 1));
      if (typeof v === "object" && v !== null && !Array.isArray(v)) {
        if (!excluded.has(JSON.stringify(v))) {
          last = v as Record<string, unknown>;
        }
        i = end;
      }
    } catch {
      // prose with braces: try the next one
    }
  }
  return last;
}

/** Where the object starting at `start` ends, minding strings; -1 if it doesn't. */
function matchingBrace(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i;
  }
  return -1;
}

/** A reply as an object: code fences stripped. */
function parseReply(text: string): Record<string, unknown> {
  const bare = text.trim().replace(/^```[a-z]*\n?/i, "").replace(/\n?```$/, "")
    .trim();
  let v: unknown;
  try {
    v = JSON.parse(bare);
  } catch {
    throw new Error(`The agent's reply is not JSON: ${bare.slice(0, 200)}`);
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) {
    throw new Error("The agent's reply is JSON but not an object");
  }
  return v as Record<string, unknown>;
}

const PASSING = new Set(["ready", "minor_revision", "pass"]);

/** PASS or FAIL for a reviewer's reply, as its verdict file starts. */
function verdictOf(reply: Record<string, unknown>): "PASS" | "FAIL" {
  const word = typeof reply.verdict === "string" ? reply.verdict : "";
  return PASSING.has(word.toLowerCase()) ? "PASS" : "FAIL";
}

function replyInstructions(file: string): string {
  return `

---
When you have your answer, write your JSON reply, and nothing else, to ${file} with this one shell command (it is outside every repo):

cat > ${file} <<'REPLY'
{ your JSON reply }
REPLY

Then end your turn. Do not write any other file.`;
}

async function hcJson(
  deps: Deps,
  args: string[],
  timeoutMs?: number,
): Promise<Record<string, unknown>> {
  const out = await deps.hc(args, timeoutMs);
  if (out.code !== 0) throw failed(`hc ${args[0]}`, out);
  try {
    return JSON.parse(out.stdout);
  } catch {
    throw new Error(`hc ${args[0]} did not answer in JSON`);
  }
}

/** A terminal's screen, or why `hc read` couldn't give it. */
async function readScreen(
  deps: Deps,
  terminal: string,
  lines = 0,
  timeoutMs?: number,
): Promise<{ text: string; error?: string }> {
  const out = await deps.hc([
    "read",
    terminal,
    "--json",
    ...(lines ? ["--lines", String(lines)] : []),
  ], timeoutMs);
  if (out.code !== 0) {
    return {
      text: "",
      error: oneLine((out.stderr || out.stdout).trim().slice(0, 300)) ||
        `hc read exited ${out.code}`,
    };
  }
  try {
    const text = JSON.parse(out.stdout).text;
    return typeof text === "string"
      ? { text }
      : { text: "", error: "hc read gave no text" };
  } catch {
    return { text: "", error: "hc read did not answer in JSON" };
  }
}

/** A screen to show, naming a read that failed instead of showing nothing. */
async function screen(
  deps: Deps,
  terminal: string,
  lines = 0,
  timeoutMs?: number,
): Promise<string> {
  const read = await readScreen(deps, terminal, lines, timeoutMs);
  return read.error ? `(couldn't read the screen: ${read.error})` : read.text;
}

const lastLines = (text: string, n = 12) =>
  text.trimEnd().split("\n").slice(-n).join("\n");

async function readReply(file: string): Promise<string | null> {
  try {
    const text = await Deno.readTextFile(file);
    return text.trim() ? text : null;
  } catch {
    return null;
  }
}

/**
 * Start a fresh herdr agent from `agentTemplate`, wait for its JSON reply,
 * parse it and end the agent. The agent is ended once `wallTimeoutMs` has
 * passed, when it is given, else `limits.totalMs`. With a reviewer template, its verdict is
 * committed to the exchange; a failed commit is reported, not thrown.
 */
export async function invokeAndParse(
  args: z.infer<typeof InvokeArgsSchema>,
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Omit<Response, "ranAt">> {
  // The turn's clock starts here, so starting the agent counts against it.
  const deadline = Date.now() +
    (args.wallTimeoutMs ?? deps.limits.totalMs);
  const reviewer = settings.agentTemplate.includes("reviewer");
  const name = `ax-${deps.suffix()}`;
  const tmp = await Deno.makeTempDir({ prefix: "agent-exchange-" });
  const file = `${tmp}/reply.json`;
  // Known before it starts, so a start that half-fails is still ended.
  let terminal = name;
  try {
    const started = await hcJson(deps, [
      "run",
      "--bg",
      "--json",
      "--no-parent",
      "--no-notify",
      "--name",
      name,
      "--cwd",
      settings.agentCwd,
      "--label",
      `role=${reviewer ? "reviewer" : "worker"}`,
      settings.agentTemplate,
      `${args.prompt}${replyInstructions(file)}`,
    ], Math.max(1, deadline - Date.now())); // M2: hc run has the time left
    terminal = typeof started.address === "string" ? started.address : name;
    const first = started.first_message as
      | { sent?: boolean; reason?: string | null }
      | null
      | undefined;
    if (first && first.sent === false) {
      throw new Error(
        `The agent ${terminal} is waiting at a dialog before its first message (${
          first.reason ?? "no reason given"
        }):\n${lastLines(await screen(deps, terminal, 0, AFTER_START_MS))}`,
      );
    }
    let raw = await readReply(file);
    while (raw === null && Date.now() < deadline) {
      // The last wait ends with the turn, not a check-in later.
      const left = Math.ceil((deadline - Date.now()) / 1000);
      const waited = await hcJson(deps, [
        "wait",
        terminal,
        "--json",
        "--timeout",
        String(Math.max(1, Math.min(deps.limits.waitSeconds, left))),
      ]);
      if (waited.status === "error") {
        throw new Error(
          `The agent ${terminal} reported an error:\n${
            lastLines(await screen(deps, terminal, 0, AFTER_START_MS))
          }`,
        );
      }
      raw = await readReply(file);
      if (raw !== null) break;
      const status = waited.status;
      if (status === "blocked") {
        throw new Error(
          `The agent ${terminal} is waiting at a prompt:\n${
            lastLines(await screen(deps, terminal, 0, AFTER_START_MS))
          }`,
        );
      }
      const stopped = waited.ended === true &&
        (waited.reason === "exit" ||
          (waited.reason === "status" &&
            ["done", "idle", "error"].includes(String(status))));
      if (stopped) break;
    }
    // A reply first seen after the deadline fails the turn, file or screen.
    if (Date.now() >= deadline) {
      throw new Error(
        `The agent ${terminal} gave no reply in time:\n${
          lastLines(await screen(deps, terminal, 2000, AFTER_START_MS))
        }`,
      );
    }
    let parsed: Record<string, unknown>;
    if (raw !== null) {
      parsed = parseReply(raw);
    } else {
      const read = await readScreen(deps, terminal, 2000, AFTER_START_MS);
      if (read.error) {
        throw new Error(
          `The agent ${terminal} left no reply file, and its screen couldn't be read (${read.error}), so its reply is unknown.`,
        );
      }
      const history = read.text;
      if (Date.now() >= deadline) {
        throw new Error(
          `The agent ${terminal} gave no reply in time:\n${lastLines(history)}`,
        );
      }
      // The terminal can echo the task itself. Its example JSON is input,
      // not an answer, even when the agent stops without reporting an error.
      // Nested objects count too: a wrapped echo can break the outer one.
      const promptObjects = new Set<string>();
      for (
        let i = args.prompt.indexOf("{");
        i >= 0;
        i = args.prompt.indexOf("{", i + 1)
      ) {
        const end = matchingBrace(args.prompt, i);
        if (end < 0) continue;
        try {
          const value = JSON.parse(args.prompt.slice(i, end + 1));
          if (
            typeof value === "object" && value !== null && !Array.isArray(value)
          ) {
            promptObjects.add(JSON.stringify(value));
          }
        } catch { /* Not a JSON object. */ }
      }
      const found = lastJsonObject(history, promptObjects);
      if (!found) {
        throw new Error(
          `The agent ${terminal} gave no reply${
            Date.now() >= deadline ? " in time" : ""
          } and its screen holds no JSON (no reply file, and nothing parsed as JSON):\n${
            lastLines(history)
          }`,
        );
      }
      parsed = found;
      raw = JSON.stringify(found);
    }
    const response: Omit<Response, "ranAt"> = {
      parsedResponse: parsed,
      rawResponse: raw,
      terminal,
      tags: args.tags,
    };
    if (reviewer) {
      Object.assign(
        response,
        await recordVerdict(settings, deps, args.tags, parsed, terminal),
      );
    }
    return response;
  } finally {
    await deps.hc(["kill", terminal, "--json"], LOOK_MS);
    await deps.hc(["rm", terminal, "--json"], LOOK_MS);
    await Deno.remove(tmp, { recursive: true }).catch(() => {});
  }
}

/** A name for the verdict file from the tags: lowercase words joined by '-'. */
function tagSlug(tags: Record<string, string>): string {
  const slug = Object.entries(tags).map(([k, v]) => `${k}-${v}`).join("-")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 80).replace(/-+$/, "");
  return slug || "agent";
}

async function recordVerdict(
  settings: GlobalArgs,
  deps: Deps,
  tags: Record<string, string>,
  reply: Record<string, unknown>,
  terminal: string,
): Promise<Pick<Response, "verdictFile" | "commit" | "commitError">> {
  const word = typeof reply.verdict === "string" ? reply.verdict : "";
  const verdict = verdictOf(reply);
  const time = deps.now().toISOString().replace(/[:.]/g, "-").toLowerCase();
  try {
    const sender = checkName("sender", settings.sender);
    const verdictFile = `${outbox(sender)}/${tagSlug(tags)}-${time}-verdict.md`;
    const text = [
      `verdict: ${verdict}`,
      "",
      `The ${settings.agentTemplate} agent ${terminal} answered ${
        JSON.stringify(word || "(no verdict)")
      }. ready, minor_revision and pass are PASS; anything else is FAIL.`,
      "",
      "Tags:",
      ...Object.entries(tags).map(([k, v]) => `- ${k}: ${v}`),
      "",
      "Reply:",
      "",
      "```json",
      JSON.stringify(reply, null, 2),
      "```",
      "",
    ].join("\n");
    const commit = await commitRecords(
      settings.exchangeDir,
      deps,
      [{ path: verdictFile, text }],
      `${sender}: ${settings.agentTemplate} verdict ${verdict} (${
        tagSlug(tags)
      })`,
    );
    return { verdictFile, commit };
  } catch (e) {
    return { commitError: e instanceof Error ? e.message : String(e) };
  }
}

// -------------------------------------------------------------- reviewRound

const FULL_COMMIT = /^[0-9a-f]{40}$/;
/**
 * A query or fragment key that holds a secret, such as token= or api_key=,
 * or an Azure SAS sig=.
 */
const SECRET_KEY =
  /[?&#;](?:sig=|[^=&#;?]*(?:token|secret|passw(?:or)?d|api[_-]?key|auth(?!or(?!i[sz]))|signature|credential)[^=&#;?]*=)/i;

/**
 * What credentials a repo name carries, or null: a user name in a URL's
 * authority (scheme://user@host), a user name and password without a scheme
 * (user:password@host or scp-style user:password@host:path), or a secret
 * query or fragment key. scp-style user@host:path with no password is a
 * plain SSH address and passes.
 */
function repoCredentials(repo: string): string | null {
  const scheme = /^[a-z][a-z0-9+.-]*:\/\//i.exec(repo);
  if (scheme) {
    const authority = repo.slice(scheme[0].length).split(/[/?#]/)[0];
    if (authority.includes("@")) return "a user name or password";
  } else {
    const at = repo.indexOf("@");
    if (at >= 0 && repo.slice(0, at).includes(":")) {
      return "a user name and password";
    }
  }
  return SECRET_KEY.test(repo) ? "a secret in its query" : null;
}

/**
 * One review round: commit a review request record for `repo` at `commit`,
 * run the review through invokeAndParse with the configured reviewer
 * template, whose verdict names the record, the repo and the commit, then
 * check that hc no longer has the reviewer. Bad inputs and a round that
 * already has a record are refused before anything is written or started. A
 * failed or unparseable reply leaves the record and commits no verdict; the
 * answer says why. One round per run: the caller decides on another.
 */
export async function reviewRound(
  args: z.infer<typeof ReviewRoundArgsSchema>,
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Answer> {
  const request = checkName("request", args.request);
  if (!Number.isInteger(args.round) || args.round < 1) {
    throw new Error(
      `round must be a whole number from 1: ${JSON.stringify(args.round)}`,
    );
  }
  if (!FULL_COMMIT.test(args.commit)) {
    throw new Error(
      `commit must be the candidate's full 40-character commit ID in lowercase hex, not a short ID or a branch name: ${
        JSON.stringify(args.commit)
      }`,
    );
  }
  // Credentials first, and no refusal repeats the value: an error is shown
  // and may be logged, and a secret in an undetected shape may be in it.
  const credentials = repoCredentials(args.repo);
  if (credentials) {
    throw new Error(
      `repo holds ${credentials}: name the repo without credentials`,
    );
  }
  const repo = args.repo.trim();
  if (!repo || /\p{Cc}/u.test(args.repo)) {
    throw new Error(
      `repo must be one line naming the candidate repo (it is ${args.repo.length} characters, ${
        repo ? "with a control character such as a line break" : "all blank"
      }); its value is not shown`,
    );
  }
  if (!args.prompt.trim()) throw new Error("prompt must say what to review");
  if (!settings.agentTemplate.includes("reviewer")) {
    throw new Error(
      `A review round needs a reviewer template, and agentTemplate is ${
        JSON.stringify(settings.agentTemplate)
      }; nothing was written.`,
    );
  }
  const sender = checkName("sender", settings.sender);
  const requestRecord = `${
    outbox(sender)
  }/${request}-round-${args.round}-review-request.md`;
  const head = `review round ${args.round} of ${request}`;
  // A record committed and then removed from disk still holds the round.
  const committed = await deps.git(["cat-file", "-e", `HEAD:${requestRecord}`]);
  if (committed.code === 0) {
    throw new Error(
      `${requestRecord} already exists in the exchange's last commit, though not on disk; nothing was written`,
    );
  }
  if (committed.code === REFUSED) {
    throw new Error(
      `Couldn't check whether ${requestRecord} is committed: git was refused (${
        oneLine((committed.stderr || committed.stdout).trim().slice(0, 300))
      }); nothing was written`,
    );
  }
  // commitRecords refuses a record on disk, before writing anything.
  const requestCommit = await commitRecords(
    settings.exchangeDir,
    deps,
    [{
      path: requestRecord,
      text: [
        `review-request: ${request}`,
        `round: ${args.round}`,
        `repo: ${repo}`,
        `commit: ${args.commit}`,
        `template: ${settings.agentTemplate}`,
        `requested: ${deps.now().toISOString()}`,
        "",
        "Prompt:",
        "",
        args.prompt.trimEnd(),
        "",
      ].join("\n"),
    }],
    `${sender}: request ${head} (${repo} ${args.commit.slice(0, 12)})`,
  );
  // The terminal hc gives the reviewer, else the name invokeAndParse gives it
  // first thing, so a reviewer that half-started is still looked for.
  let terminal = "";
  const watched: Deps = {
    ...deps,
    suffix: () => {
      const suffix = deps.suffix();
      terminal = `ax-${suffix}`;
      return suffix;
    },
    hc: async (hcArgs, timeoutMs) => {
      const out = await deps.hc(hcArgs, timeoutMs);
      if (hcArgs[0] === "run") {
        try {
          const address = JSON.parse(out.stdout).address;
          if (typeof address === "string" && address) terminal = address;
        } catch { /* the name stands */ }
      }
      return out;
    },
  };
  let failed: string | undefined;
  let verdict: ReviewRound["verdict"];
  let verdictFile: string | undefined;
  let verdictCommit: string | undefined;
  try {
    const response = await invokeAndParse(
      {
        prompt: `${args.prompt.trimEnd()}

---
This is ${head}. Review ${repo} at commit ${args.commit} and nothing else. The request record is ${requestRecord} in the agent exchange.`,
        tags: {
          "review-request": request,
          round: String(args.round),
          commit: args.commit,
          repo,
          "request-record": requestRecord,
        },
      },
      settings,
      watched,
    );
    if (response.verdictFile && response.commit) {
      verdictFile = response.verdictFile;
      verdictCommit = response.commit;
      // The mapping the committed file was written with, not a read-back.
      verdict = verdictOf(response.parsedResponse);
    } else {
      failed = `The reviewer answered, but its verdict was not committed: ${
        response.commitError ?? "no verdict file"
      }`;
    }
  } catch (e) {
    failed = e instanceof Error ? e.message : String(e);
  }
  // invokeAndParse has ended and removed the reviewer; make sure hc agrees.
  const look = await deps.hc(["get", terminal, "--json"], LOOK_MS);
  const reviewerGone = look.code === 3 || look.stderr.includes('"not_found"')
    ? true
    : look.code === 0
    ? false
    : null;
  const round: ReviewRound = {
    request,
    round: args.round,
    repo,
    commit: args.commit,
    requestRecord,
    requestCommit,
    terminal,
    ...(verdict ? { verdict, verdictFile, verdictCommit } : {}),
    ...(failed ? { failed } : {}),
    reviewerGone,
  };
  const lines = failed
    ? [
      `The ${head} failed: ${failed}`,
      `The request record ${requestRecord} stays (exchange commit ${requestCommit}). No verdict was committed.`,
    ]
    : [
      `The ${head}: verdict ${verdict}, in ${verdictFile} (exchange commit ${verdictCommit}). It names the request record ${requestRecord} (exchange commit ${requestCommit}), ${repo} and ${args.commit}.`,
    ];
  lines.push(
    reviewerGone === true
      ? `The reviewer ${terminal} was ended and removed.`
      : reviewerGone === false
      ? `The reviewer ${terminal} is still there: hc has it after kill and rm. End it with ${settings.hcBin} kill ${terminal} and ${settings.hcBin} rm ${terminal}.`
      : `Couldn't check whether the reviewer ${terminal} is gone: ${
        oneLine((look.stderr || look.stdout).trim().slice(0, 300)) ||
        `hc get exited ${look.code}`
      }.`,
  );
  return { items: [], text: lines.join("\n"), round };
}

// ---------------------------------------------------------------- startLead

const LEAD_EMPTY =
  "No claimed handoff to factory for that request. Hand it to factory and pick it up first.";
const NOTHING_STARTED = "Nothing was started.";
/** Capture's BUILT_FROM_AGREED: statuses whose latest agreed spec is built. */
const BUILT_FROM_AGREED = new Set(["agreed", "building", "released"]);
const SHELLS = new Set(["zsh", "bash", "sh", "fish"]);
const ADDRESS = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const RECORD_LINE = /^terminal: (\S+)\s*$/;
const RETRIES = 3;

/** A reason startLead starts nothing: its text is the answer. */
class Refused extends Error {
  /** The reason alone, without "Nothing was started." */
  constructor(readonly why: string) {
    super(`${why} ${NOTHING_STARTED}`);
  }
}
const refuse = (why: string): never => {
  throw new Refused(why);
};

/** The version Capture builds from now (its `latestAgreed`), or null. */
function latestAgreed(r: StoredRequest): number | null {
  return r.specifications.findLast((s) => s.status === "agreed")?.version ??
    null;
}

/** The highest version of request #number's handoffs from `sender`. */
async function newestRequestHandoff(
  dir: string,
  sender: string,
  number: number,
): Promise<{ name: string; version: number; path: string } | null> {
  const from = `${inbox(RECIPIENT)}/from-${sender}`;
  let best: { name: string; version: number; path: string } | null = null;
  try {
    for await (const entry of Deno.readDir(`${dir}/${from}`)) {
      const m = REQUEST_HANDOFF.exec(entry.name);
      if (!entry.isDirectory || !m || Number(m[1]) !== number) continue;
      const path = `${from}/${entry.name}`;
      if (!(await exists(`${dir}/${path}/syn.md`))) continue;
      const version = Number(m[2]);
      if (!best || version > best.version) {
        best = { name: entry.name, version, path };
      }
    }
  } catch (e) {
    if (!(e instanceof Deno.errors.NotFound)) throw e;
  }
  return best;
}

/** Whether a Herdr terminal holds a live agent, as `/lead` tests it. */
async function isLive(deps: Deps, address: string): Promise<boolean> {
  return (await liveAddress(deps, address)) !== null;
}

/**
 * The address hc gives a terminal named or addressed `address`, when it
 * holds a live agent as `/lead` tests it; null when it doesn't.
 */
async function liveAddress(
  deps: Deps,
  address: string,
): Promise<string | null> {
  const out = await deps.hc(["get", address, "--json"], LOOK_MS);
  if (out.code === 3 || out.stderr.includes('"not_found"')) return null;
  const why = (out.stderr || out.stdout).trim().slice(0, 300);
  if (out.code !== 0) {
    refuse(`Can't tell whether ${address} is live: hc get failed (${why}).`);
  }
  let t: {
    address?: unknown;
    state?: unknown;
    foreground?: { argv?: unknown } | null;
  };
  try {
    t = JSON.parse(out.stdout);
  } catch {
    return refuse(
      `Can't tell whether ${address} is live: hc get did not answer in JSON.`,
    );
  }
  if (t.state !== "live" || t.foreground == null) return null;
  const argv = t.foreground.argv;
  const first = Array.isArray(argv) && typeof argv[0] === "string"
    ? argv[0]
    : "";
  const program = (first.split("/").at(-1) ?? "").replace(/^-+/, "");
  if (SHELLS.has(program)) return null;
  return typeof t.address === "string" && ADDRESS.test(t.address)
    ? t.address
    : address;
}

/** Terminals hc lists with this handoff's label. */
async function labelled(
  deps: Deps,
  label: string,
): Promise<Array<{ address: string; name?: string }>> {
  const out = await deps.hc(["ls", "--json", "--label", label], LOOK_MS);
  if (out.code !== 0) throw failed("hc ls", out);
  try {
    const terminals = JSON.parse(out.stdout).terminals;
    if (!Array.isArray(terminals)) throw new Error("no terminals");
    return terminals.filter((t) =>
      typeof t?.address === "string" && ADDRESS.test(t.address)
    );
  } catch {
    throw new Error("hc ls did not answer in JSON");
  }
}

/** End and remove a terminal, by address or name; failures are ignored. */
async function endTerminal(deps: Deps, terminal: string): Promise<void> {
  await deps.hc(["kill", terminal, "--json"], LOOK_MS);
  await deps.hc(["rm", terminal, "--json"], LOOK_MS);
}

/**
 * Write over a committed file and commit exactly it; returns the commit. If
 * the commit fails, the file and the index are restored from HEAD, which may
 * hold the new lead's own record by then. Only when git can't restore it (a
 * stuck index.lock) is the file's old text written back.
 */
async function commitReplacing(
  dir: string,
  deps: Deps,
  path: string,
  text: string,
  message: string,
): Promise<string> {
  const old = await Deno.readTextFile(`${dir}/${path}`);
  try {
    await Deno.writeTextFile(`${dir}/${path}`, text);
    await git(deps, ["add", "--", path]);
    await git(deps, ["commit", "-q", "-m", message, "--", path]);
    return (await git(deps, ["rev-parse", "HEAD"])).trim();
  } catch (e) {
    await deps.git(["reset", "-q", "--", path]);
    const back = await deps.git(["checkout", "-q", "HEAD", "--", path]);
    if (back.code !== 0) await Deno.writeTextFile(`${dir}/${path}`, old);
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(
      `The exchange commit failed, so nothing was recorded: ${why}`,
    );
  }
}

/** The commit of a lead record already committed, clean, naming `address`. */
async function recordedBy(
  deps: Deps,
  path: string,
  address: string,
): Promise<string | null> {
  const status = await deps.git(["status", "--porcelain", "--", path]);
  if (status.code !== 0 || status.stdout.trim() !== "") return null;
  const shown = await deps.git(["show", `HEAD:${path}`]);
  if (shown.code !== 0) return null;
  const m = RECORD_LINE.exec(shown.stdout.split("\n")[0]);
  if (!m || m[1] !== address) return null;
  const log = await deps.git(["log", "-1", "--format=%H", "--", path]);
  return log.code === 0 && log.stdout.trim() ? log.stdout.trim() : null;
}

/** Whether an uncommitted lead record at `path` names terminal `address`. */
async function writtenBy(
  dir: string,
  path: string,
  address: string,
): Promise<boolean> {
  try {
    const first = (await Deno.readTextFile(`${dir}/${path}`)).split("\n")[0];
    return RECORD_LINE.exec(first)?.[1] === address;
  } catch {
    return false;
  }
}

/**
 * Commit the lead record. The new lead may be committing the same record at
 * the same moment: git's index.lock and a record written but not yet
 * committed are retried, and a record already committed naming this lead
 * counts as recorded. A record the lead wrote but still hasn't committed after
 * the retries is committed here; if that fails too, the record is removed, so
 * none is left naming a lead that is about to be ended. When git is refused
 * while checking whether the record is in HEAD, it may be committed, so it is
 * left in place (R3); it names an ended terminal, which nothing treats as live.
 */
async function commitLeadRecord(
  dir: string,
  deps: Deps,
  record: { path: string; text: string; replacing: boolean },
  address: string,
  message: string,
): Promise<string> {
  const sleep = deps.sleep ??
    ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0;; attempt++) {
    try {
      return record.replacing
        ? await commitReplacing(dir, deps, record.path, record.text, message)
        : await commitRecords(dir, deps, [record], message);
    } catch (e) {
      const mine = await recordedBy(deps, record.path, address);
      if (mine) return mine;
      const why = e instanceof Error ? e.message : String(e);
      const busy = why.includes("index.lock") ||
        why.includes("already exists in the exchange");
      if (busy && attempt < RETRIES) {
        await sleep(1000);
        continue;
      }
      if (!record.replacing && await writtenBy(dir, record.path, address)) {
        try {
          await git(deps, ["add", "--", record.path]);
          await git(deps, ["commit", "-q", "-m", message, "--", record.path]);
          return (await git(deps, ["rev-parse", "HEAD"])).trim();
        } catch {
          // The lead may have committed it meanwhile: then it is recorded.
          const now = await recordedBy(deps, record.path, address);
          if (now) return now;
          const inHead = await deps.git([
            "cat-file",
            "-e",
            `HEAD:${record.path}`,
          ]);
          if (inHead.code !== 0 && inHead.code !== REFUSED) {
            await deps.git([
              "rm",
              "--cached",
              "-q",
              "--ignore-unmatch",
              "--",
              record.path,
            ]);
            await Deno.remove(`${dir}/${record.path}`).catch(() => {});
          }
        }
      }
      throw e;
    }
  }
}

/** Where a lead's terminal is in the Herdr window, for the answer. */
interface Place {
  /** "<space> / <tab>" as the open window shows it, or null. */
  tab: string | null;
  /** Why there is no tab to name. */
  why?: string;
}

/**
 * The "<space> / <tab>" the open Herdr window shows terminal `address` in,
 * read with `herdr-app ls`, or null when no tab holds it. Throws when
 * herdr-app can't list the window (it isn't open, or herdr-app is missing).
 */
async function tabOf(
  deps: Deps,
  address: string,
  timeoutMs: number,
): Promise<string | null> {
  return (await windowTabs(deps, timeoutMs)).get(address) ?? null;
}

/**
 * Every terminal the open Herdr window shows, with the "<space> / <tab>"
 * that first holds it, from one `herdr-app ls`. Throws as tabOf does.
 */
async function windowTabs(
  deps: Deps,
  timeoutMs: number,
): Promise<Map<string, string>> {
  const out = await deps.herdrApp(["ls"], timeoutMs);
  if (out.code !== 0) throw failed("herdr-app ls", out);
  let spaces: unknown;
  try {
    spaces = JSON.parse(out.stdout).spaces;
  } catch {
    throw new Error("herdr-app ls did not answer in JSON");
  }
  if (!Array.isArray(spaces)) throw new Error("herdr-app ls listed no spaces");
  const shown = new Map<string, string>();
  for (const space of spaces) {
    for (const tab of Array.isArray(space?.tabs) ? space.tabs : []) {
      const terminals = Array.isArray(tab?.terminals) ? tab.terminals : [];
      for (const t of terminals) {
        const address = (t as { terminal?: unknown } | null)?.terminal;
        if (typeof address !== "string" || shown.has(address)) continue;
        shown.set(
          address,
          `${oneLine(String(space.name ?? ""))} / ${
            oneLine(String(tab.name ?? ""))
          }`,
        );
      }
    }
  }
  return shown;
}

/**
 * Give terminal `address` its own tab in the Herdr window with
 * `herdr-app do terminal.keep`, and read back where the window shows it.
 * With `look`, the window is read first and a terminal it already shows
 * gets no keep. Its calls share one 3 s deadline, with at most one more read
 * after 0.5 s if there is time left. It never throws: a lead runs whether or
 * not it has a tab.
 */
async function showInTab(
  deps: Deps,
  address: string,
  look: boolean,
): Promise<Place> {
  const sleep = deps.sleep ??
    ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const deadline = deps.now().getTime() + AFTER_START_MS;
  const left = () => {
    const ms = deadline - deps.now().getTime();
    if (ms <= 0) throw new Error("herdr-app ran out of its 3 s");
    return ms;
  };
  try {
    if (look) {
      const tab = await tabOf(deps, address, left());
      if (tab) return { tab };
    }
    const kept = await deps.herdrApp([
      "do",
      "terminal.keep",
      "--terminal",
      address,
      "--place",
      "tab",
    ], left());
    if (kept.code !== 0) throw failed("herdr-app terminal.keep", kept);
    let tab = await tabOf(deps, address, left());
    if (!tab && deadline - deps.now().getTime() > RELIST_MS) {
      await sleep(RELIST_MS);
      tab = await tabOf(deps, address, left());
    }
    return tab ? { tab } : {
      tab: null,
      why: "herdr-app gave it a tab, but the Herdr window doesn't list it yet",
    };
  } catch (e) {
    return { tab: null, why: e instanceof Error ? e.message : String(e) };
  }
}

/** The answer's words for where a terminal is: its tab, or how to attach. */
function placeLine(address: string, place: Place): string {
  if (place.tab) return `It's in the Herdr window, tab "${place.tab}".`;
  return `It isn't shown in a tab of the Herdr window (${
    oneLine(place.why ?? "")
  }). Attach to it: hc attach ${address}.`;
}

/** The lead template and folder, or a refusal naming each one missing. */
function leadSetup(settings: GlobalArgs): { template: string; cwd: string } {
  const missing = (["leadTemplate", "leadCwd"] as const).filter((k) =>
    !settings[k]
  );
  if (missing.length) {
    refuse(
      `Starting a lead needs the ${missing.join(" and ")} setting${
        missing.length > 1 ? "s" : ""
      } on this model: set ${
        missing.length > 1 ? "them" : "it"
      } with swamp behavior edit.`,
    );
  }
  return { template: settings.leadTemplate!, cwd: settings.leadCwd! };
}

/**
 * Start a factory lead on request #number's claimed handoff, in its own
 * Herdr terminal with no parent, give it a tab in the Herdr window and
 * commit its lead record. It returns once hc has started it: it never waits
 * for, ends or answers the lead.
 */
export async function startLead(
  args: z.infer<typeof StartLeadArgsSchema>,
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Answer> {
  try {
    return await leadOn(args.number, settings, deps);
  } catch (e) {
    if (e instanceof Refused) return { items: [], text: e.message };
    throw e;
  }
}

/**
 * The lead step that startLead and handAndStartLead share. `given` is
 * Capture's requests when the caller has read them already.
 */
async function leadOn(
  number: number,
  settings: GlobalArgs,
  deps: Deps,
  given?: StoredRequest[],
): Promise<Answer> {
  const { template, cwd } = leadSetup(settings);
  if (!Number.isInteger(number) || number < 1) {
    throw new Error("number must be a request number, such as 42");
  }
  const sender = checkName("sender", settings.sender);
  const dir = settings.exchangeDir;

  // The handoff: the highest version, whatever its state.
  const found = await newestRequestHandoff(dir, sender, number);
  if (!found) return { items: [], text: LEAD_EMPTY };
  const { name, version, path } = found;
  const syn = `${path}/syn.md`;
  const state = await stateOf(`${dir}/${path}`);
  if (state === "open") {
    refuse(`${name} is open, not yet claimed: pick it up first (${path}).`);
  }
  if (state === "closed") {
    refuse(`${name} is closed (ack.md): its build is recorded (${path}).`);
  }
  if (state === "cancelled") {
    refuse(`${name} is cancelled (cancel.md): its work stopped (${path}).`);
  }
  const facts = readFacts(await Deno.readTextFile(`${dir}/${syn}`));
  if (!facts || facts.number !== number || facts.version !== version) {
    refuse(
      `${syn} doesn't name request #${number} at v${version}, as its folder ${name} does.`,
    );
  }

  // Capture still builds from this version.
  const requests = given ?? await storedRequests(settings, deps);
  const request = requests.find((r) => r.id === facts!.request) ??
    requests.find((r) => r.number === number);
  if (!request) {
    refuse(`Capture has no request #${number} (${facts!.request}).`);
  }
  const title = oneLine(request!.title);
  if (!BUILT_FROM_AGREED.has(request!.status)) {
    refuse(
      `Capture's request #${number} is ${
        oneLine(request!.status)
      }, not agreed, building or released, so ${name} isn't built now.`,
    );
  }
  const agreed = latestAgreed(request!);
  if (agreed !== version) {
    refuse(
      `Capture's agreed version of #${number} is ${
        agreed === null ? "none" : `v${agreed}`
      }, but the handoff is ${name}: hand the agreed version to factory and pick it up first.`,
    );
  }

  // No lead live on it already: the record's terminal, then any labelled one.
  const out = outbox(RECIPIENT);
  const recordPath = `${out}/${name}-lead.md`;
  const status = await git(deps, ["status", "--porcelain", "--", recordPath]);
  if (status.trim()) {
    refuse(
      `${recordPath} has changes that aren't committed; commit or remove them first.`,
    );
  }
  const replacing = await exists(`${dir}/${recordPath}`);
  if (replacing) {
    const first = (await Deno.readTextFile(`${dir}/${recordPath}`))
      .split("\n")[0];
    const m = RECORD_LINE.exec(first);
    if (!m || !ADDRESS.test(m[1])) {
      refuse(
        `${recordPath} doesn't start with "terminal: <address>", so it isn't rewritten.`,
      );
    }
    const old = m![1];
    if (await isLive(deps, old)) {
      const place = await showInTab(deps, old, true);
      refuse(
        `A factory lead is already live on ${name}: terminal ${old}. ${
          placeLine(old, place)
        }`,
      );
    }
  }
  const label = `handoff=${name}`;
  for (const t of await labelled(deps, label)) {
    if (await isLive(deps, t.address)) {
      const place = await showInTab(deps, t.address, true);
      refuse(
        `A factory lead is already live on ${name}: terminal ${t.address}${
          t.name ? ` (${oneLine(t.name)})` : ""
        }, labelled ${label}. ${placeLine(t.address, place)}`,
      );
    }
  }

  // Start it: one hc run, bounded, never waited for.
  const startLimit = settings.startTimeoutMs ?? START_TIMEOUT_MS;
  const leadName = `factory-lead-${number}-${deps.suffix()}`;
  const task =
    `You are factory. The exchange is ${dir}. Your brief is ${syn}. Use factory as the project name under out/. ${
      goAhead(number)
    }${request!.status === "building" ? ` ${buildingOk(number)}` : ""}`;
  const ran = await deps.hc([
    "run",
    "--bg",
    "--json",
    "--no-parent",
    "--name",
    leadName,
    "--cwd",
    cwd,
    "--label",
    "role=lead",
    "--label",
    label,
    template,
    task,
  ], startLimit);
  let started: Record<string, unknown> | null = null;
  if (ran.code === 0) {
    try {
      const parsed = JSON.parse(ran.stdout);
      if (parsed && typeof parsed === "object") started = parsed;
    } catch { /* handled below */ }
  }
  if (!started) {
    await endTerminal(deps, leadName);
    try {
      for (const t of await labelled(deps, label)) {
        if (t.name === leadName) await endTerminal(deps, t.address);
      }
    } catch { /* the kill by name above is the main cleanup */ }
    const why = ran.code === 0
      ? "it did not answer in JSON"
      : (ran.stderr || ran.stdout).trim().slice(0, 300) ||
        `exit ${ran.code}`;
    // A start stopped at its bound that exits nonzero, which exec reports as
    // -1 (Y772 a), or hc not starting at all, names the limit; raising it
    // can't help a start hc refused at once. A stopped start that still exits
    // 0 keeps code 0, so it never names the limit: it starts from its JSON as
    // any start does, or is refused here as "it did not answer in JSON".
    const within = ran.code === -1
      ? ` within ${startLimit / 1000} s (startTimeoutMs)`
      : "";
    refuse(`hc couldn't start a lead on ${name}${within}: ${why}.`);
  }
  const address =
    typeof started!.address === "string" && ADDRESS.test(started!.address)
      ? started!.address
      : leadName;

  // Record it.
  const text =
    `terminal: ${address}\n${template} lead started by startLead, ${deps.now().toISOString()}, brief ${syn}\n`;
  let commit: string;
  try {
    commit = await commitLeadRecord(
      dir,
      deps,
      { path: recordPath, text, replacing },
      address,
      `${RECIPIENT}: ${name} lead record (terminal ${address})`,
    );
  } catch (e) {
    await endTerminal(deps, address);
    const why = e instanceof Error ? e.message : String(e);
    return refuse(
      `The lead record ${recordPath} couldn't be committed, so terminal ${address} was ended and removed: ${why}.`,
    );
  }

  // Show it: its own tab in the Herdr window, before any screen is read.
  const place = await showInTab(deps, address, false);
  const lines = [
    `Started a factory lead on #${number} ${title}: terminal ${address} (${leadName}). ${
      placeLine(address, place)
    }`,
    `Brief: ${syn}.`,
    `Lead record: ${recordPath} (exchange commit ${commit.slice(0, 7)}).`,
  ];
  const first = started!.first_message as
    | { sent?: boolean; reason?: string | null }
    | null
    | undefined;
  if (first && first.sent === false) {
    lines.push(
      `Its first message was not sent (${
        oneLine(first.reason ?? "no reason given")
      }). The lead is waiting at a dialog${
        place.tab ? " in that tab" : ""
      }: its owner must answer the dialog at ${address} (hc attach ${address}). Its screen ends:`,
      lastLines(await screen(deps, address, 40, AFTER_START_MS)),
    );
  }
  return {
    items: [{
      to: RECIPIENT,
      from: sender,
      name,
      path,
      state: "claimed",
      number,
      title,
      spec: `${dir}/${facts!.spec}`,
      commit,
      terminal: address,
      record: recordPath,
    }],
    text: lines.join("\n"),
  };
}

// --------------------------------------------------------- handAndStartLead

/** Capture statuses whose request one phrase hands (at its latest agreed version). */
const HANDED_FROM = new Set(["agreed", "building"]);
const AGAIN = "Saying the same phrase again finishes it.";

/** The whenEmpty line, with the number filled in. */
const notAgreed = (number: number) =>
  `Nothing was started: request #${number} isn't agreed, so it can't be handed to factory.`;

/**
 * One phrase: hand Capture request #number to factory (unless it is
 * handed), claim the handoff (unless it is claimed), and start a factory
 * lead on it with its own tab in the Herdr window, as startLead does. Each
 * step's records are committed as it goes; if a step fails, the steps done
 * stay done, nothing later runs, and the answer says which step failed and
 * what is left. It returns once hc has started the lead.
 */
export async function handAndStartLead(
  args: z.input<typeof HandAndStartLeadArgsSchema>,
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Answer> {
  try {
    return await handClaimAndLead(
      args.number,
      args.allowBuilding ?? false,
      settings,
      deps,
    );
  } catch (e) {
    if (e instanceof Refused) return { items: [], text: e.message };
    throw e;
  }
}

async function handClaimAndLead(
  number: number,
  allowBuilding: boolean,
  settings: GlobalArgs,
  deps: Deps,
): Promise<Answer> {
  leadSetup(settings);
  if (!Number.isInteger(number) || number < 1) {
    throw new Error("number must be a request number, such as 42");
  }
  const sender = checkName("sender", settings.sender);
  // Capture is read once: the lead step reuses these requests.
  const requests = await storedRequests(settings, deps);
  const request = requests.find((r) => r.number === number);
  const version = request && HANDED_FROM.has(request.status)
    ? latestAgreed(request)
    : null;
  if (!request || version === null) {
    return { items: [], text: notAgreed(number) };
  }
  const name = requestHandoff(request, version);
  const path = handoffDir(RECIPIENT, sender, name);
  const done: string[] = [];
  const stopped = (step: string, left: string, e: unknown): Answer => ({
    items: [],
    text: [
      ...done,
      `${step} failed: ${e instanceof Error ? e.message : String(e)}`,
      `Left: ${left}. ${AGAIN}`,
    ].join("\n"),
  });

  let state = await stateOf(`${settings.exchangeDir}/${path}`);
  // A building request this exchange hasn't claimed is another builder's:
  // every path here claims before it moves a request to building (Y468). A
  // closed or cancelled handoff gets leadOn's own refusal.
  if (
    (state === null || state === "open") && request.status === "building" &&
    !allowBuilding
  ) {
    return {
      items: [],
      text: `Nothing was started: request #${number} ${
        oneLine(request.title)
      } is already being built (Capture shows it as building) and this exchange hasn't claimed it, so it isn't handed, claimed or given a lead. To hand it over anyway, run handAndStartLead with allowBuilding: true.`,
    };
  }
  // A claimed handoff on a request someone else moved to building (Y556): the
  // claim is this exchange's, but the build isn't.
  if (
    state === "claimed" && request.status === "building" && !allowBuilding &&
    !builtByOwner(request, settings.captureAs)
  ) {
    return {
      items: [],
      text: `Nothing was started: request #${number} ${
        oneLine(request.title)
      } is building in Capture, but Capture's record isn't building it as you, so another builder has it. The claim on ${path} stays. Cancel it unless you mean to build #${number}: swamp behavior run agent-exchange-model cancel --input to=${RECIPIENT} --input handoff=${name} --input reason=<why>. To build it anyway, run handAndStartLead with allowBuilding: true.`,
    };
  }
  if (state === null) {
    try {
      const item = await hand(settings, deps, request, version);
      done.push(
        `Handed #${number} ${
          oneLine(request.title)
        } to ${RECIPIENT}: ${item.path}/syn.md (exchange commit ${
          item.commit!.slice(0, 7)
        }).`,
      );
    } catch (e) {
      return stopped(
        "Handing it to factory",
        "hand it to factory, claim it and start its lead",
        e,
      );
    }
    state = "open";
  }
  if (state === "open") {
    try {
      const commit = await claimAt(settings, deps, RECIPIENT, sender, name);
      done.push(`Claimed ${path} (exchange commit ${commit.slice(0, 7)}).`);
    } catch (e) {
      return stopped("Claiming it", "claim it and start its lead", e);
    }
  }
  // Claimed now or before: Capture shows it as building, and its lead is told
  // so. A cancelled or closed handoff's request is left as it is.
  const { building, taken, line } = state === "open" || state === "claimed"
    ? await markBuilding(settings, deps, request, name)
    : { building: false, taken: false, line: null };
  if (line) done.push(line);
  // Another builder moved it first: the claim stays and no lead starts.
  if (taken) return { items: [], text: done.join("\n") };
  const ledFrom = building
    ? requests.map((r) => r === request ? { ...r, status: "building" } : r)
    : requests;
  try {
    const led = await leadOn(number, settings, deps, ledFrom);
    return { items: led.items, text: [...done, led.text].join("\n") };
  } catch (e) {
    if (!done.length) throw e;
    if (e instanceof Refused) {
      return {
        items: [],
        text: [...done, e.message, `Left: start its lead. ${AGAIN}`].join(
          "\n",
        ),
      };
    }
    return stopped("Starting its lead", "start its lead", e);
  }
}

// ------------------------------------------------ terminals and their tabs

const NO_TERMINALS = "No lead or helper terminals.";
/** The roles terminals reports, in its order; reviewers and workers are not. */
const ROLES = ["lead", "helper"] as const;
const LEAD_RECORD = /^(request-[1-9][0-9]*-v[1-9][0-9]*)-lead\.md$/;

/** Each terminal the exchange's lead records name, with those records. */
async function leadRecords(dir: string): Promise<Map<string, string[]>> {
  const folder = outbox(RECIPIENT);
  const names: string[] = [];
  try {
    for await (const entry of Deno.readDir(`${dir}/${folder}`)) {
      if (entry.isFile && entry.name.endsWith("-lead.md")) {
        names.push(entry.name);
      }
    }
  } catch (e) {
    if (!(e instanceof Deno.errors.NotFound)) throw e;
  }
  const named = new Map<string, string[]>();
  for (const name of names.sort()) {
    const path = `${folder}/${name}`;
    const first = (await Deno.readTextFile(`${dir}/${path}`)).split("\n")[0];
    const m = RECORD_LINE.exec(first);
    if (!m || !ADDRESS.test(m[1])) continue;
    named.set(m[1], [...(named.get(m[1]) ?? []), path]);
  }
  return named;
}

/** The request number a lead record's file name carries, if any. */
function requestOf(path: string): number | null {
  const handoff = LEAD_RECORD.exec(path.split("/").at(-1) ?? "")?.[1];
  const m = handoff ? REQUEST_HANDOFF.exec(handoff) : null;
  return m ? Number(m[1]) : null;
}

/** A terminals answer's line for one terminal. */
function terminalLine(t: Terminal): string {
  const records = t.records.map((path) => {
    const n = requestOf(path);
    return `${n === null ? "" : `request #${n}, `}record ${path}`;
  });
  return `${t.address} (${t.role}): ${t.live ? "live" : "not live"}, ${
    records.length ? records.join(", ") : "no record"
  }, ${t.tab ? `tab "${t.tab}"` : `no tab (${t.why})`}.`;
}

/**
 * Report each hc terminal labelled role=lead or role=helper, and each
 * terminal a lead record names: live or not by /lead's rule, its lead
 * records and their requests, and the tab the Herdr window shows it in, or
 * why there is none. It only reads: two `hc ls` and the window at 3 s each,
 * and each terminal's `hc get` at 3 s, run together.
 */
export async function terminals(
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Answer> {
  try {
    const records = await leadRecords(settings.exchangeDir);
    const roles = new Map<string, Terminal["role"]>();
    for (const role of ROLES) {
      for (const t of await labelled(deps, `role=${role}`)) {
        if (!roles.has(t.address)) roles.set(t.address, role);
      }
    }
    for (const address of records.keys()) {
      if (!roles.has(address)) roles.set(address, "lead");
    }
    if (roles.size === 0) {
      return { items: [], text: NO_TERMINALS, terminals: [] };
    }
    let shown: Map<string, string> | null = null;
    let closed = "";
    try {
      shown = await windowTabs(deps, AFTER_START_MS);
    } catch (e) {
      closed = `the Herdr window couldn't be read: ${
        oneLine(e instanceof Error ? e.message : String(e))
      }`;
    }
    const order = [...roles].sort(([a, ra], [b, rb]) =>
      ROLES.indexOf(ra) - ROLES.indexOf(rb) || (a < b ? -1 : a > b ? 1 : 0)
    );
    const rows = await Promise.all(
      order.map(async ([address, role]): Promise<Terminal> => {
        const paths = records.get(address) ?? [];
        const tab = shown?.get(address) ?? null;
        return {
          address,
          role,
          live: await isLive(deps, address),
          records: paths,
          requests: paths.map(requestOf).filter((n) => n !== null),
          tab,
          ...(tab ? {} : {
            why: shown ? "the Herdr window shows it in no tab" : closed,
          }),
        };
      }),
    );
    return {
      items: [],
      text: rows.map(terminalLine).join("\n"),
      terminals: rows,
    };
  } catch (e) {
    return {
      items: [],
      text: `Couldn't report the lead and helper terminals: ${
        oneLine(
          e instanceof Refused
            ? e.why
            : e instanceof Error
            ? e.message
            : String(e),
        )
      }`,
      terminals: [],
    };
  }
}

export const GiveTabArgsSchema = z.object({
  terminal: z.string().regex(ADDRESS).describe(
    "The hc terminal address to give its own tab, such as t9.",
  ),
});

/**
 * Give one live terminal that no tab of the Herdr window shows its own tab
 * (`herdr-app do terminal.keep`), and read the window back to name it. A
 * terminal that isn't live, or that a tab already shows, is left as it is.
 * It changes nothing else.
 */
export async function giveTab(
  args: z.infer<typeof GiveTabArgsSchema>,
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Answer> {
  const asked = GiveTabArgsSchema.parse(args).terminal;
  const say = (text: string): Answer => ({ items: [], text });
  const unchanged = "Nothing changed.";
  // hc takes a name too; the window and the keep know only the address.
  let live: string | null;
  try {
    live = await liveAddress(deps, asked);
  } catch (e) {
    if (e instanceof Refused) return say(`${oneLine(e.why)} ${unchanged}`);
    throw e;
  }
  if (live === null) {
    return say(`${asked} is not live, so it gets no tab. ${unchanged}`);
  }
  const address: string = live;
  const shown = address === asked ? asked : `${asked} (${address})`;
  let tab: string | undefined;
  try {
    tab = (await windowTabs(deps, AFTER_START_MS)).get(address);
  } catch (e) {
    return say(
      `The Herdr window couldn't be read (${
        oneLine(e instanceof Error ? e.message : String(e))
      }), so ${shown} gets no tab. ${unchanged}`,
    );
  }
  if (tab) {
    return say(
      `${shown} is already in the Herdr window, tab "${tab}". ${unchanged}`,
    );
  }
  const place = await showInTab(deps, address, false);
  return say(
    place.tab
      ? `${shown} now has its own tab in the Herdr window: "${place.tab}", as the window reads back.`
      : `${shown} has no tab: ${
        oneLine(place.why ?? "")
      }. Attach to it: hc attach ${address}.`,
  );
}

// ------------------------------------------------------------ one handoff's status

const STATUS_EMPTY =
  "No handoff by that name or request number in the exchange.";
/** The stage records, in the order the records line shows them. */
const STAGE_FILES = ["syn.md", "syn-ack.md", "ack.md", "cancel.md"] as const;
const NOTE_FILE = /^(question|decision|receipt)-([1-9][0-9]*)\.md$/;
const VERDICT_LINE = /^verdict: (PASS|FAIL)\s*$/;
/** A verdict file's name after `<handoff>-`: `[<kind>-]r<N>-verdict…`. */
const ROUND_VERDICT = /^(?:(.+)-)?r([1-9][0-9]*)-verdict/;
/** …or `[<kind>-]verdict…` with no round. */
const KIND_VERDICT = /^(?:(.+?)-)?verdict/;

/** A verdict file's kind and round. */
type Parsed = { kind: string; round: number | null };

/**
 * The kind and round of a verdict file from its name after `<handoff>-`, or
 * null when the name doesn't say verdict. No kind is "review"; no rN is a
 * round of null, such as after-publish-verdict.md.
 */
function verdictName(rest: string): Parsed | null {
  if (!rest.includes("verdict")) return null;
  const withRound = ROUND_VERDICT.exec(rest);
  if (withRound) {
    return { kind: withRound[1] ?? "review", round: Number(withRound[2]) };
  }
  return { kind: KIND_VERDICT.exec(rest)?.[1] ?? "review", round: null };
}

/**
 * A reason as the answer gives it: the exchange's path written as "the
 * exchange" and the home folder as ~, so no answer holds a home path (P5).
 */
function tidy(text: string, settings: GlobalArgs): string {
  let out = text;
  const dir = settings.exchangeDir.replace(/\/+$/, "");
  if (dir) out = out.replaceAll(dir, "the exchange");
  const home = (Deno.env.get("HOME") ?? "").replace(/\/+$/, "");
  if (home) out = out.replaceAll(home, "~");
  return out;
}

/** When the commit that last added each path was made. */
interface Added {
  commit: string;
  date: string;
  /** Seconds since 1970, for ordering. */
  at: number;
}

/**
 * The commit that added each path under `pathspecs` (the newest add, if a
 * path was added more than once). Renames count as adds.
 */
async function addedBy(
  deps: Deps,
  pathspecs: string[],
): Promise<Map<string, Added>> {
  const out = await deps.git([
    "log",
    "--no-renames",
    "--diff-filter=A",
    "--name-only",
    "--format=%x01%h%x02%ad%x02%at",
    "--date=format:%Y-%m-%d %H:%M",
    "--",
    ...pathspecs,
  ]);
  const added = new Map<string, Added>();
  if (out.code !== 0) {
    if (/does not have any commits|bad default revision/i.test(out.stderr)) {
      return added;
    }
    throw new Error(
      `git log failed in the exchange: ${
        (out.stderr || out.stdout).trim().slice(0, 400)
      }`,
    );
  }
  for (const chunk of out.stdout.split("\x01").slice(1)) {
    const [header, ...names] = chunk.split("\n");
    const [commit, date, at] = header.split("\x02");
    for (const name of names) {
      if (name && !added.has(name)) {
        added.set(name, { commit, date, at: Number(at) });
      }
    }
  }
  return added;
}

/** The working tree's changed and untracked paths (`git status`). */
interface Tree {
  /** One entry per changed path; a rename's new path. */
  paths: string[];
  untracked: Set<string>;
}

/**
 * `git status` without optional locks, so it never writes the index, even to
 * refresh it (P2). With -z, a rename or copy carries its old path as one more
 * field, which is not another changed path (P7a).
 */
async function workingTree(deps: Deps): Promise<Tree> {
  const out = await git(deps, [
    "--no-optional-locks",
    "status",
    "--porcelain=v1",
    "-z",
    "--untracked-files=all",
  ]);
  const fields = out.split("\0");
  const tree: Tree = { paths: [], untracked: new Set() };
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    if (field.length < 4) continue;
    const xy = field.slice(0, 2);
    const path = field.slice(3);
    tree.paths.push(path);
    if (xy === "??") tree.untracked.add(path);
    if (xy[0] === "R" || xy[0] === "C") i++;
  }
  return tree;
}

/** A file's first line, reading at most 512 bytes of it. */
async function firstLine(path: string): Promise<string> {
  const file = await Deno.open(path, { read: true });
  try {
    const buffer = new Uint8Array(512);
    const n = await file.read(buffer) ?? 0;
    return new TextDecoder().decode(buffer.subarray(0, n)).split("\n")[0]
      .replace(/\r$/, "");
  } finally {
    file.close();
  }
}

/** The file names in a folder of the working tree; none if it is missing. */
async function filesIn(abs: string): Promise<string[]> {
  const names: string[] = [];
  try {
    for await (const entry of Deno.readDir(abs)) {
      if (entry.isFile) names.push(entry.name);
    }
  } catch (e) {
    if (!(e instanceof Deno.errors.NotFound)) throw e;
  }
  return names.sort();
}

/**
 * The handoffs to `recipient` the argument names: every sender's folder of
 * that name, or for a request number, every sender's `request-<n>-v<m>`
 * with the highest m. Each has a syn.md in the working tree.
 */
async function statusHandoffs(
  dir: string,
  recipient: string,
  handoff: string,
): Promise<Array<{ from: string; name: string; path: string }>> {
  const bySender = (a: { from: string }, b: { from: string }) =>
    a.from < b.from ? -1 : a.from > b.from ? 1 : 0;
  if (!/^[0-9]+$/.test(handoff)) {
    const name = checkName("handoff", handoff);
    return (await findHandoff(dir, recipient, name)).map((h) => ({
      ...h,
      name,
    })).sort(bySender);
  }
  const number = Number(handoff);
  const found: Array<
    { from: string; name: string; path: string; version: number }
  > = [];
  try {
    for await (const sender of Deno.readDir(`${dir}/${inbox(recipient)}`)) {
      if (!sender.isDirectory || !sender.name.startsWith("from-")) continue;
      const from = sender.name.slice("from-".length);
      for (
        const name of await foldersIn(
          `${dir}/${inbox(recipient)}/${sender.name}`,
        )
      ) {
        const m = REQUEST_HANDOFF.exec(name);
        if (!m || Number(m[1]) !== number) continue;
        const path = handoffDir(recipient, from, name);
        if (!(await exists(`${dir}/${path}/syn.md`))) continue;
        found.push({ from, name, path, version: Number(m[2]) });
      }
    }
  } catch (e) {
    if (!(e instanceof Deno.errors.NotFound)) throw e;
  }
  const top = Math.max(...found.map((h) => h.version));
  return found.filter((h) => h.version === top).sort(bySender)
    .map(({ version: _version, ...h }) => h);
}

/** The folder names in a folder of the working tree. */
async function foldersIn(abs: string): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(abs)) {
    if (entry.isDirectory) names.push(entry.name);
  }
  return names;
}

/**
 * One lead terminal as `hc get` shows it, by the rule terminals uses for
 * live; a separate, read-only lookup, so liveAddress and what startLead and
 * terminals answer stay as they are (P4).
 */
async function leadLook(
  settings: GlobalArgs,
  deps: Deps,
  terminal: string,
): Promise<LeadStatus> {
  const out = await deps.hc(["get", terminal, "--json"], LOOK_MS);
  if (out.code === 3 || out.stderr.includes('"not_found"')) {
    return { terminal, status: "not found" };
  }
  const unknown = (reason: string): LeadStatus => ({
    terminal,
    status: "unknown",
    reason: tidy(oneLine(reason), settings).slice(0, 300),
  });
  if (out.code !== 0) {
    return unknown(
      `hc get failed: ${
        (out.stderr || out.stdout).trim() || `exit ${out.code}`
      }`,
    );
  }
  let t: {
    state?: unknown;
    status?: { state?: unknown } | null;
    title?: unknown;
    foreground?: { argv?: unknown } | null;
  };
  try {
    t = JSON.parse(out.stdout);
    if (typeof t !== "object" || t === null) throw new Error("not an object");
  } catch {
    return unknown("hc get did not answer in JSON");
  }
  const state = typeof t.status?.state === "string"
    ? t.status.state
    : undefined;
  // A title is whatever the program set: keep paths out of it (C2).
  const title = typeof t.title === "string"
    ? tidy(oneLine(t.title), settings)
    : undefined;
  const argv = t.foreground?.argv;
  const first = Array.isArray(argv) && typeof argv[0] === "string"
    ? argv[0]
    : "";
  const program = (first.split("/").at(-1) ?? "").replace(/^-+/, "");
  const live = t.state === "live" && t.foreground != null &&
    !SHELLS.has(program);
  return {
    terminal,
    status: live ? "live" : "not live",
    ...(state === undefined ? {} : { state }),
    ...(title === undefined ? {} : { title }),
  };
}

/** A dated record of the working tree. */
function dated(
  path: string,
  added: Map<string, Added>,
  tree: Tree,
): DatedRecord & { at: number } {
  const by = tree.untracked.has(path) ? undefined : added.get(path);
  return {
    name: path.split("/").at(-1) ?? path,
    path,
    commit: by?.commit ?? null,
    date: by?.date ?? null,
    uncommitted: by === undefined,
    at: by?.at ?? Number.POSITIVE_INFINITY,
  };
}

const recordWord = (r: DatedRecord) =>
  r.uncommitted ? `${r.name} uncommitted` : `${r.name} ${r.date} (${r.commit})`;

/** A lead's line after "lead <terminal>: ". */
function leadState(l: LeadStatus): string {
  if (l.status === "live") {
    return [
      "live",
      ...(l.state ? [l.state] : []),
      ...(l.title ? [JSON.stringify(l.title)] : []),
    ].join(", ");
  }
  if (l.status === "unknown") return `unknown (${l.reason})`;
  return l.status;
}

/** The lead in example 3's words: "lead t1 is live (working, "x")". */
function leadSentence(l: LeadStatus): string {
  if (l.status === "live") {
    const more = [
      ...(l.state ? [l.state] : []),
      ...(l.title ? [JSON.stringify(l.title)] : []),
    ];
    return `lead ${l.terminal} is live${
      more.length ? ` (${more.join(", ")})` : ""
    }`;
  }
  if (l.status === "unknown") {
    return `lead ${l.terminal} is unknown (${l.reason})`;
  }
  return `lead ${l.terminal} is ${l.status}`;
}

/** One handoff's status block. */
async function handoffStatus(
  settings: GlobalArgs,
  deps: Deps,
  recipient: string,
  h: { from: string; name: string; path: string },
  tree: Tree,
  heading: string,
): Promise<HandoffStatus> {
  const dir = settings.exchangeDir;
  const box = outbox(recipient);
  const prefix = `${h.name}-`;
  const added = await addedBy(deps, [
    `${h.path}/`,
    `:(glob)${box}/${prefix}*`,
  ]);
  const stage = (await stateOf(`${dir}/${h.path}`)) ?? "open";
  const inFolder = await filesIn(`${dir}/${h.path}`);
  const present = new Set(inFolder);
  const records = STAGE_FILES.filter((f) => present.has(f)).map((f) => {
    const { at: _at, ...r } = dated(`${h.path}/${f}`, added, tree);
    return r;
  });

  // Questions, decisions and receipts, as the working tree has them (P7d).
  const counts = { question: 0, decision: 0, receipt: 0 };
  const asked: number[] = [];
  const decided = new Set<number>();
  const uncommittedNotes: string[] = [];
  for (const name of inFolder) {
    const m = NOTE_FILE.exec(name);
    if (!m) continue;
    const kind = m[1] as keyof typeof counts;
    counts[kind]++;
    if (dated(`${h.path}/${name}`, added, tree).uncommitted) {
      uncommittedNotes.push(name);
    }
    if (kind === "question") asked.push(Number(m[2]));
    if (kind === "decision") {
      const text = await Deno.readTextFile(`${dir}/${h.path}/${name}`);
      const a = ANSWERS.exec(text.split(/\r?\n/)[1] ?? "");
      if (a) decided.add(Number(a[1]));
    }
  }
  const unanswered = asked.sort((a, b) => a - b).filter((n) => !decided.has(n));

  // The lead record and each terminal it names, looked up together.
  const recordPath = `${box}/${h.name}-lead.md`;
  let leadRecord: string | null = null;
  let terminals: string[] = [];
  if (await exists(`${dir}/${recordPath}`)) {
    leadRecord = recordPath;
    const lines = (await Deno.readTextFile(`${dir}/${recordPath}`)).split(
      /\r?\n/,
    );
    terminals = [
      ...new Set(
        lines.map((l) => RECORD_LINE.exec(l)?.[1]).filter((t) =>
          t !== undefined && ADDRESS.test(t)
        ) as string[],
      ),
    ];
  }
  const leads = await Promise.all(
    terminals.map((t) => leadLook(settings, deps, t)),
  );

  // out/ records and their verdicts.
  const outs = (await filesIn(`${dir}/${box}`))
    .filter((n) => n.startsWith(prefix))
    .map((n) => dated(`${box}/${n}`, added, tree));
  // The latest file per kind and round, by the date of the commit that
  // added it (uncommitted counts as newest), then by name; and each kind's
  // first verdict, which orders the kinds.
  const latest = new Map<
    string,
    Parsed & { file: string; at: number; name: string }
  >();
  const firstAt = new Map<string, number>();
  for (const r of outs) {
    const v = verdictName(r.name.slice(prefix.length));
    if (!v) continue;
    firstAt.set(v.kind, Math.min(firstAt.get(v.kind) ?? Infinity, r.at));
    const key = `${v.kind}\0${v.round}`;
    const was = latest.get(key);
    if (!was || r.at > was.at || (r.at === was.at && r.name > was.name)) {
      latest.set(key, { ...v, file: r.path, at: r.at, name: r.name });
    }
  }
  const chosen = [...latest.values()].sort((a, b) =>
    (firstAt.get(a.kind) ?? 0) - (firstAt.get(b.kind) ?? 0) ||
    (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) ||
    (a.round ?? 0) - (b.round ?? 0)
  );
  const verdicts: VerdictStatus[] = [];
  for (const v of chosen) {
    const m = VERDICT_LINE.exec(await firstLine(`${dir}/${v.file}`));
    verdicts.push({
      kind: v.kind,
      round: v.round,
      verdict: m ? (m[1] as "PASS" | "FAIL") : "unreadable",
      file: v.file,
    });
  }
  const shown = new Map<string, VerdictStatus>();
  for (const v of verdicts) {
    const was = shown.get(v.kind);
    if (!was || (v.round ?? 0) >= (was.round ?? 0)) shown.set(v.kind, v);
  }
  const verdictWords = [...shown.values()].map((v) =>
    `${v.kind}${v.round === null ? "" : ` r${v.round}`} ${v.verdict}`
  );

  // The exchange's working tree.
  const under = tree.paths.filter((p) =>
    p.startsWith(`${h.path}/`) || p.startsWith(`${box}/${prefix}`)
  ).sort();
  const exchange = {
    clean: tree.paths.length === 0,
    changed: tree.paths.length,
    underHandoff: under,
  };

  const lines = {
    stage: `${heading}: ${stage}`,
    records: `- ${records.map(recordWord).join(", ")}`,
    notes: `- questions ${counts.question}, decisions ${counts.decision}${
      counts.receipt ? `, receipts ${counts.receipt}` : ""
    }, unanswered ${unanswered.length ? unanswered.join(", ") : "none"}${
      uncommittedNotes.length
        ? `; uncommitted: ${uncommittedNotes.join(", ")}`
        : ""
    }`,
    lead: leadRecord === null
      ? ["- lead: no lead record"]
      : leads.length === 0
      ? [`- lead: ${leadRecord} names no terminal`]
      : leads.map((l) => `- lead ${l.terminal}: ${leadState(l)}`),
    out: `- out/ records ${outs.length}${
      verdictWords.length ? `; latest verdicts: ${verdictWords.join(", ")}` : ""
    }`,
    exchange: `- exchange: ${
      exchange.clean
        ? "clean"
        : `${exchange.changed} changed path${
          exchange.changed === 1 ? "" : "s"
        }, ${
          under.length
            ? `under this handoff: ${under.join(", ")}`
            : "none under this handoff"
        }`
    }`,
  };
  const leadText = `${heading}: ${
    leadRecord === null
      ? "no lead record"
      : leads.length === 0
      ? `${leadRecord} names no terminal`
      : leads.map(leadSentence).join("; ")
  }.`;
  return {
    to: recipient,
    from: h.from,
    name: h.name,
    path: h.path,
    stage,
    records,
    notes: {
      questions: counts.question,
      decisions: counts.decision,
      receipts: counts.receipt,
      unanswered,
      uncommitted: uncommittedNotes,
    },
    leadRecord,
    leads,
    outRecords: outs.map(({ at: _at, ...r }) => r),
    verdicts,
    exchange,
    text: [
      lines.stage,
      lines.records,
      lines.notes,
      ...lines.lead,
      lines.out,
      lines.exchange,
    ].join("\n"),
    shortText: [lines.stage, ...lines.lead, lines.out, lines.exchange].join(
      "\n",
    ),
    leadText,
  };
}

/**
 * One handoff's whole picture (request 2773c288 v1, ADR-0017): its stage
 * and records with the commits that added them, its notes, each terminal
 * its lead record names as `hc get` shows it, its out/ records with the
 * latest verdict per kind and round, and the exchange's working tree. It
 * runs only git read commands (log and status without optional locks) and
 * `hc get`; it writes nothing. Nothing found gives the whenEmpty line.
 */
export async function status(
  args: z.input<typeof StatusArgsSchema>,
  settings: GlobalArgs,
  deps: Deps = behaviour.deps(settings),
): Promise<Answer> {
  const parsed = StatusArgsSchema.parse(args);
  const recipient = checkName("to", parsed.to);
  const asked = String(parsed.handoff).trim().toLowerCase();
  try {
    const found = await statusHandoffs(settings.exchangeDir, recipient, asked);
    if (found.length === 0) return { items: [], text: STATUS_EMPTY };
    const tree = await workingTree(deps);
    const blocks: HandoffStatus[] = [];
    for (const h of found) {
      const heading = `${recipient}/${h.name}${
        found.length > 1 ? ` (from ${h.from})` : ""
      }`;
      blocks.push(
        await handoffStatus(settings, deps, recipient, h, tree, heading),
      );
    }
    return {
      items: blocks.map((b) => ({
        to: b.to,
        from: b.from,
        name: b.name,
        path: b.path,
        state: b.stage,
      })),
      text: blocks.map((b) => b.text).join("\n"),
      status: blocks,
    };
  } catch (e) {
    throw new Error(
      tidy(e instanceof Error ? e.message : String(e), settings),
    );
  }
}

// ------------------------------------------------------------------ model

/** What the methods call. Tests swap these to check the wiring. */
export const behaviour = {
  run,
  open,
  claim,
  close,
  cancel,
  list,
  question,
  decision,
  receipt,
  invokeAndParse,
  reviewRound,
  startLead,
  handAndStartLead,
  terminals,
  giveTab,
  status,
  deps: realDeps,
  suffix,
};

interface MethodContext {
  globalArgs: GlobalArgs;
  writeResource: (
    specName: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<{ name: string }>;
}

/** Write one `result` resource with the method's own arguments. */
async function writeResult(
  context: MethodContext,
  args: Record<string, unknown>,
  answer: Promise<Answer>,
) {
  const { items, text, terminals, round, status } = await answer;
  const result: Result = {
    args,
    items,
    text,
    ...(terminals ? { terminals } : {}),
    ...(round ? { round } : {}),
    ...(status ? { status } : {}),
    ranAt: new Date().toISOString(),
  };
  const handle = await context.writeResource("result", "result", result);
  return { dataHandles: [handle] };
}

/** The `@puddleworks/agent-exchange` model. */
export const model = {
  type: "@puddleworks/agent-exchange",
  version: "2026.12.30.1",
  globalArguments: GlobalArgsSchema,
  upgrades: [
    {
      toVersion: "2026.12.05.1",
      description:
        "Add the optional settings leadTemplate and leadCwd for startLead. Existing settings are unchanged, and the two stay unset until the builder sets them.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.07.1",
      description:
        "Add handAndStartLead: one phrase hands a request to factory, claims it and starts a factory lead with its own tab in the Herdr window. No setting changes.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.09.1",
      description:
        "invokeAndParse takes an optional wallTimeoutMs and ends the agent when it runs out. No setting changes.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.18.1",
      description:
        "Report agent errors and timeouts without treating terminal prompt text as a reply. Existing settings are unchanged.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.18.2",
      description:
        "Bring back handAndStartLead, which 2026.12.09.1 and 2026.12.18.1 were released without. No setting changes.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.23.1",
      description:
        "The package adds a separate work queue type for a swamp serve hub. This behavior and its settings are unchanged.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.1",
      description:
        "startLead bounds its hc ls and hc get at 3 s, shares one 3 s deadline across the tab step, and never leaves a lead record naming a lead it ended. No setting changes.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.2",
      description:
        "handAndStartLead refuses a request another builder is building unless allowBuilding is passed, and invokeAndParse fails a reply first seen after its deadline. No setting changes.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.3",
      description:
        "Exchange git runs without global or system config and refuses the exchange's own hooks, and cancel stops a withdrawn handoff. No setting changes.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.26.1",
      description:
        "Pick-up and handAndStartLead move a just-claimed, agreed request to building with Capture's start_building, and the go-ahead accepts a building request. No setting changes.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.27.1",
      description:
        "Add terminals, which reports each lead and helper terminal as live or not with its lead record and tab, and giveTab, which gives one live terminal its own tab when asked. No setting changes.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.27.2",
      description:
        "Add question, decision and receipt, which commit numbered records beside a handoff's syn.md, and list shows an open handoff's unanswered questions. No setting changes.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.27.3",
      description:
        "Add the optional setting startTimeoutMs: how long a lead's start may take, 60 s when unset (it was a fixed 10 s). Existing settings are unchanged.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.27.4",
      description:
        "Add reviewRound: one review round of one exact commit, with a review request record committed before the reviewer starts and a verdict that names it. No setting changes.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.27.5",
      description:
        "invokeAndParse's hc wait checks in every 30 s (it was 60 s), so a blocked agent is reported within 44 s at worst. No setting changes.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.27.6",
      description:
        "A run stopped at its time limit (exit 143) is reported as out of time, so a lead start that runs out names startTimeoutMs. No setting changes.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.28.1",
      description:
        "Tests and docs for version 3 of request 44e19b0f; the Git exchange and the queue behave as in 2026.12.27.6. No setting changes.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.30.1",
      description:
        "Add status, which reports one handoff's stage, notes, lead liveness, out/ records with their latest verdicts and the exchange's working tree, read only, with three recipes. No setting changes.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
  ],
  resources: {
    result: {
      description: RESULT_DESCRIPTION,
      schema: ResultSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    response: {
      description:
        "An agent's reply from invokeAndParse: parsedResponse (what Capture's review and stand-in workflows read), the raw reply, the hc terminal, the tags and, for a reviewer, the verdict file committed to the exchange.",
      schema: ResponseSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
  },
  methods: {
    run: {
      description:
        "Hand Capture request #number to factory (export its agreed outcome spec and open a handoff with its path), or with 0 pick up the last thing: claim the newest open Capture handoff to factory, or else hand and claim the most recently agreed request you are on. Once claimed, an agreed request is moved to building with Capture's start_building; a refusal is reported and the claim stays.",
      arguments: RunArgsSchema,
      execute: (args: RunArgs, context: MethodContext) =>
        writeResult(context, args, behaviour.run(args, context.globalArgs)),
    },
    open: {
      description:
        "Open a handoff: write workspaces/<to>/in/from-<sender>/<handoff>/syn.md with the body and commit it.",
      arguments: OpenArgsSchema,
      execute: (args: z.infer<typeof OpenArgsSchema>, context: MethodContext) =>
        writeResult(context, args, behaviour.open(args, context.globalArgs)),
    },
    claim: {
      description:
        "Claim an open handoff addressed to <to>: write its syn-ack.md and commit it.",
      arguments: ClaimArgsSchema,
      execute: (
        args: z.infer<typeof ClaimArgsSchema>,
        context: MethodContext,
      ) =>
        writeResult(context, args, behaviour.claim(args, context.globalArgs)),
    },
    close: {
      description:
        "Close a claimed handoff addressed to <to>: write its ack.md holding the build result's path and commit it. The builder runs it once record_build_result is accepted.",
      arguments: CloseArgsSchema,
      execute: (
        args: z.infer<typeof CloseArgsSchema>,
        context: MethodContext,
      ) =>
        writeResult(context, args, behaviour.close(args, context.globalArgs)),
    },
    cancel: {
      description:
        "Cancel an open or claimed handoff addressed to <to> whose work stops without a build: commit its cancel.md with the reason. A live factory lead on it stops the cancel unless stopLead is true, which ends the lead first.",
      arguments: CancelArgsSchema,
      execute: (
        args: z.infer<typeof CancelArgsSchema>,
        context: MethodContext,
      ) =>
        writeResult(context, args, behaviour.cancel(args, context.globalArgs)),
    },
    list: {
      description:
        "List the open handoffs addressed to <to> (a syn.md and no syn-ack.md), newest first, each with its committed questions that no committed decision answers.",
      arguments: ListArgsSchema,
      execute: (args: z.infer<typeof ListArgsSchema>, context: MethodContext) =>
        writeResult(context, args, behaviour.list(args, context.globalArgs)),
    },
    question: {
      description:
        "Ask a question on an open or claimed handoff addressed to <to>: write the next question-<n>.md in its folder, beside syn.md, and commit that file by itself. Refused if the handoff has no syn.md or is closed or cancelled.",
      arguments: NoteArgsSchema,
      execute: (args: z.infer<typeof NoteArgsSchema>, context: MethodContext) =>
        writeResult(
          context,
          args,
          behaviour.question(args, context.globalArgs),
        ),
    },
    decision: {
      description:
        "Record a decision on an open or claimed handoff addressed to <to>: write the next decision-<n>.md in its folder, naming the question it answers when one is given, and commit that file by itself. Refused as question is, or when the named question doesn't exist.",
      arguments: DecisionArgsSchema,
      execute: (
        args: z.infer<typeof DecisionArgsSchema>,
        context: MethodContext,
      ) =>
        writeResult(
          context,
          args,
          behaviour.decision(args, context.globalArgs),
        ),
    },
    receipt: {
      description:
        "Record a receipt on an open or claimed handoff addressed to <to>, saying what was received or done: write the next receipt-<n>.md in its folder and commit that file by itself. Refused as question is.",
      arguments: NoteArgsSchema,
      execute: (args: z.infer<typeof NoteArgsSchema>, context: MethodContext) =>
        writeResult(
          context,
          args,
          behaviour.receipt(args, context.globalArgs),
        ),
    },
    startLead: {
      description:
        "Start a factory lead on Capture request #number's claimed handoff: a Herdr terminal from leadTemplate in leadCwd, labelled role=lead, with no parent, whose task names factory, the exchange and the handoff's syn.md; then commit its lead record. Starts nothing, and says why, when the handoff is missing, open or closed, when Capture's agreed version has moved on, or when a lead is already live on it.",
      arguments: StartLeadArgsSchema,
      execute: (
        args: z.infer<typeof StartLeadArgsSchema>,
        context: MethodContext,
      ) =>
        writeResult(
          context,
          args,
          behaviour.startLead(args, context.globalArgs),
        ),
    },
    handAndStartLead: {
      description:
        "One phrase for Capture request #number (agreed or building): hand its latest agreed spec to factory unless it is handed, claim the handoff unless it is claimed, move an agreed request to building with Capture's start_building (a refusal is reported), and start a factory lead on it as startLead does, with its own tab in the Herdr window (herdr-app terminal.keep). The handoff and the lead's task carry the owner's go-ahead to build. A lead already live on it is named, with its tab, and nothing is started. If a step fails, the steps done stay recorded and the answer says what is left.",
      arguments: HandAndStartLeadArgsSchema,
      execute: (
        args: z.infer<typeof HandAndStartLeadArgsSchema>,
        context: MethodContext,
      ) =>
        writeResult(
          context,
          args,
          behaviour.handAndStartLead(args, context.globalArgs),
        ),
    },
    terminals: {
      description:
        'Report each hc terminal labelled role=lead or role=helper, and each terminal a lead record names: live or not live (hc shows it live, running a program that is not a shell), its lead records and requests, and the space and tab the Herdr window shows it in, or why there is none. Read only; reviewers and workers are left out. With none, says "No lead or helper terminals."',
      arguments: z.object({}),
      execute: (args: Record<string, never>, context: MethodContext) =>
        writeResult(context, args, behaviour.terminals(context.globalArgs)),
    },
    giveTab: {
      description:
        "Only when asked: give one live hc terminal that no tab of the Herdr window shows its own tab (herdr-app terminal.keep), and read the window back to name it. A terminal that isn't live or is already shown is left as it is. Changes nothing else.",
      arguments: GiveTabArgsSchema,
      execute: (
        args: z.infer<typeof GiveTabArgsSchema>,
        context: MethodContext,
      ) =>
        writeResult(context, args, behaviour.giveTab(args, context.globalArgs)),
    },
    status: {
      description:
        "One handoff's whole picture, read only: its stage with the commit and date of each record; its questions, decisions and receipts, with the unanswered questions; each lead terminal as live, not live, not found or unknown by hc get; its out/ records with the latest verdict per kind and round; and whether the exchange is clean. handoff is a folder name, such as request-791-v1, or a request number, meaning its handoff with the highest version. Runs only git reads and hc get.",
      arguments: StatusArgsSchema,
      execute: (
        args: z.input<typeof StatusArgsSchema>,
        context: MethodContext,
      ) =>
        writeResult(context, args, behaviour.status(args, context.globalArgs)),
    },
    invokeAndParse: {
      description:
        "Start a fresh herdr agent from agentTemplate with the prompt, wait for its JSON reply, parse it and end the agent. A reviewer's verdict is committed to the exchange. Capture's review and stand-in workflows call it.",
      arguments: InvokeArgsSchema,
      execute: async (
        args: z.infer<typeof InvokeArgsSchema>,
        context: MethodContext,
      ) => {
        const response: Response = {
          ...(await behaviour.invokeAndParse(args, context.globalArgs)),
          ranAt: new Date().toISOString(),
        };
        const handle = await context.writeResource(
          "response",
          "response",
          response,
        );
        return { dataHandles: [handle] };
      },
    },
    reviewRound: {
      description:
        "One review round of a candidate repo at a full 40-character commit ID: commit workspaces/<sender>/out/<sender>/<request>-round-<n>-review-request.md first (refused if it exists), run the review through invokeAndParse with the reviewer template, whose committed verdict names that record, the repo and the commit, then check that hc no longer has the reviewer. A failed or unparseable reply leaves the record and commits no verdict, and the result says why. One round per run.",
      arguments: ReviewRoundArgsSchema,
      execute: (
        args: z.infer<typeof ReviewRoundArgsSchema>,
        context: MethodContext,
      ) =>
        writeResult(
          context,
          args,
          behaviour.reviewRound(args, context.globalArgs),
        ),
    },
  },
};
