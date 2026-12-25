// Copies what the app needs to run into a directory, ready for publish_artifact.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function stage(dest) {
  if (fs.existsSync(dest) && fs.readdirSync(dest).length) throw new Error(`${dest} is not empty`);
  for (const f of ['artifact.json', 'package.json', 'package-lock.json', 'server.js', 'src', 'public', 'docs']) fs.cpSync(path.join(ROOT, f), path.join(dest, f), { recursive: true });
  return dest;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) { console.error('usage: npm run stage -- <empty directory>'); process.exit(1); }
  console.log(stage(path.resolve(process.argv[2])));
}
