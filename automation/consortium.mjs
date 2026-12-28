// Fetch the consortium progress sheet (COIL-D_Overall_Project_Status) and turn it into data/consortium.json.
// The sheet is shared "anyone with the link", so its CSV export needs no Google login.
// Usage: node consortium.mjs <out.json> [csv-dir]
//   csv-dir  optional: read <name>.csv files from here instead of downloading (for testing)
// Exit codes: 0 ok, 1 failed (the previous consortium.json is left untouched).
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const SHEET_ID = '1WO5CF7Sp4IEceXYm4Gh61JpTOP5Gve2gPs-1Pwg9SPE';
// Tabs used. Contact, vendor and source-list tabs are deliberately not read.
export const TABS = {
  parallel: 0,              // Total-Progress-Parallel_Data: fortnightly sentence reports since Feb 2025
  annotated: 1922914556,    // Annotated-Corpora: PoS/NER sentence totals (single snapshot)
  asr: 542462017,           // ASR/TTS: recorded sentences and hours (single snapshot)
  paragraph: 1414878213,    // Paragraph-Level-Data: dated reports, 2000 paragraphs per pair
  conversation: 1149902690, // Conversation-Data: dated reports, 2000 dialogues per pair
};
export const DEADLINE = '2027-03-31';

// ---- CSV and cell parsing ---------------------------------------------------------------------
export function parseCsv(t) {
  const rows = []; let r = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++ } else q = false } else f += c }
    else if (c === '"') q = true; else if (c === ',') { r.push(f); f = '' }
    else if (c === '\n') { r.push(f); rows.push(r); r = []; f = '' } else if (c !== '\r') f += c;
  }
  r.push(f); rows.push(r);
  return rows.map(r => r.map(x => x.replace(/\s+/g, ' ').trim()));
}
// First number in a cell: "52839 (38339+14500)" → 52839, "98,500" / "1,00,000" → 98500 / 100000, "100k" → 100000
export function num(cell) {
  const m = String(cell ?? '').match(/(\d[\d,]*(?:\.\d+)?)\s*(k|l|lakh)?\b/i);
  if (!m) return null;
  const v = Number(m[1].replace(/,/g, ''));
  const unit = (m[2] || '').toLowerCase();
  return Math.round(unit === 'k' ? v * 1000 : unit ? v * 100000 : v);
}
// A sentence-count cell, in any of the forms the sheet uses:
//   "106263" · "98,500" · "52839 (38339+14500)"         → the number outside brackets (brackets hold breakdowns or word counts)
//   "Total: 55898 EDU 20605 GOV 10787 …"                 → the stated total
//   "AGRI - 5099 EDU - 9242 GOV - 9860 …"                → the sum of the domain figures
export function sentences(cell) {
  const s = String(cell ?? '').replace(/\([^)]*\)?/g, ' ');
  const total = s.match(/Total\s*[:=\-]?\s*(\d[\d,]*)/i);
  if (total) return Number(total[1].replace(/,/g, ''));
  const nums = [...s.matchAll(/(?<![A-Za-z\d.])\d[\d,]*(?![\d.]*\s*(?:%|hr|min|sec))/g)].map(m => Number(m[0].replace(/,/g, '')));
  if (!nums.length) return null;
  return nums.length === 1 ? nums[0] : nums.reduce((a, b) => a + b, 0);
}
const isDomainList = cell => {
  const s = String(cell ?? '').replace(/\([^)]*\)?/g, ' ');
  return !/Total/i.test(s) && (s.match(/(?<![A-Za-z\d.])\d[\d,]*/g) || []).length > 1;
};
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
function titleDate(cell) {
  const m = cell.match(/Dated\s+(\d{1,2})\s*(?:st|nd|rd|th)?\s+([A-Za-z]+)\s+(\d{4})/i);
  if (!m) return null;
  const mo = MONTHS.findIndex(x => x.startsWith(m[2].toLowerCase().slice(0, 3)));
  if (mo < 0) return null;
  return `${m[3]}-${String(mo + 1).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`;
}
// One name per language pair (the sheet spells some differently over time)
const ALIASES = { bangla: 'Bengali', bengali: 'Bengali', santali: 'Santhali', santhali: 'Santhali', odiya: 'Odia', oriya: 'Odia', odia: 'Odia' };
const canonPair = p => ALIASES[p.toLowerCase()] ?? p.replace(/\s*-\s*/g, '-').replace(/,$/, '');
const canonInst = i => i.replace(/\s+/g, ' ').replace(/^MIT$/i, 'MIT Manipal').replace(/^IITG$/i, 'IIT Guwahati')
  .replace(/^IIITD$/i, 'IIIT Delhi').replace(/^IITD$/i, 'IIT Delhi').replace(/^IGDTUW$/i, 'IGDTUW Delhi');

