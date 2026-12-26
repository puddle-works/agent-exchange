# Version 2 of request 44e19b0f: the work queue (agreed)

**Status: agreed on the Desk on 26 Dec 2026 at 12:31Z, specHash
`3c2f000e5585b824912c253904b772faa406201f4a7cbe9bbc259fec5c694ff8`; Mark chose
to keep that agreement (Y458 keep).** It was drafted on 24 Dec. Mark chose
QSPEC (a) at 04:57Z on 24 Dec: the queue needs a spec revision, and his
HUB-SHAPE (a) answer is not its agreement (portfolio registry decision 78,
superseding 75). Capture's live record is on Mark's Mac desk, which can't be
reached until 26 Dec, so the revision waits here.

The revised spec is [`outcome-spec.v2-draft.json`](outcome-spec.v2-draft.json):
version 1 with the queue added to the desired outcome, scope, constraints and
acceptance criteria (Q1 to Q8). Nothing in version 1 is removed. It describes
what agent-exchange 2026.12.23.1 already ships.

## Why this request, not #233

44e19b0f is the request agent-exchange was built from, and the spec rule in
CLAUDE.md names it. The queue is a second type in the same package, so it
belongs in the same spec. #233 asks for Herdr's side: noticing that an agent is
alive or stuck at a question. That work lives in herdr-agent and
amp-thread-control and only reports to the queue, so #233 stays as it is.

## On the Desk (from 26 Dec)

```bash
swamp behavior run capture revise_specification --input as=<Mark's email> \
  --input id=44e19b0f-c032-454e-818b-b9902c14860e --input basedOnVersion=1 \
  --input outcomeSpec=<absolute path to outcome-spec.v2-draft.json> \
  --input reason="On 23 Dec 2026 Mark chose HUB-SHAPE (a): one swamp serve hub runs Capture's request cache and agent-exchange as a work queue that knows no tool, with Herdr and Amp at the edges. On 24 Dec he chose QSPEC (a): the queue needs its own spec version. Version 1 describes only the Git exchange on the Mac, which an Amp thread in an orb can't reach. This version adds the queue as released in agent-exchange 2026.12.23.1."
```

`as` is Mark's email in the Desk's people list. The path must be absolute, or
relative to the Capture repository. Only the file's `specification` is used.

Then agree version 2 as Mark under AUTO-REC: read the stored version 2 back with
`get_request`, check its spec hash against this file's specification, and only
if they match run
`swamp behavior run capture agree --input as=<Mark's email> --input id=44e19b0f-c032-454e-818b-b9902c14860e --input version=2`.
Record the agreed version and hash in ADR-0002 and CLAUDE.md.

## Taken for Mark when drafting

- The request: 44e19b0f, not #233 (reasons above).
- Version 1 stays whole; the queue is added beside it, not in place of it.
- The acceptance criteria are what the released code does: Q2 to Q6 were shown
  on a local hub on 23 Dec, Q1 and Q7 rest on swamp's per-behavior lock and
  grants, seen in the same day's tests, so the released version meets them as it
  stands.
- Q8 says a hub runs the queue only once Mark approves the hub.
