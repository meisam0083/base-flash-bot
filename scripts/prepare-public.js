import { mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';

const root = process.cwd();
const output = path.join(root, 'public');
const assets = [
  'index.html',
  'styles.css',
  'app.js',
  'sw.js',
  'manifest.webmanifest',
  'icon.svg'
];

await mkdir(output, { recursive: true });
for (const asset of assets) {
  await copyFile(path.join(root, asset), path.join(output, asset));
}
console.log('Prepared static frontend in public/.');
