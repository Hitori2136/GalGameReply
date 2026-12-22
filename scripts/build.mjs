import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { resolve, relative, sep } from 'node:path';
import { deflateRawSync } from 'node:zlib';

const root = resolve(import.meta.dirname, '..'), output = resolve(root, 'dist', 'GalGameReply');
if (relative(root, output).split(sep).join('/') !== 'dist/GalGameReply') throw new Error('Build target escaped workspace');
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
// Development references and validation notes stay in the workspace.
for (const item of ['src', 'clover.json', 'README.md', 'LICENSE']) await cp(resolve(root, item), resolve(output, item), { recursive: true });
function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1)); }
  return (crc ^ 0xffffffff) >>> 0;
}
async function walk(dir) {
  const result = [];
  for (const item of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = resolve(dir, item.name); if (item.isDirectory()) result.push(...await walk(path)); else result.push(path);
  }
  return result;
}
const locals = [], central = []; let offset = 0;
for (const file of await walk(output)) {
  const name = Buffer.from(`GalGameReply/${relative(output, file).split(sep).join('/')}`), data = await readFile(file), compressed = deflateRawSync(data), crc = crc32(data);
  const local = Buffer.alloc(30), directory = Buffer.alloc(46);
  local.writeUInt32LE(0x04034b50); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6); local.writeUInt16LE(8, 8); local.writeUInt16LE(0x21, 12);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(compressed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
  directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE(20, 4); directory.writeUInt16LE(20, 6); directory.writeUInt16LE(0x800, 8); directory.writeUInt16LE(8, 10); directory.writeUInt16LE(0x21, 14);
  directory.writeUInt32LE(crc, 16); directory.writeUInt32LE(compressed.length, 20); directory.writeUInt32LE(data.length, 24); directory.writeUInt16LE(name.length, 28); directory.writeUInt32LE(offset, 42);
  locals.push(local, name, compressed); central.push(directory, name); offset += local.length + name.length + compressed.length;
}
const directory = Buffer.concat(central), end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
const archive = Buffer.concat([...locals, directory, end]), version = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8')).version;
await mkdir(resolve(root, 'artifacts'), { recursive: true });
const name = `GalGameReply-${version}.zip`;
await writeFile(resolve(root, 'artifacts', name), archive);
console.log(`Built dist/GalGameReply and artifacts/${name} (${archive.length} bytes)`);
