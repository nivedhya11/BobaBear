#!/usr/bin/env node
/** Read-only, ephemeral routing view. Tracker text is data, never code or authority. */
import { execFileSync } from "node:child_process";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  buildGovernanceContext,
  evaluateGovernanceContextDrift,
  fencedTextBodies,
  parseLastAssignments,
} from "./governance-context.mjs";
import { loadLiveAuthorities } from "./governance-v2/load-authorities.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const repo = "nivedhya11/BobaBear";
const url = "https://github.com/" + repo;
const indexPath = "docs/platform/engineering/workstreams.md";
const read = (file) => readFileSync(path.join(root, file), "utf8");
const roles = new Set(["Cursor", "Codex", "ChatGPT", "Founder"]);
const sha = (value) => /^[0-9a-f]{40}$/.test(value);
const number = (value) => Number.isSafeInteger(value) && value > 0;
const link = (n, pr) => "[#" + n + "](" + url + (pr ? "/pull/" : "/issues/") + n + ")";

export function parseIndex(text, base = root) {
  const rows = text.split(/\r?\n/).filter((line) => line.startsWith("| WS")).map((line, i) => {
    const [id, label, lead, goal, source, refs, extra] = line.slice(1, -1).split("|").map((s) => s.trim());
    const file = source?.match(/^\[Source\]\(\.\.\/\.\.\/\.\.\/([a-zA-Z0-9./_-]+)\)$/)?.[1];
    if (id !== "WS" + String(i).padStart(2, "0") || !label || !roles.has(lead) || !goal ||
        extra !== undefined || !file || file.includes("..") || !existsSync(path.join(base, file)) ||
        !/^(?:#[1-9]\d*(?: #[1-9]\d*)*|-)$/.test(refs)) {
      throw new Error("Invalid workstream or source at row " + (i + 1));
    }
    return { id, label, lead, earlier: refs === "-" ? [] : refs.split(" ").map((s) => Number(s.slice(1))) };
  });
  if (rows.length !== 17) throw new Error("Expected WS00 through WS16 exactly once");
  return rows;
}

// Read PD-2 only from the record for this STATE revision, never from a historical record.
export function processAction(text, version, slice) {
  const record = text.split(/^## /m).find((part) => part.split(/\r?\n/, 1)[0].endsWith(" " + version + " record"));
  if (!record?.includes("```text")) return "UNVERIFIED (read STATE)";
  const fields = parseLastAssignments(fencedTextBodies(record));
  const action = fields.get("PD2_NEXT_PROCESS_ACTION");
  return fields.get("currentProductSlice") === slice && /^[A-Z][A-Z0-9_]+$/.test(action ?? "")
    ? action : "UNVERIFIED (read STATE)";
}

export function position() {
  const check = evaluateGovernanceContextDrift(root);
  if (!check.ok) throw new Error("Stale governance context. Run npm run governance:context:check");
  const context = buildGovernanceContext(root);
  const { roadmap, state } = loadLiveAuthorities(root);
  const current = context.slices.currentProductSlice;
  return [
    "Accepted through " + context.slices.acceptedThrough + " · current " + current +
      " · pending acceptance " + (context.slices.pendingAcceptance ?? "none") +
      " · next " + context.slices.nextProductSlice,
    "Lifecycle " + context.lifecycle + " · GOV-2 gate " + context.nextGate +
      " · PD-2 action " + processAction(read("docs/platform/STATE.md"), context.versions.stateVersion, current),
    "Recorded founder UAT " + (state.founderUat ?? "UNVERIFIED") +
      " · accepted " + context.currentSliceGates.accepted +
      " · holds " + (roadmap.holds?.map((h) => h.capability).join(", ") || "none listed"),
    "Sources " + Object.values(context.versions).join(" / "),
  ];
}

export function routing(item, rows) {
  const lines = (item.body ?? "").split(/\r?\n/).filter((s) => s.startsWith("BOBA-WS "));
  const earlier = rows.filter((r) => r.earlier.includes(item.number)).map((r) => r.id);
  if (lines.length === 0) {
    if (item.user?.login === "dependabot[bot]") return { ids: ["WS12"], note: "dependency" };
    return { ids: earlier, note: earlier.length ? "earlier reference" : "unclassified" };
  }
  const invalid = { ids: earlier, note: "VERIFY routing" };
  if (lines.length !== 1 || !["OWNER", "MEMBER", "COLLABORATOR"].includes(item.author_association)) return invalid;
  const match = /^BOBA-WS (WS\d\d(?:,WS\d\d)*) writer=(\w+) reviewer=(\w+) next=(\w+) task=(self|#[1-9]\d*)$/.exec(lines[0].trim());
  if (!match) return invalid;
  const [, list, writer, reviewer, next, ref] = match;
  const ids = list.split(",");
  const task = ref === "self" ? item.number : Number(ref.slice(1));
  if (!number(task) || (!item.head && ref !== "self") || writer === reviewer ||
      ![writer, reviewer, next].every((role) => roles.has(role)) ||
      new Set(ids).size !== ids.length || ids.some((id) => !rows.some((r) => r.id === id))) return invalid;
  return { ids, task, writer, reviewer, next, note: "task #" + task + " · writer " + writer +
    " · review " + reviewer + " · next " + next };
}

export function board(rows, items) {
  const routed = items.map((item) => {
    if (!number(item.number) || (item.head && !sha(item.head.sha))) throw new Error("Invalid GitHub item identity");
    const assigned = routing(item, rows);
    return { item, ...assigned, ref: link(item.number, !!item.head) };
  });
  const lines = ["## Routing", "", "| Workstream | Lead | Open issues and PRs |", "| --- | --- | --- |"];
  for (const row of rows) {
    const refs = routed.filter((r) => r.ids.includes(row.id)).map((r) => r.ref);
    lines.push("| " + row.id + " " + row.label + " | " + row.lead + " | " + (refs.join(" ") || "—") + " |");
  }
  const claims = new Map();
  for (const row of routed.filter((r) => r.task)) {
    if (!claims.has(row.task)) claims.set(row.task, []);
    claims.get(row.task).push(row);
  }
  lines.push("");
  for (const [task, entries] of claims) {
    if (new Set(entries.map((r) => r.writer)).size > 1 || entries.filter((r) => r.item.head).length > 1) {
      lines.push("**CONFLICT** Check task #" + task + " before edits " + entries.map((r) => r.ref).join(" "));
    }
  }
  lines.push("", "## Live references", "", "Routing is unverified. Inspect comments, reviews and checks at source.", "");
  for (const { item, ref, note } of routed) {
    const when = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(item.updated_at) ? item.updated_at : "date unknown";
    const candidate = item.head ? (item.draft ? " draft" : " PR") + " " + item.head.sha : "";
    lines.push("- " + ref + candidate + " · " + note + " · " + when);
  }
  return lines;
}

function command(program, args) {
  return execFileSync(program, args, {
    cwd: root, encoding: "utf8", timeout: 30000, maxBuffer: 32 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function api(endpoint, paged = false) {
  const args = ["api", "--hostname", "github.com", "--method", "GET"];
  // Older GitHub CLI releases lack --slurp. Emit one JSON value per page.
  if (paged) args.push("--paginate", "--jq", "@json");
  args.push("repos/" + repo + "/" + endpoint);
  const output = command("gh", args);
  return paged ? output.split(/\r?\n/).flatMap((page) => JSON.parse(page)) : JSON.parse(output);
}

export function evidence(id, get) {
  if (!number(id)) throw new Error("Invalid task number");
  const issue = get("issues/" + id);
  const comments = get("issues/" + id + "/comments?per_page=100", true);
  const latest = comments.at(-1)?.id;
  const lines = ["## Focus " + link(id, !!issue.pull_request) + (issue.state === "closed" ? " (closed)" : " (open)")];
  if (number(latest)) lines.push("[Latest conversation](" + url + "/issues/" + id + "#issuecomment-" + latest + ")");
  if (!issue.pull_request) return lines;
  const pr = get("pulls/" + id);
  const head = pr.head.sha;
  if (!sha(head)) throw new Error("Invalid candidate");
  const reviews = get("pulls/" + id + "/reviews?per_page=100", true);
  const runs = get("actions/runs?head_sha=" + head + "&per_page=100", true)
    .flatMap((page) => page.workflow_runs).filter((run) => run.head_sha === head);
  lines.push("Candidate " + head, "Reviews on this commit " + reviews.filter((r) => r.commit_id === head).length +
    " of " + reviews.length + " · inspect verdicts and unresolved threads in the PR.");
  const links = runs.slice(0, 8).filter((run) => number(run.id)).map((run) => {
    const status = run.conclusion ?? run.status;
    return "[" + run.id + " " + (/^[a-z_]+$/.test(status) ? status : "unknown") + "](" + url + "/actions/runs/" + run.id + ")";
  });
  lines.push("Recent workflow runs " + (links.join(" ") || "UNVERIFIED") +
    " · [check required jobs](" + url + "/pull/" + id + "/checks)");
  if (get("pulls/" + id).head.sha !== head) throw new Error("PR head changed during refresh");
  return lines;
}

export function refresh(rows, item, get, head, includesMain) {
  const main = () => get("git/ref/heads/main").object.sha;
  const base = main();
  if (!sha(base)) throw new Error("Invalid main");
  const issues = get("issues?state=open&sort=updated&direction=desc&per_page=100", true);
  const prs = get("pulls?state=open&sort=updated&direction=desc&per_page=100", true);
  const open = issues.filter((record) => !record.pull_request).concat(prs);
  open.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  const fresh = head === base || includesMain(base);
  const lines = ["[main](" + url + "/tree/" + base + ") " + base,
    fresh ? "Base included in checkout." : "**STALE** Main is missing or ancestry is unverified. Reconcile before dependent edits.",
    "", ...(item ? [...evidence(item, get), ""] : []), ...board(rows, open)];
  if (main() !== base) throw new Error("Main changed during refresh");
  return { fresh, lines };
}

function run() {
  const { values } = parseArgs({ options: { offline: { type: "boolean" }, item: { type: "string" } } });
  if (values.item !== undefined && (values.offline || !/^[1-9]\d*$/.test(values.item) || !number(Number(values.item)))) {
    throw new Error("Use --offline or --item followed by a positive issue or PR number");
  }
  const rows = parseIndex(read(indexPath));
  const head = command("git", ["rev-parse", "HEAD"]);
  const dirty = command("git", ["status", "--porcelain"]).length > 0;
  const lines = ["# BOBA Bear workstream brief", "", "Non-authoritative · " + new Date().toISOString(),
    "Local HEAD " + head + (dirty ? " · uncommitted changes present" : ""),
    ...position(), "[Workstream index](" + url + "/blob/" + head + "/" + indexPath + ")", ""];
  if (values.offline) {
    lines.push("**OFFLINE** GitHub work and checkout freshness are UNVERIFIED.", "",
      ...rows.map((row) => "- " + row.id + " " + row.label + " · " + row.lead));
  } else {
    try {
      const snapshot = refresh(rows, Number(values.item), api, head, (base) => {
        try {
          command("git", ["merge-base", "--is-ancestor", base, "HEAD"]);
          return true;
        } catch {
          return false;
        }
      });
      lines.push(...snapshot.lines);
      if (!snapshot.fresh) process.exitCode = 2;
    } catch {
      lines.push("**UNVERIFIED** GitHub data is unavailable, incomplete or changed during refresh.",
        "Check gh auth status and connectivity, then refresh or use the connector. No queue inferred.");
      process.exitCode = 1;
    }
  }
  process.stdout.write(lines.join("\n") + "\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run();
