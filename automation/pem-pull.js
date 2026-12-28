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
//   2. reuse the 4 IIT Patna file lists for Consortium and skip people lookups for other agents
//   3. reads RateLimit-Remaining whenever a reply carries it and stops if fewer than minBudget remain
//   4. space request starts out, with only one request in flight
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

async function pemPull({ get, sleep, gapMs = 1500, minBudget = 20, orgSlug = 'coild', workspaces = PEM_WORKSPACES, consortiumKeys = [], log = () => {} }) {
  let requests = 0, remaining = null;
  let lastStart = 0;
  const limited = new Set();                                   // endpoints that report the rate limit
  class RateLimited extends Error {}
  async function call(path) {
    const delay = lastStart + gapMs - Date.now();
    if (requests > 0 && delay > 0) await sleep(delay);
    lastStart = Date.now();
    requests++;
    const { status, body, headers } = await get(path);
    if (status === 429) throw new RateLimited(`Rate limited after ${requests} requests; retry after ${headers['retry-after'] || '?'} s`);
    const rem = headers['ratelimit-remaining'];
    if (rem != null) {
      remaining = Number(rem);
      limited.add(path.split('?')[0].replace(/\/projects\/[^/]+\//, '/projects/:id/'));
      if (remaining < minBudget) throw new RateLimited(`Only ${remaining} rate-limited requests left in this window (keeping ${minBudget} spare). Try the next run.`);
    }
    if (status !== 200) throw new Error(`PostEditMe HTTP ${status}`);
    return body;
  }
  const q = o => Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  const STAGE = { post_edit: 0, review: 1, review2: 2 };
  const KEY = ['post_edit', 'review', 'review2'];
  const md = s => (s ? String(s).slice(5, 10) : 0);

  async function list(path, key) {
    const rows = [];
    let page = 1, pages = 1;
    do {
      const result = await call(path + (page === 1 ? '' : '&page=' + page));
      if (!Array.isArray(result?.[key])) throw Error('Missing ' + key + ' list');
      rows.push(...result[key]);
      pages = Number(result.pagination?.pageCount || 1);
      if (!Number.isSafeInteger(pages) || pages < 1 || (result.pagination?.page != null && Number(result.pagination.page) !== page))
        throw Error('Invalid ' + key + ' pagination');
      page++;
    } while (page <= pages);
    return rows;
  }
  const consortium = {};

  const names = [], ni = n => { if (!n) return -1; let i = names.indexOf(n); if (i < 0) { names.push(n); i = names.length - 1; } return i; };
  const out = { at: new Date().toISOString(), names, ws: [] };

  async function readWorkspace(ws, lang) {
    const listProjects = await list(`/api/v2/projects?${q({ agent: ws, orgSlug })}`, 'projects');
    if (!listProjects.length || new Set(listProjects.map(p => p.projectId)).size !== listProjects.length)
      throw Error('Empty or duplicate project list in ' + ws);
    consortium[ws] = [];
    // Contributor detail is used exclusively by the four IIT Patna translation workspaces.
    // (/stats/assignments needs a projectId, so it would cost one request per project)
    const emailToName = {};
    let page = 1, pageCount = 1;
    while (lang && page <= pageCount) {
      const a = await call(`/api/v2/stats/workspace-users?${q({ agent: ws, page, limit: 500 })}`);
      for (const u of a.users || []) if (u.userId && u.userName) emailToName[String(u.userId).toLowerCase()] = u.userName;
      pageCount = a.pagination?.pageCount || 1;
      page++;
    }

    // Step 3: one file list per project (each file carries its full workflow)
    const projects = [];
    for (const p of listProjects) {
      if (!p.projectId || !p.name?.trim()) throw Error('Invalid project in ' + ws);
      const tasks = await list(`/api/v2/projects/${encodeURIComponent(p.projectId)}/tasks?${q({ agent: ws, stage: 'post_edit' })}`, 'tasks');
      if (lang) for (const t of tasks) {
        const u = t.assignment?.assignee;
        if (u?.userId && u.userName) emailToName[String(u.userId).toLowerCase()] ??= u.userName;
      }
      const nm = e => (e ? (emailToName[String(e).toLowerCase()] || 'Unidentified contributor') : null);
      const counts = [0, 0, 0, 0, 0];
      const rows = [];
      for (const t of tasks) {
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
        if (!lang) continue;
        rows.push([
          assigned ? stage : -1,
          ni(peDone ? nm(pe.assignee) : null), md(peDone ? pe.submittedAt : null),
          ni(r1Done ? nm(r1.assignee) : null), md(r1Done ? r1.approvedAt : null),
          ni(nm(owner)), cur?.status === 'in_progress' ? md(t.assignment?.lastEditedAt) : 0,
        ].join('|'));
      }
      const [pe, r1, r2, done, total] = counts;
      consortium[ws].push([p.name, pe, r1, r2, done, total - pe - r1 - r2 - done]);
      if (lang) projects.push([p.projectId, p.name, counts, rows]);
    }
    if (lang) out.ws.push([lang, projects]);
    log(`${lang || ws}: ${listProjects.length} projects`);
  }

  for (const [ws, lang] of Object.entries(workspaces)) await readWorkspace(ws, lang);
  // Never substitute a partial set of workspaces for a full consortium snapshot.
  // An unavailable extra workspace must not prevent Patna from updating.
  if (consortiumKeys.length) {
    try {
      for (const key of consortiumKeys) if (!consortium[key]) await readWorkspace(key, null);
      out.consortium = consortium;
    } catch (error) {
      if (error instanceof RateLimited) throw error;
      log('::warning::Keeping the last complete Consortium file counts. ' + error.message);
    }
  }
  out.requests = requests;
  out.budgetLeft = remaining;
  out.rateLimitedEndpoints = [...limited];
  return out;
}

if (typeof module !== 'undefined') module.exports = { pemPull, PEM_WORKSPACES };
else globalThis.pemPull = pemPull;
