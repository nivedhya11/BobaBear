# BOBA Bear workstream index

Supporting navigation for [AGENTS.md](../../../AGENTS.md). This file assigns no authority and
stores no lifecycle or delivery status. A lead coordinates a workstream. The task contract
determines who may act. One change can span several rows.

## Start or resume

Run `npm run agent:brief` in a trusted checkout with GitHub CLI access to `github.com`.
Use `npm run agent:brief -- --item 293` with any issue or PR number to include its latest
conversation link and, on PRs, review and CI references for the current head. No app install,
database, provider credentials or model key is needed. `--offline` explicitly skips live
data. If GitHub is unreachable or the checkout is stale, verify live facts through GitHub
before relying on them. Record local edits separately from committed evidence.

The [automatic brief](https://github.com/nivedhya11/BobaBear/actions/workflows/workstream-brief.yml)
renders a read-only snapshot from main. Check its timestamp and SHA. GitHub events can overlap
or arrive late. Recheck the selected task and head before acting. A missing routing line
means the item needs classification. It never means the item has been approved or abandoned.

### ChatGPT and other connector-only sessions

Use this once as the project instruction where the repository is connected.

> For BOBA Bear work, use GitHub to read nivedhya11/BobaBear on current main. Start at
> AGENTS.md and docs/platform/engineering/workstreams.md. Refresh the relevant issues,
> PRs and latest checks on each resume. Follow the task's authority limits. Record authorized
> handoffs in the owning issue or PR. State what remains unshared if access is unavailable.

1. Resolve [main](https://github.com/nivedhya11/BobaBear/tree/main) and pin reads to its commit.
   Follow the read order in AGENTS.md. Consult [ROADMAP](../ROADMAP.md), [STATE](../STATE.md)
   and the [derived context](../governance/current-context.json). Distinguish implementation
   gates, the current PD-2 process action, human UAT, holds and acceptance. Verify each in source.
2. Use the latest successful automatic brief or list [open issues](https://github.com/nivedhya11/BobaBear/issues)
   and [open PRs](https://github.com/nivedhya11/BobaBear/pulls) with pagination. Find the routing
   line and references for the relevant rows. Include unclassified work and recent activity.
3. Read the original task, recent comments and referenced decisions. On PRs, compare the
   current head, diff, reviews and [runs](https://github.com/nivedhya11/BobaBear/actions).
   Keep historical evidence attached to its own revision. Recheck main and head before delivery.

## Workstreams

The last column links older work by number for discovery only. The brief matches it to **open**
records and prefers explicit routing. New work uses the handoff below. Avoid maintaining a second backlog.

| ID | Workstream | Lead | What to verify | Starting point | Earlier references |
| --- | --- | --- | --- | --- | --- |
| WS00 | Agent coordination | ChatGPT | Resolve cross-stream decisions and check the handoff | [Source](../../../AGENTS.md) | #380 #435 |
| WS01 | Product strategy & funding | Founder | Specify the pilot, spend limit and outcome | [Source](../../../docs/platform/VISION.md) | #308 |
| WS02 | Customer & market research | ChatGPT | Check interviews and observed journeys | [Source](../../../docs/platform/product/personas.md) | #379 #378 |
| WS03 | Business model & pricing | Founder | Compare direct and aggregator contribution | [Source](../../../docs/platform/decisions/ADR-007-pricing-tax-charges-promotions.md) | #306 #307 #308 |
| WS04 | Roadmap & requirements | ChatGPT | Verify dependencies, scope and acceptance criteria | [Source](../../../docs/platform/ROADMAP.md) | #293 #295 #299 #300 #301 #305 #380 #465 |
| WS05 | Design & accessibility | Cursor | Check pickup, empty states and accessibility | [Source](../../../docs/platform/EXPERIENCE.md) | #379 #378 #383 #426 #456 #461 #466 #467 #471 |
| WS06 | Architecture & integration | Cursor | Check integration boundaries and provider decisions | [Source](../../../docs/platform/ARCHITECTURE.md) | #424 #444 #465 #488 |
| WS07 | Security, privacy & compliance | Founder | Verify controls and external evidence | [Source](../../../docs/platform/security/acceptance-pack/gap-register.md) | #382 #474 |
| WS08 | Analytics & experimentation | ChatGPT | Check conversion, repeat orders and attribution | [Source](../../../src/server/customer-commerce/measurement/publish-report.ts) | #463 #472 |
| WS09 | Delivery management | Cursor | Find the task, writer, dependencies and remaining risks | [Source](../../../docs/platform/engineering/change-workflow.md) | #435 #447 #375 |
| WS10 | Software engineering | Cursor | Implement the bounded change and regression tests | [Source](../../../docs/platform/engineering/repository-conventions.md) | #381 #383 #384 #464 #373 |
| WS11 | Quality & acceptance | Codex | Review the diff and reproduce on the candidate | [Source](../../../docs/platform/TESTING.md) | #293 #381 #383 #384 #454 #457 #459 |
| WS12 | Platform engineering | Cursor | Verify build, workflow and environment readiness | [Source](../../../docs/platform/testing/CI-JOB-CONTRACT.md) | #447 #429 #431 #512 #374 |
| WS13 | Reliability & operations | Founder | Verify operating evidence, restore and escalation | [Source](../../../docs/platform/operations/imp037-recovery-runbook.md) | #431 #512 |
| WS14 | Release management | Founder | Bind the candidate, human evidence and rollback | [Source](../../../docs/platform/decisions/ADR-002-environments-ci-cd-release-model.md) | #293 #429 #459 #524 |
| WS15 | Marketing & sales | ChatGPT | Check audience, ordering availability and pause criteria | [Source](../../../docs/platform/experience/brand-voice-and-microcopy.md) | #307 #379 |
| WS16 | Adoption & support | Founder | Review operator handoff and support outcomes | [Source](../../../docs/platform/decisions/ADR-012-notifications-whatsapp-assisted-commerce.md) | #378 #384 |

## One handoff per task

Within existing publication authority, the agent writing the issue or PR adds one line to
its **body**, alongside the normal evidence. Keep the existing title, PR template and
`Refs #n` conventions. The same issue can cover multiple streams. The example is illustrative.

```text
BOBA-WS WS05,WS10,WS11 writer=Cursor reviewer=Codex next=Codex task=#383
```

- List unique stream IDs without spaces. Use the owning issue number on a PR, or `task=self`
  on the issue itself or a standalone PR. Allowed names are Cursor, Codex, ChatGPT and Founder.
  Writer and reviewer must differ. The reviewer field requests a review. It never proves one.
- Follow the line with the decision or change, linked dependencies, exact evidence
  (commit, tests and CI links), open blockers, and the next concrete action. Include the
  required provenance for governed milestones. Replace only your own routing line and
  preserve existing text, history, failures and other people's work.
- Example flow for a menu defect: ChatGPT scopes WS05 and WS10 on the issue. Cursor links
  the issue from the PR, adds the failing and passing fixture results, and sets next to Codex.
  Codex checks WS11 against the PR head. The responsible agent records the outcome and next
  actor. A new commit requires fresh checks. The founder retains consequential decisions.
- Keep one active writer per task. Conflicting claims, multiple open implementation PRs or a
  malformed assignment need reconciliation against the actual task. Missing or untrusted
  routing is evidence to inspect. It cannot grant write, merge, release or acceptance authority.
- Persist decisions in the appropriate existing authority through normal review. Reference
  the decision in the issue. Private chat content, secrets and personal data stay private.
  If a session has only read access, identify the unshared decision. No transcript is synced.
