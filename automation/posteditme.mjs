// The consortium sheet assigns 20 language pairs to institutes. Transcription
// agents use institute codes. Keep other agents separate until ownership is known.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const schools = [
  ['IIT Patna', 'IITP', { MAI: 'Maithili', SAT: 'Santhali', ODI: 'Odia', BAN: 'Bengali' }],
  ['IIT Delhi', 'IITD', { KAS: 'Kashmiri', GUJ: 'Gujarati', MAR: 'Marathi', TEL: 'Telugu' }],
  ['IIIT Delhi', 'IIITD', { GOM: 'Konkani', SND: 'Sindhi', URD: 'Urdu' }],
  ['IGDTUW Delhi', 'IGDTUWD', { DOI: 'Dogri', PAN: 'Punjabi' }],
  ['IIT Guwahati', 'IITG', { ASM: 'Assamese', MNI: 'Manipuri', NPI: 'Nepali', BRX: 'Bodo' }],
  ['MIT Manipal', 'MITM', { TEL: 'Telugu', MAL: 'Malayalam', KAN: 'Kannada' }],
];
export const workspaces = {};
for (const [inst, code, pairs] of schools) {
  const tamil = code === 'MITM';
  for (const [target, language] of Object.entries(pairs)) {
    const key = 'AGENT_COILD_TRANS_' + (tamil ? 'TAM_' : 'HIN_') + target;
    workspaces[key] = { inst, label: (tamil ? 'Tamil' : 'Hindi') + ' → ' + language, kind: 'Language pairs' };
  }
  workspaces['COILD_TRANSCRIPT_' + code] = { inst, label: 'Transcription', kind: 'Transcription' };
}
for (const [key, label] of Object.entries({
  AGENT_COILD_TRANS_HIN_BHO: 'Hindi → Bhojpuri',
  AGENT_COILD_TRANS_TAM_TAM: 'Tamil → Tamil',
  HIN_POS_NER: 'Hindi POS / NER',
  AGENT_COILD_VALID_HIN: 'Hindi validation',
})) workspaces[key] = { inst: '', label, kind: 'Other workspaces' };

// Public rows contain only the project title and mutually exclusive file counts.
// A project with no files and two distinct projects with the same title are valid.
export function normalizeProjects(input) {
  const projects = {};
  for (const key of Object.keys(workspaces)) {
    if (!Array.isArray(input?.[key]) || !input[key].length) throw Error('Missing workspace data for ' + key);
    projects[key] = input[key].map(row => {
      if (!Array.isArray(row) || row.length !== 6 || typeof row[0] !== 'string' ||
          !row[0].trim() || !row.slice(1).every(n => Number.isSafeInteger(n) && n >= 0))
        throw Error('Invalid project counts for ' + key);
      const name = /@|https?:\/\/|\d{10,}/i.test(row[0]) ? 'Private project' : row[0].trim();
      return [name, ...row.slice(1)];
    }).sort((a,b) => a[0].localeCompare(b[0], 'en') || a.slice(1).join().localeCompare(b.slice(1).join()));
  }
  return projects;
}

// This file travels with the other snapshots and is excluded from dated Patna trends.
// An older local pull, an offline rebuild or a partial refresh must never replace it.
export function fileProgress(historyDir, pull) {
  const path = join(historyDir, 'posteditme.json');
  let saved = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
  if (saved) {
    if (!Number.isFinite(Date.parse(saved.asOf))) throw Error('Invalid PostEditMe snapshot date');
    saved.projects = normalizeProjects(saved.projects);
  }
  if (pull?.consortium && (!saved || Date.parse(pull.at) > Date.parse(saved.asOf))) {
    const projects = normalizeProjects(pull.consortium);
    if (JSON.stringify(saved?.projects) !== JSON.stringify(projects)) {
      saved = { asOf: new Date(pull.at).toISOString(), projects };
      writeFileSync(path + '.tmp', JSON.stringify(saved) + '\n');
      renameSync(path + '.tmp', path);
    }
  }
  if (!saved) return null;
  return { asOf: saved.asOf, workspaces: Object.entries(workspaces).map(([key, meta]) =>
    ({ ...meta, projects: saved.projects[key] })) };
}
