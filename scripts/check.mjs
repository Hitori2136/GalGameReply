import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
async function files(dir) {
  const result = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = resolve(dir, entry.name);
    if (entry.isDirectory()) result.push(...await files(path)); else if (/\.[cm]?js$/.test(entry.name)) result.push(path);
  }
  return result;
}
let checked = 0;
for (const folder of ['src', 'scripts', 'test', 'preview']) {
  let entries; try { entries = await files(resolve(root, folder)); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
  for (const path of entries) { const result = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8', windowsHide: true }); if (result.status !== 0) throw new Error(result.stderr || `Syntax error in ${path}`); checked++; }
}
const manifest = JSON.parse(await readFile(resolve(root, 'clover.json'), 'utf8'));
const pkg = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
if (manifest.name !== 'GalGameReply' || manifest.version !== pkg.version || manifest.type !== 'js' || manifest.format !== 'esm') throw new Error('Invalid plugin manifest');
if (manifest.author !== pkg.author) throw new Error('Plugin author metadata is inconsistent');
for (const field of ['entry', 'rendererEntry', ...(manifest.logo ? ['logo'] : [])]) {
  if (!manifest[field] || manifest[field].includes('..')) throw new Error(`Invalid ${field}`);
  await readFile(resolve(root, manifest[field]));
}
console.log(`Checked ${checked} JavaScript files and CloverNT manifest`);
