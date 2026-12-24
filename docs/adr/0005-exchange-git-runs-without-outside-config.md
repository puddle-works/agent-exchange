# 0005: The exchange's git runs without outside config, refuses the exchange's hooks, and keeps the user's identity

## Status

Accepted (2026-12-24). Built in agent-exchange 2026.12.24.3, not yet published.
The manager took AX-HOOK (a) for Mark on 24 Dec 2026 under AUTO-REC (a),
following the HOOKFIX-105 a precedent; it is listed for him under "Taken for
you".

## Context

agent-exchange commits handoffs, claims, lead records and verdicts in a Git
exchange. Its git calls read the user's global and system config. A hook set
there, by `core.hooksPath` or by a config-defined `hook.<name>.command` (git
2.55 and newer), runs on every commit a phrase makes, and so does a hook in the
exchange itself. The published-package audit lists the package as exposed for
this reason. HOOKFIX (c), which Mark chose for the other builds that run git,
cuts global and system config and refuses repo-scope hooks. Cutting the global
config also drops the user's name and email, which the exchange's commits need.

## Decision

- Every git call runs with `GIT_CONFIG_GLOBAL=/dev/null`,
  `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_COUNT=0`, an empty
  `GIT_CONFIG_PARAMETERS` and `-c core.hooksPath=/dev/null`.
- Before each call, the exchange's own config is read with the same cut. A
  `hook.*` setting or a `core.hooksPath` there, or an executable file in its
  hooks folder other than git's `.sample` files, refuses the call with a message
  naming it. A config that can't be read refuses too.
- `user.name` and `user.email` are read once per run from the real config,
  includes and `includeIf` too, before the cut, and passed back as
  `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME` and
  `GIT_COMMITTER_EMAIL`. A value already in the environment wins. Reading config
  runs no hook.
- The README lists what is cut. Tests plant a global hooks folder, a global
  config-defined hook and a hook inside an `includeIf`, show with a control that
  each runs under plain git, and show that none runs here while the commit keeps
  the identity from the `includeIf`. They need git 2.55 or newer (`TEST_GIT`)
  and stop with a message on an older git.

## Consequences

- No hook runs when a phrase commits, wherever it is set.
- An exchange with hooks of its own stops working until they are removed. One
  set up by agent-exchange has none.
- Global `safe.directory`, commit signing, credential helpers, `insteadOf`, LFS
  and filters no longer apply in the exchange. The exchange has no remote, so
  only `safe.directory` and signing could matter; the README says how.
- Each git call costs one more read-only `git config` call and one folder read.