// Split a tab into dated reports. Titles sit in column A; copies placed side by side to the right are ignored.
function datedBlocks(rows) {
  const blocks = [];
  rows.forEach((r, i) => {
    const d = /Progress\s+Dated/i.test(r[0] || '') ? titleDate(r[0]) : null;
    if (d) blocks.push({ date: d, start: i + 1 });
  });
  blocks.forEach((b, k) => { b.rows = rows.slice(b.start, k + 1 < blocks.length ? blocks[k + 1].start - 1 : rows.length) });
  return blocks;
}
// Rows of one table: header row containing "Institute", then data rows until a blank gap. Left table only.
function table(rows) {
  const h = rows.findIndex(r => r.some(c => /^Institute/i.test(c)));
  if (h < 0) return null;
  let header = rows[h];
  const second = header.findIndex((c, j) => j > 0 && /^Institute/i.test(c));
  if (second > 0) header = header.slice(0, second);
  const out = []; let inst = '';
  for (const r of rows.slice(h + 1)) {
    const cells = r.slice(0, header.length);
    if (/^Institute/i.test(cells[0] || '')) break;              // a repeated table below: stop
    if (cells[0]) inst = cells[0];
    const pair = cells[1];
    if (!pair || /^total/i.test(pair) || /^total/i.test(cells[0] || '')) continue;
    out.push({ inst: canonInst(inst), pair: canonPair(pair), cells });
  }
  return { header, rows: out };
}
const col = (header, test) => header.findIndex(test);

