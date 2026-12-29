#!/usr/bin/env node
// The direct-building roadmap: checks direct-building.json, renders it to markdown,
// and creates or verifies its milestones, issues and sub-issues on GitHub.
//
//   node docs/roadmap/roadmap.mjs check
//   node docs/roadmap/roadmap.mjs md                    writes direct-building.md
//   node docs/roadmap/roadmap.mjs create [--dry-run]    resumable; skips what exists
//   node docs/roadmap/roadmap.mjs verify
//
// Issues are matched on GitHub by their "[id] " title prefix, so a rerun never duplicates.
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = join(HERE, 'direct-building.json');
const MAX_LOC = 200;
const PACE_MS = 1200;
const GH_MAX_BUFFER = 512 * 1024 * 1024; // the full issue list is several MB
const RATE_WAIT_MS = 65_000;
const MAX_RETRIES = 8;
const AREA_COLORS = { A: '1f6feb', B: '8250df', C: 'bf3989', D: '1a7f37', E: 'bc4c00', F: '0969da' };
const SWIFT_FILE = 'EditProtocol.swift';

const fail = (msg) => { console.error(`roadmap: ${msg}`); process.exit(1); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const areaOf = (id) => id[0];
const titleOf = (x) => `[${x.id}] ${x.title}`;

export function load(path = DATA) {
  const rm = JSON.parse(readFileSync(path, 'utf8'));
  if (rm.format !== 'sage-roadmap/1') fail(`${path} is not sage-roadmap/1`);
  return rm;
}

/** Problems with the roadmap: sizes, unknown or later dependencies, duplicate ids. */
export function check(rm) {
  const problems = [];
  const sprintOf = new Map();
  const subsOf = new Map();
  for (const is of rm.issues) {
    if (sprintOf.has(is.id)) problems.push(`duplicate id ${is.id}`);
    sprintOf.set(is.id, is.sprint);
    subsOf.set(is.id, is.subIssues.map((s) => s.id));
    for (const s of is.subIssues) {
      if (sprintOf.has(s.id)) problems.push(`duplicate id ${s.id}`);
      sprintOf.set(s.id, is.sprint);
      if (s.loc > MAX_LOC) problems.push(`${s.id} estimates ${s.loc} lines (max ${MAX_LOC})`);
    }
  }
  for (const is of rm.issues) for (const s of is.subIssues) for (const d of s.dependsOn) {
    if (!sprintOf.has(d)) problems.push(`${s.id} depends on unknown ${d}`);
    else if (sprintOf.get(d) > is.sprint) problems.push(`${s.id} (S${is.sprint}) depends on ${d} (S${sprintOf.get(d)})`);
  }
  const listed = new Set(rm.sprints.flatMap((sp) => sp.issues));
  for (const is of rm.issues) if (!listed.has(is.id)) problems.push(`${is.id} is in no sprint`);
  return { problems, subsOf };
}

/** Sub-issue ids in an order where every dependency comes first (an issue id stands for all its subs). */
export function creationOrder(rm, subsOf) {
  const subs = new Map(rm.issues.flatMap((is) => is.subIssues.map((s) => [s.id, s])));
  const expand = (d) => subsOf.get(d) ?? [d];
  const done = new Set(), seen = new Set(), order = [];
  const visit = (id) => {
    if (done.has(id)) return;
    if (seen.has(id)) fail(`dependency cycle through ${id}`);
    seen.add(id);
    for (const d of subs.get(id).dependsOn.flatMap(expand)) if (d !== id) visit(d);
    done.add(id); order.push(id);
  };
  for (const sp of rm.sprints) for (const iid of sp.issues)
    for (const s of rm.issues.find((i) => i.id === iid).subIssues) visit(s.id);
  return order;
}

const ref = (id, numbers, titles) => (numbers?.has(id) ? `#${numbers.get(id)}` : `**${id}**`) + ` ${titles.get(id) ?? ''}`.trimEnd();

export function subBody(s, parent, numbers, titles, rule) {
  const deps = s.dependsOn.length ? s.dependsOn.map((d) => `- ${ref(d, numbers, titles)}`).join('\n') : 'None.';
  return [
    `**Part of** ${ref(parent.id, numbers, titles)} · area ${parent.area} · sprint S${parent.sprint}`,
    `**Estimate:** about ${s.loc} changed lines.${rule ? ` ${rule}` : ''}`,
    '', '### Scope', s.scope,
    '', '### Files', s.files.map((f) => `- \`${f}\``).join('\n'),
    '', '### Tests', s.tests,
    '', '### Depends on', deps,
  ].join('\n');
}

export function issueBody(is, numbers, titles) {
  const subs = is.subIssues.map((s) => `- ${ref(s.id, numbers, titles)} (about ${s.loc} lines)`).join('\n');
  return [`**Area** ${is.area} · **sprint** S${is.sprint}`, '', '### Goal', is.goal, '', '### Acceptance', is.acceptance, '', '### Sub-issues', subs].join('\n');
}

function titleMap(rm) {
  return new Map(rm.issues.flatMap((is) => [[is.id, is.title], ...is.subIssues.map((s) => [s.id, s.title])]));
}

export function markdown(rm) {
  const titles = titleMap(rm);
  const byId = new Map(rm.issues.map((i) => [i.id, i]));
  const n = (sp) => sp.issues.map((i) => byId.get(i));
  const out = [`# ${rm.release}: roadmap`, '', `Generated from direct-building.json by roadmap.mjs. ${rm.reviewRule}`, '',
    '| Sprint | Theme | Issues | Sub-issues | Lines |', '|---|---|---|---|---|'];
  for (const sp of rm.sprints) {
    const subs = n(sp).flatMap((i) => i.subIssues);
    out.push(`| S${sp.number} | ${sp.title} | ${sp.issues.join(', ')} | ${subs.length} | ${subs.reduce((a, s) => a + s.loc, 0)} |`);
  }
  for (const sp of rm.sprints) {
    out.push('', `## S${sp.number}: ${sp.title}`, '', `**Goal.** ${sp.goal}`, '', `**Demo.** ${sp.demo}`);
    for (const is of n(sp)) {
      out.push('', `### ${titleOf(is)}`, '', issueBody(is, null, titles).replace(/^### /gm, '#### '));
      for (const s of is.subIssues) out.push('', `#### ${titleOf(s)}`, '', subBody(s, is, null, titles, '').replace(/^### /gm, '##### '));
    }
  }
  out.push('', '## Risks', '', ...rm.risks.map((r) => `- ${r}`), '');
  return out.join('\n');
}

// GitHub ----------------------------------------------------------------------------

async function gh(args, input) {
  for (let attempt = 0; ; attempt++) {
    try {
      const out = execFileSync('gh', ['api', ...args, ...(input ? ['--input', '-'] : [])],
        { input: input ? JSON.stringify(input) : undefined, encoding: 'utf8', maxBuffer: GH_MAX_BUFFER, stdio: ['pipe', 'pipe', 'pipe'] });
      await sleep(PACE_MS);
      return out.trim() ? JSON.parse(out) : null;
    } catch (e) {
      const msg = `${e.stderr ?? ''}${e.stdout ?? ''}`;
      const limited = /rate limit|HTTP 429|abuse/i.test(msg) || (/HTTP 403/.test(msg) && /limit/i.test(msg));
      if (!limited || attempt >= MAX_RETRIES) throw new Error(`gh api ${args.join(' ')}: ${msg.trim()}`);
      console.error(`rate limited; waiting ${RATE_WAIT_MS / 1000}s (attempt ${attempt + 1})`);
      await sleep(RATE_WAIT_MS);
    }
  }
}

async function existingIssues(repo) {
  const pages = await gh(['--paginate', '--slurp', `repos/${repo}/issues?state=all&per_page=100`]);
  const found = new Map();
  for (const it of pages.flat()) {
    if (it.pull_request) continue;
    const m = /^\[([A-Z]\d+[a-z]?(?:\.\d+[a-z]?)?)\] /.exec(it.title);
    if (m) found.set(m[1], { number: it.number, id: it.id });
  }
  return found;
}

async function ensureLabels(repo, dry) {
  const have = new Set((await gh(['--paginate', '--slurp', `repos/${repo}/labels?per_page=100`])).flat().map((l) => l.name));
  const want = [
    ...Object.entries(AREA_COLORS).map(([a, color]) => ({ name: `area:${a}`, color })),
    ...Array.from({ length: 10 }, (_, i) => ({ name: `sprint:${i + 1}`, color: 'd0d7de' })),
    { name: 'swift-decoding', color: 'fb8500', description: 'Edits EditProtocol.swift: merge alone, needs macOS CI' },
  ];
  for (const l of want) if (!have.has(l.name)) { console.log(`label ${l.name}`); if (!dry) await gh(['-X', 'POST', `repos/${repo}/labels`], l); }
}

async function ensureMilestones(repo, rm, dry) {
  const have = new Map((await gh(['--paginate', '--slurp', `repos/${repo}/milestones?state=all&per_page=100`])).flat().map((m) => [m.title, m.number]));
  const out = new Map();
  for (const sp of rm.sprints) {
    const title = `S${sp.number}: ${sp.title}`;
    if (!have.has(title)) {
      console.log(`milestone ${title}`);
      if (!dry) have.set(title, (await gh(['-X', 'POST', `repos/${repo}/milestones`], { title, description: `${sp.goal}\n\nDemo: ${sp.demo}` })).number);
    }
    out.set(sp.number, have.get(title));
  }
  return out;
}

async function createOne(repo, found, x, payload, dry) {
  if (found.has(x.id)) return;
  console.log(`create ${titleOf(x)}`);
  if (dry) { found.set(x.id, { number: 0, id: 0 }); return; }
  const it = await gh(['-X', 'POST', `repos/${repo}/issues`], payload);
  found.set(x.id, { number: it.number, id: it.id });
}

async function create(rm, dry) {
  const { problems, subsOf } = check(rm);
  if (problems.length) fail(`fix the roadmap first:\n${problems.join('\n')}`);
  const repo = rm.repo, titles = titleMap(rm);
  await ensureLabels(repo, dry);
  const milestones = await ensureMilestones(repo, rm, dry);
  const found = await existingIssues(repo);
  const numbers = () => new Map([...found].filter(([, v]) => v.number).map(([k, v]) => [k, v.number]));
  const parentOf = new Map(rm.issues.flatMap((is) => is.subIssues.map((s) => [s.id, is])));
  const labels = (is, files = []) => [`area:${areaOf(is.id)}`, `sprint:${is.sprint}`, ...(files.some((f) => f.endsWith(SWIFT_FILE)) ? ['swift-decoding'] : [])];
  for (const sp of rm.sprints) for (const iid of sp.issues) {
    const is = rm.issues.find((i) => i.id === iid);
    await createOne(repo, found, is, { title: titleOf(is), body: issueBody(is, numbers(), titles), labels: labels(is), milestone: milestones.get(is.sprint) }, dry);
  }
  for (const sid of creationOrder(rm, subsOf)) {
    const is = parentOf.get(sid), s = is.subIssues.find((x) => x.id === sid);
    await createOne(repo, found, s, { title: titleOf(s), body: subBody(s, is, numbers(), titles, rm.reviewRule), labels: labels(is, s.files), milestone: milestones.get(is.sprint) }, dry);
  }
  if (dry) return;
  for (const is of rm.issues) {
    const parent = found.get(is.id);
    const linked = new Set((await gh(['--paginate', '--slurp', `repos/${repo}/issues/${parent.number}/sub_issues?per_page=100`])).flat().map((x) => x.id));
    for (const s of is.subIssues) {
      const child = found.get(s.id);
      if (!linked.has(child.id)) { console.log(`link ${is.id} <- ${s.id}`); await gh(['-X', 'POST', `repos/${repo}/issues/${parent.number}/sub_issues`], { sub_issue_id: child.id }); }
    }
    // Refresh the parent's checklist now that every sub-issue has a number.
    await gh(['-X', 'PATCH', `repos/${repo}/issues/${parent.number}`], { body: issueBody(is, numbers(), titles) });
  }
}

async function verify(rm) {
  const repo = rm.repo, found = await existingIssues(repo);
  const all = rm.issues.flatMap((is) => [is.id, ...is.subIssues.map((s) => s.id)]);
  const missing = all.filter((id) => !found.has(id));
  const wrongLinks = [];
  for (const is of rm.issues) {
    if (!found.has(is.id)) continue;
    const subs = (await gh(['--paginate', '--slurp', `repos/${repo}/issues/${found.get(is.id).number}/sub_issues?per_page=100`])).flat();
    const want = new Set(is.subIssues.map((s) => found.get(s.id)?.id));
    if (subs.length !== want.size || subs.some((x) => !want.has(x.id))) wrongLinks.push(is.id);
  }
  console.log(`${all.length - missing.length}/${all.length} issues on GitHub; ${rm.issues.length - wrongLinks.length}/${rm.issues.length} parents linked correctly`);
  if (missing.length) console.log(`missing: ${missing.join(' ')}`);
  if (wrongLinks.length) console.log(`wrong sub-issue links: ${wrongLinks.join(' ')}`);
  return missing.length === 0 && wrongLinks.length === 0;
}

async function main() {
  const [cmd, flag] = process.argv.slice(2);
  const rm = load();
  if (cmd === 'check') {
    const { problems } = check(rm);
    console.log(problems.length ? problems.join('\n') : 'ok');
    process.exit(problems.length ? 1 : 0);
  }
  if (cmd === 'md') { writeFileSync(join(HERE, 'direct-building.md'), markdown(rm)); console.log('wrote direct-building.md'); return; }
  if (cmd === 'create') return create(rm, flag === '--dry-run');
  if (cmd === 'verify') process.exit((await verify(rm)) ? 0 : 1);
  fail('usage: roadmap.mjs check | md | create [--dry-run] | verify');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch((e) => fail(e.message));
