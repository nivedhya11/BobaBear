import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { board, evidence, parseIndex, position, processAction, refresh, routing } from "./workstream-brief.mjs";

const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const text = read("docs/platform/engineering/workstreams.md");
const rows = parseIndex(text);
const head = "a".repeat(40);
const old = "b".repeat(40);
const assignment = "BOBA-WS WS05,WS10,WS11 writer=Cursor reviewer=Codex next=Codex task=#901";
const pr = {
  number: 902, author_association: "OWNER", body: assignment, head: { sha: head },
  updated_at: "2026-11-01T01:02:03Z",
};
const issue = {
  number: 901, author_association: "OWNER", body: assignment.replace("#901", "self"),
  updated_at: "2026-11-02T01:02:03Z",
};

test("all 17 workstreams have owners, outcomes and real pointers, within the root instruction budget", () => {
  assert.equal(rows.length, 17);
  assert.throws(() => parseIndex(text.replace("| WS09 |", "| WS03 |")));
  assert.throws(() => parseIndex(text.replaceAll("../../../AGENTS.md)", "../../../missing-file.md)")));
  assert.ok(Buffer.byteLength(read("AGENTS.md")) <= 32 * 1024);
  assert.match(read("AGENTS.md"), /npm run agent:brief/);
  assert.match(read("AGENTS.md"), /Codex\s+= independent/);
  assert.match(position().join("\n"), /pending acceptance.*\n.*GOV-2 gate .*PD-2 action/);
});

test("PD-2 uses only the matching current state record and slice", () => {
  const record = ["## 4. STATE-R20 record", "~~~text", "currentProductSlice: IMP-020",
    "PD2_NEXT_PROCESS_ACTION: STAGING_RELEASE_CANDIDATE", "~~~",
    "## 5. STATE-R19 record", "~~~text", "PD2_NEXT_PROCESS_ACTION: OLD", "~~~"].join("\n")
    .replaceAll("~~~", String.fromCharCode(96).repeat(3));
  assert.equal(processAction(record, "STATE-R20", "IMP-020"), "STAGING_RELEASE_CANDIDATE");
  assert.match(processAction(record, "STATE-R21", "IMP-020"), /UNVERIFIED/);
  assert.match(processAction(record, "STATE-R20", "IMP-019"), /UNVERIFIED/);
});

test("multi-stream assignments are explicit, older links are references only", () => {
  assert.deepEqual(routing(pr, rows).ids, ["WS05", "WS10", "WS11"]);
  assert.equal(routing(issue, rows).task, 901);
  assert.equal(routing({ number: 9999 }, rows).note, "unclassified");
  assert.equal(routing({ number: 9921, user: { login: "dependabot[bot]" } }, rows).note, "dependency");
  assert.equal(routing({ number: 293 }, rows).writer, undefined);
});

test("bad or untrusted claims never assign a writer or leak tracker content", () => {
  for (const body of [assignment + "\n" + assignment, assignment.replace("WS10", "WS99"),
    assignment.replace("WS10", "WS05"), assignment.replace("reviewer=Codex", "reviewer=Cursor"),
    assignment.replace("next=Codex", "next=Other"), assignment + " ::warning::untrusted"]) {
    assert.equal(routing({ ...pr, body }, rows).writer, undefined);
  }
  const item = { ...pr, title: "untrusted", body: assignment + "\n::error::untrusted", author_association: "NONE" };
  assert.equal(routing(item, rows).writer, undefined);
  const output = board(rows, [item]).join("\n");
  assert.doesNotMatch(output, /untrusted|::error::/);
  assert.match(output, /VERIFY routing/);
});

test("surface different writers and overlapping implementation PRs on one issue", () => {
  assert.doesNotMatch(board(rows, [issue, pr]).join("\n"), /CONFLICT/);
  const changed = { ...pr, body: assignment.replace("writer=Cursor", "writer=ChatGPT") };
  assert.match(board(rows, [issue, changed]).join("\n"), /CONFLICT/);
  assert.match(board(rows, [pr, { ...pr, number: 903 }]).join("\n"), /CONFLICT/);
});

function get(endpoint, paged) {
  if (endpoint === "git/ref/heads/main") return { object: { sha: head } };
  if (endpoint === "pulls/902") return pr;
  if (endpoint === "issues/902") return { pull_request: {}, state: "open" };
  assert.equal(paged, true);
  if (endpoint.startsWith("issues?")) return [issue, { number: 902, pull_request: {} }];
  if (endpoint.startsWith("pulls?")) return [pr];
  if (endpoint.startsWith("issues/902/comments?")) return [{ id: 70 }, { id: 80 }];
  if (endpoint.startsWith("pulls/902/reviews?")) return [{ commit_id: old }, { commit_id: head }];
  if (endpoint.startsWith("actions/runs?head_sha=" + head)) {
    return [{ workflow_runs: [{ head_sha: old, id: 1, conclusion: "success" }] },
      { workflow_runs: [{ head_sha: head, id: 2, conclusion: "failure" }] }];
  }
  throw new Error("Unexpected endpoint");
}

test("paginates, deduplicates issue API PRs and marks outdated checkouts", () => {
  const snapshot = refresh(rows, null, get, old, () => false);
  assert.equal(snapshot.fresh, false);
  assert.match(snapshot.lines.join("\n"), /STALE/);
  assert.equal(snapshot.lines.filter((line) => line.startsWith("- [#902]")).length, 1);
  assert.equal(refresh(rows, null, get, old, () => true).fresh, true);
  assert.throws(() => refresh(rows, null, () => { throw new Error("offline"); }, old), /offline/);
});

test("only candidate checks count and a moving PR or main invalidates the snapshot", () => {
  const view = evidence(902, get).join("\n");
  assert.match(view, /issuecomment-80/);
  assert.match(view, /1 of 2/);
  assert.match(view, /2 failure/);
  assert.doesNotMatch(view, /1 success/);
  let calls = 0;
  assert.throws(() => evidence(902, (ep, paged) =>
    ep === "pulls/902" && calls++ ? { head: { sha: old } } : get(ep, paged)), /head changed/);
  calls = 0;
  assert.throws(() => refresh(rows, null, (ep, paged) =>
    ep === "git/ref/heads/main" && calls++ ? { object: { sha: old } } : get(ep, paged), head), /Main changed/);
});

test("automatic refresh has only read permissions and executes the main checkout", () => {
  const workflow = read(".github/workflows/workstream-brief.yml");
  assert.match(workflow, /ref: main\n +persist-credentials: false/);
  assert.doesNotMatch(workflow, /: write|write-all|secrets\.|pull_request_target|github\.event\./);
  assert.match(workflow, /GITHUB_STEP_SUMMARY/);
  for (const [, version] of workflow.matchAll(/uses: \S+@(\S+)/g)) assert.match(version, /^[a-f0-9]{40}$/);
});
