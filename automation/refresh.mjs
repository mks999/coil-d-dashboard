// Shared entry point for the Windows launcher, Task Scheduler and GitHub Actions.
// Pulling the two sources concurrently keeps slow logins out of the sheet refresh.
import { spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);

function run(script, args, timeout) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    if (script !== 'pull.mjs') {
      delete env.PEM_EMAIL;
      delete env.PEM_PASSWORD;
    }
    const child = spawn(process.execPath, [join(here, script), ...args], {
      env, stdio: 'inherit', windowsHide: true, timeout,
    });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0 || (script === 'build-dashboard.mjs' && code === 3)) return resolve();
      reject(Error(script === 'pull.mjs' && code === 2 ? 'Rate limited' : script + ' stopped (' + (signal || code) + ')'));
    });
  });
}

export async function refresh({
  directory = root, execute = run, keepPull = false, csvDir,
  withPostEditMe = !!(process.env.PEM_EMAIL && process.env.PEM_PASSWORD),
  warn = msg => console.warn('::warning::' + msg),
} = {}) {
  const data = join(directory, 'data');
  const sheet = join(data, 'consortium.json');
  const temp = mkdtempSync(join(tmpdir(), 'coil-d-refresh-'));
  const pull = join(temp, 'pull.json');
  try {
    const [s, p] = await Promise.allSettled([
      execute('consortium.mjs', csvDir ? [sheet, csvDir] : [sheet], 60000),
      withPostEditMe ? execute('pull.mjs', [pull], 540000) : Promise.resolve(),
    ]);
    const sheetOK = s.status === 'fulfilled';
    const pullOK = withPostEditMe && p.status === 'fulfilled';
    if (!sheetOK) warn('Using the saved progress sheet. ' + s.reason.message);
    if (!withPostEditMe) console.log('Sheet-only refresh. Keeping the last PostEditMe snapshot.');
    else if (!pullOK) warn('Using the saved PostEditMe snapshot. ' + p.reason.message);
    if (!sheetOK && !pullOK) throw Error('No source refreshed. The last dashboard is still available.');

    // --snapshot embeds the fresh sheet without changing the Patna timestamp or history.
    const args = pullOK ? [pull, join(here, 'index.template.html'), join(data, 'history'),
      join(directory, 'index.html'), join(data, 'dashboard.json'), sheet] : ['--snapshot'];
    await execute('build-dashboard.mjs', args, 30000);
    if (keepPull && pullOK) {
      const path = join(data, 'latest.json');
      copyFileSync(pull, path + '.tmp');
      renameSync(path + '.tmp', path);
    }
    return { sheetOK, pullOK };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await refresh({
      keepPull: process.argv.includes('--keep-pull'),
      withPostEditMe: !process.argv.includes('--sheet-only') && !!(process.env.PEM_EMAIL && process.env.PEM_PASSWORD),
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