// ---- tabs ---------------------------------------------------------------------------------------
function parseParallel(rows) {
  const reports = [];
  for (const b of datedBlocks(rows)) {
    const t = table(b.rows); if (!t) continue;
    const H = t.header;
    const cTarget = col(H, h => /(Total )?Target Sentences/i.test(h) && !/till/i.test(h));
    let cTrans = col(H, h => /Translation from Scratch/i.test(h) && !/^Total/i.test(h));
    let cValid = col(H, h => /(Reviewed & Validated|Validated Parallel)/i.test(h) && !/^Total/i.test(h));
    const cPar = col(H, h => /^Parallel Sentence/i.test(h));
    if (cTrans < 0 && cPar >= 0) cTrans = cPar;                   // early 2025: one "parallel sentences" figure
    if (cValid < 0) cValid = cTrans;
    if (cTrans < 0) cTrans = cValid;
    if (cTrans < 0) continue;
    const cInstT = col(H, h => /^Total (Translation|Parallel)/i.test(h)), cInstV = col(H, h => /^Total (Reviewed|Validated)/i.test(h));
    const seen = new Set(), pairs = [], instTotals = {};
    for (const r of t.rows) {
      if (seen.has(r.pair)) continue; seen.add(r.pair);
      if (cInstT >= 0 && r.cells[cInstT] && !instTotals[r.inst])
        instTotals[r.inst] = { translated: sentences(r.cells[cInstT]), validated: sentences(r.cells[cInstV >= 0 ? cInstV : cInstT]) };
      const target = cTarget >= 0 ? num(r.cells[cTarget]) : null;
      const read = c => {                     // value plus how it was read: '' exact, 's' summed domain list, 'x' unreadable
        const v = sentences(c);
        if (v == null) return [null, ''];
        if (v > 3 * (target || 100000)) return [null, 'x'];
        return [v, isDomainList(c) ? 's' : ''];
      };
      const [translated, qt] = read(r.cells[cTrans]), [validated, qv] = read(r.cells[cValid]);
      if (translated == null && validated == null && !qt && !qv) continue;
      const p = { inst: r.inst, pair: r.pair, target, translated, validated };
      if (qt || qv) p.q = (qt || '-') + (qv || '-');
      pairs.push(p);
    }
    if (pairs.length) reports.push({ date: b.date, pairs, instTotals });
  }
  // newest first; when the same date appears twice keep the first (upper) one
  const byDate = new Map(); for (const r of reports) if (!byDate.has(r.date)) byDate.set(r.date, r);
  const out = [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  // fill missing targets from the nearest report that has them (newest first)
  const latestTarget = new Map();
  for (const r of out) for (const p of r.pairs) if (p.target && !latestTarget.has(p.pair)) latestTarget.set(p.pair, p.target);
  for (const r of out) for (const p of r.pairs) if (!p.target) p.target = latestTarget.get(p.pair) ?? null;
  return out;
}
function parseSnapshot(rows, valueCols) {
  const t = table(rows); if (!t) return [];
  const idx = Object.fromEntries(Object.entries(valueCols).map(([k, test]) => [k, col(t.header, test)]));
  return t.rows.map(r => {
    const o = { inst: r.inst, pair: r.pair };
    for (const [k, j] of Object.entries(idx)) o[k] = j >= 0 ? (r.cells[j] || '') : '';
    return o;
  });
}
function parseDatedDeliverable(rows) {
  const b = datedBlocks(rows).sort((a, b) => b.date.localeCompare(a.date))[0];
  // Conversation-Data's newest table has no dated title; it sits above the first dated one
  const firstTitle = rows.findIndex(r => /Progress\s+Dated/i.test(r[0] || ''));
  const topTable = firstTitle > 0 ? table(rows.slice(0, firstTitle)) : null;
  const t = topTable ?? (b && table(b.rows));
  if (!t) return { date: null, rows: [] };
  const H = t.header;
  const c = { target: col(H, h => /Target/i.test(h)), trans: col(H, h => /^Total Translation/i.test(h)), transPair: col(H, h => /^Translation from Scratch/i.test(h)),
    valid: col(H, h => /^Total Reviewed/i.test(h)), validPair: col(H, h => /^Reviewed & Validated/i.test(h)) };
  return {
    date: topTable ? null : b.date,
    rows: t.rows.map(r => ({ inst: r.inst, pair: r.pair, target: num(r.cells[c.target]),
      translated: r.cells[c.transPair] || '', validated: r.cells[c.validPair] || '' })),
  };
}

export function buildConsortium(csvs) {
  const parallel = parseParallel(parseCsv(csvs.parallel));
  if (!parallel.length) throw new Error('No dated reports found in Total-Progress-Parallel_Data');
  const annotated = parseSnapshot(parseCsv(csvs.annotated), { total: h => /^TOTAL$/i.test(h) });
  const asr = parseSnapshot(parseCsv(csvs.asr), { sentences: h => /Total Sentences/i.test(h), hours: h => /Total Hours/i.test(h) });
  return {
    source: { sheetId: SHEET_ID, title: 'COIL-D_Overall_Project_Status' },
    deadline: DEADLINE,
    reports: parallel,
    annotated, asr,
    paragraph: parseDatedDeliverable(parseCsv(csvs.paragraph)),
    conversation: parseDatedDeliverable(parseCsv(csvs.conversation)),
  };
}

async function download(gid) {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/export?format=csv&gid=${gid}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const r = await fetch(url, { redirect: 'follow' });
      const type = r.headers.get('content-type') || '';
      if (r.ok && type.includes('text/csv')) return await r.text();
      throw new Error(`HTTP ${r.status} (${type.split(';')[0]}); the sheet may no longer be shared by link`);
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise(res => setTimeout(res, 5000 * attempt));
    }
  }
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/').replace(/^\//, '')}` || process.argv[1]?.endsWith('consortium.mjs')) {
  const [, , outFile, csvDir] = process.argv;
  try {
    const csvs = {};
    for (const [name, gid] of Object.entries(TABS))
      csvs[name] = csvDir ? readFileSync(join(csvDir, `${name}.csv`), 'utf8') : await download(gid);
    const built = buildConsortium(csvs);
    const r = built.reports[0];
    const sum = k => r.pairs.reduce((a, p) => a + (p[k] || 0), 0);
    const summary = `${built.reports.length} reports, latest ${r.date} (${r.pairs.length} pairs, translated ${sum('translated')}, validated ${sum('validated')})`;
    // Rewrite only when the sheet's content changed, so hourly runs don't create empty commits.
    // fetchedAt therefore records when a change was last picked up.
    let old = null; try { old = JSON.parse(readFileSync(outFile, 'utf8')) } catch {}
    if (old && JSON.stringify({ ...old, fetchedAt: 0 }) === JSON.stringify({ fetchedAt: 0, ...built })) {
      console.log(`Consortium sheet unchanged: ${summary}`);
    } else {
      const tmp = outFile + '.tmp';
      writeFileSync(tmp, JSON.stringify({ fetchedAt: new Date().toISOString(), ...built }));
      renameSync(tmp, outFile);
      console.log(`Wrote ${outFile}: ${summary}`);
    }
  } catch (e) {
    console.error('Consortium sheet update failed: ' + e.message + (existsSync(outFile) ? ' (kept the previous data)' : ''));
    process.exit(1);
  }
}
