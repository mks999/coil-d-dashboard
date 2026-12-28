// Rate-limit-safe PostEditMe pull for the COIL-D dashboard.
// The same code runs in the browser (signed-in tab) and in Node (automation/pull.mjs), so every pull
// follows one process.
//
// PostEditMe's /api/v2/stats/* endpoints allow 120 requests per 15 minutes (RateLimit-Policy: 120;w=900).
// Project and file lists did not report a limit in the 23 Dec check. Retrying while blocked extends the
// block, so this routine:
//   1. uses only 1 stats request per workspace (people list for names): 4 per pull, not 2 per project
//      (/stats/assignments needs a projectId; stage counts are computed from the file list instead of
//      /stats/project-workflow)
//   2. total per pull: 4 project lists + 1 file list per project + 4 people lists (about 47 requests)
//   3. reads RateLimit-Remaining whenever a reply carries it and stops if fewer than minBudget remain
//   4. spaces requests out (default 1.5 s apart)
//   5. stops at the first 429 and reports Retry-After; it never retries into the limit
// Stage counts are computed from each file's workflow, which matched PostEditMe's own
// per-project counts for all 37 projects in the 22 Dec check.
//
// Output (compact, no email addresses):
//   { at, requests, budgetLeft, names:[...], ws:[[lang,[[projectId,name,[pe,r1,r2,complete,total],[file rows]]...]]...] }
//   file row "stage|postEditorIdx|postSubmitted(MM-DD)|r1ReviewerIdx|r1Approved(MM-DD)|currentOwnerIdx|inProgressDate(MM-DD)"
//   stage: 0 post-edit, 1 review 1, 2 review 2, 3 complete; -1 = none

const PEM_WORKSPACES = {
  AGENT_COILD_TRANS_HIN_BAN: 'Bangla',
  AGENT_COILD_TRANS_HIN_MAI: 'Maithili',
  AGENT_COILD_TRANS_HIN_SAT: 'Santali',
  AGENT_COILD_TRANS_HIN_ODI: 'Odia',
};

async function pemPull({ get, sleep, gapMs = 1500, minBudget = 20, orgSlug = 'coild', workspaces = PEM_WORKSPACES, log = () => {} }) {
  let requests = 0, remaining = null;
  const limited = new Set();                                   // endpoints that report the rate limit
  class RateLimited extends Error {}
  async function call(path) {
    if (requests > 0) await sleep(gapMs);
    requests++;
    const { status, body, headers } = await get(path);
    const rem = headers['ratelimit-remaining'];
    if (rem != null) {
      remaining = Number(rem);
      limited.add(path.split('?')[0].replace(/\/projects\/[^/]+\//, '/projects/:id/'));
      if (remaining < minBudget) throw new RateLimited(`Only ${remaining} rate-limited requests left in this window (keeping ${minBudget} spare). Try the next run.`);
    }
    if (status === 429) throw new RateLimited(`Rate limited after ${requests} requests; retry after ${headers['retry-after'] || '?'} s`);
    if (status !== 200) throw new Error(`${status} ${body?.error || ''} for ${path}`);
    return body;
  }
  const q = o => Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const STAGE = { post_edit: 0, review: 1, review2: 2 };
  const KEY = ['post_edit', 'review', 'review2'];
  const md = s => (s ? String(s).slice(5, 10) : 0);

  // Step 1: project lists
  const lists = {};
  for (const ws of Object.keys(workspaces)) {
    lists[ws] = (await call(`/api/v2/projects?${q({ agent: ws, orgSlug })}`)).projects || [];
  }
  const projectCount = Object.values(lists).reduce((a, l) => a + l.length, 0);
  log(`${projectCount} projects; ${projectCount + Object.keys(workspaces).length} more requests planned`);

  const names = [], ni = n => { if (!n) return -1; let i = names.indexOf(n); if (i < 0) { names.push(n); i = names.length - 1; } return i; };
  const out = { at: new Date().toISOString(), names, ws: [] };

  for (const [ws, lang] of Object.entries(workspaces)) {
    // Step 2: one people list per workspace -> email -> display name
    // (/stats/assignments needs a projectId, so it would cost one request per project)
    const emailToName = {};
    let page = 1, pageCount = 1;
    do {
      const a = await call(`/api/v2/stats/workspace-users?${q({ agent: ws, page, limit: 500 })}`);
      for (const u of a.users || []) if (u.userId && u.userName) emailToName[String(u.userId).toLowerCase()] = u.userName;
      pageCount = a.pagination?.pageCount || 1;
      page++;
    } while (page <= pageCount);

    // Step 3: one file list per project (each file carries its full workflow)
    const projects = [];
    for (const p of lists[ws]) {
      const tk = await call(`/api/v2/projects/${encodeURIComponent(p.projectId)}/tasks?${q({ agent: ws, stage: 'post_edit' })}`);
      for (const t of tk.tasks || []) {
        const u = t.assignment?.assignee;
        if (u?.userId && u.userName) emailToName[String(u.userId).toLowerCase()] ??= u.userName;
      }
      const nm = e => (e ? (emailToName[String(e).toLowerCase()] || 'Unidentified contributor') : null);
      const counts = [0, 0, 0, 0, 0];
      const rows = (tk.tasks || []).map(t => {
        const wf = t.workflow || {}, st = wf.stages || {};
        const stage = wf.fileComplete ? 3 : (STAGE[wf.currentStage] ?? -1);
        const cur = stage >= 0 && stage <= 2 ? st[KEY[stage]] : null;
        const owner = cur?.assignee || null;
        const pe = st.post_edit, r1 = st.review;
        const peDone = pe?.status === 'submitted' || pe?.status === 'approved';
        const r1Done = (r1?.status === 'approved' || r1?.status === 'submitted') && r1?.approvedAt;
        const assigned = stage >= 0 && (!!owner || peDone || stage === 3);
        counts[4]++;
        if (assigned) counts[stage]++;                          // unassigned files stay out of the stage counts
        return [
          assigned ? stage : -1,
          ni(peDone ? nm(pe.assignee) : null), md(peDone ? pe.submittedAt : null),
          ni(r1Done ? nm(r1.assignee) : null), md(r1Done ? r1.approvedAt : null),
          ni(nm(owner)), cur?.status === 'in_progress' ? md(t.assignment?.lastEditedAt) : 0,
        ].join('|');
      });
      projects.push([p.projectId, p.name, counts, rows]);
    }
    out.ws.push([lang, projects]);
    log(`${lang}: ${projects.length} projects`);
  }
  out.requests = requests;
  out.budgetLeft = remaining;
  out.rateLimitedEndpoints = [...limited];
  return out;
}

if (typeof module !== 'undefined') module.exports = { pemPull, PEM_WORKSPACES };
else globalThis.pemPull = pemPull;
