# Capture steps for a factory build

These are the Capture commands a builder runs while a factory builds an agreed
Capture request: get the agreed spec, check it hasn't moved on, record each
build result, propose a revision, and, for the outcome owner, record the router
test that releases it. Factory's build skill links here for them.

Capture and Factory share no code, only versioned file contracts: Capture
exports an [`outcome-spec/v1`][outcome-spec] file, the factory builds from it,
and Capture records the [`build-result/v2`][build-result] file the factory
writes. So a team that installs both from the registry needs these steps to
carry the files between them. Capture's own README explains each method
([Who acts][who-acts], [Revise an agreed spec][revise],
[Record what was built][record]); its section on handing an agreed spec to a
factory is [puddleworks-capture#82][capture-82].

This page lives in agent-exchange until loop-exchange, which will own the
hand-off between Capture and a factory, exists.

## Before you start

You need:

- **A swamp repository where Capture runs**, called `DESK` below, with the
  `@puddleworks/capture/requests` behavior named `capture`. Capture's README
  says how to set one up.
- **Your email in Capture's people list, marked as a builder**, called `ME`.
  Every command below acts as that person (`--input as=$ME`).
- **The request's number**, called `N`, such as `12` or `#12`. Capture shows it
  before the title.
- **A folder for this build's files**, called `SP`, outside the app's
  repository. Factory's skill uses `$HOME/.factory-build/<request id>`.

Run the commands from any folder: `--repo-dir "$DESK"` points swamp at Capture.
Give every file path in full. Capture reads a relative path from `DESK`, not
from where you are.

```bash
DESK=/path/to/the/capture/repo
ME=you@example.com
N=12
SP=$HOME/.factory-build/my-build && mkdir -p "$SP"
```

## Capture steps

### Join the request as a builder

The request must be one the outcome owner has agreed. Join it once, so Capture
lets you export it and record results:

```bash
swamp behavior run capture join_request --repo-dir "$DESK" --input id=$N --input as=$ME --json | jq -r '.dataArtifacts[0].attributes.status'
```

### Get the agreed spec

`export_outcome_spec` writes the agreed version as swamp data. This command
saves that document to a file:

```bash
swamp behavior run capture export_outcome_spec --repo-dir "$DESK" --input id=$N --input as=$ME --json \
  | jq '.dataArtifacts[] | select(.name | startswith("outcome-spec-")) | .attributes' > "$SP/outcome-spec.json"
jq -er .format "$SP/outcome-spec.json"
```

The second command must print `puddleworks.dev/outcome-spec/v1`. **If it prints
an error instead, the export was refused** and the file is empty, since the pipe
hides the refusal. Run the first line without `| jq …` to see why: a request is
exported only while it is Agreed, Building or Released.

`$SP/outcome-spec.json` is what you give the factory. Its `request.url` is the
request's page, `specification.version` the agreed version, and
`agreement.specHash` that version's hash. The build result must carry those
back.

### Get the spec again to check the version

Someone may revise the request while you build, and Capture then refuses a build
result for the old version. Before you agree the app spec, and again before you
publish, export the request again to a second file:

```bash
swamp behavior run capture export_outcome_spec --repo-dir "$DESK" --input id=$N --input as=$ME --json \
  | jq '.dataArtifacts[] | select(.name | startswith("outcome-spec-")) | .attributes' > "$SP/outcome-spec.latest.json"
jq -r '.specification.version, .agreement.specHash' "$SP/outcome-spec.latest.json"
```

Compare the version and hash with the ones you built from. **An empty file means
the request has moved on**: a revision is waiting for the outcome owner to agree
it, so Capture refuses to export it until they do. Stop and tell the outcome
owner. Don't build past it.

### Mark the request Building

Optional. When you start work, before there is any result, show the request as
Building:

```bash
swamp behavior run capture start_building --repo-dir "$DESK" --input id=$N --input as=$ME --json | jq -r '.dataArtifacts[0].attributes.status'
```

It prints `building`. It works only while the request is Agreed. Recording the
first build result does the same, so skipping it changes nothing else.

### Record a build result

Each time the factory writes a `build-result/v2` file, record it. Use the file's
full path:

```bash
swamp behavior run capture record_build_result --repo-dir "$DESK" --input as=$ME \
  --input result="$SP/NAME.build-result.json" --json | jq -r '.dataArtifacts[0].attributes.status'
```

It takes no request number: Capture finds the request from the result's
`source.url`. It prints `building`, or `released` once the request has passed
every check. Capture refuses a result whose `source.version` and
`source.specHash` aren't the agreed version's: the request was revised during
the build, so tell the outcome owner, and don't edit the result to fit. A build
from a hand-written app spec has no `source` and can't be recorded at all. While
a published build isn't released, the command's log says what is missing.
Recording the same result again changes nothing.

### Record a router test

The outcome owner does this, not the builder, once a build is published. They
install that version on their own desk, send each agreed phrase through
puddlerouter, and record what happened, with the published version from the
build result's `published.version`:

```bash
swamp behavior run capture record_router_test --repo-dir "$DESK" --input as=OWNER_EMAIL \
  --input id=$N --input version=PUBLISHED_VERSION \
  --input 'results=[{"phrase":"what needs counting this week","outcome":"answered"}]' --json \
  | jq -r '.dataArtifacts[0].attributes.status'
```

Each `outcome` is `answered`, `answered-after-yes` or `not-answered`, with an
optional `note`. When every agreed phrase was answered and the published recipe
matches the agreed one, it prints `released`. An app spec is released on the
outcome owner's acceptance test (`record_acceptance_test`) instead.

### Propose a revision

If building shows the agreed spec has to change, propose the change rather than
building past it. Copy the latest export, edit its `specification`, and propose
it with a one-sentence reason:

```bash
swamp behavior run capture revise_specification --repo-dir "$DESK" --input as=$ME --input id=$N \
  --input outcomeSpec="$SP/outcome-spec.revised.json" \
  --input reason="The owner now wants counts from the second stockroom too." --json \
  | jq -r '.dataArtifacts[0].attributes.status'
```

It prints `ready_for_agreement`: Capture proposes it to the outcome owner as the
next version. Only the file's `specification` is used, and its `request.id` must
be this request's. If a newer version exists than the one the file starts from,
Capture refuses it, so export again and make the change to that. Once the owner
agrees, get the agreed spec again and build from the new version.

[outcome-spec]: https://github.com/puddle-works/puddleworks-factory/blob/main/docs/contracts/outcome-spec.md
[build-result]: https://github.com/puddle-works/puddleworks-factory/blob/main/docs/contracts/build-result-v2.md
[who-acts]: https://github.com/puddle-works/puddleworks-capture#who-acts
[revise]: https://github.com/puddle-works/puddleworks-capture#revise-an-agreed-spec-with-a-reason
[record]: https://github.com/puddle-works/puddleworks-capture#record-what-was-built
[capture-82]: https://github.com/puddle-works/puddleworks-capture/issues/82
