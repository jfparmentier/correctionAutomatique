// Development helper only. The application itself needs neither Node nor a server.
// Usage: node scripts/prepare-pdfjs.mjs /path/to/pdfjs-dist
import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = process.argv[2];
if (!source) throw new Error('Indiquer le chemin du paquet pdfjs-dist 5.6.205.');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const metadata = JSON.parse(await readFile(resolve(source, 'package.json'), 'utf8'));
if (metadata.version !== '5.6.205') throw new Error('Adaptation vérifiée pour PDF.js 5.6.205 uniquement.');
await mkdir(resolve(root, 'vendor'), { recursive: true });
for (const name of ['pdf', 'pdf.worker']) {
  let code = await readFile(resolve(source, 'legacy/build', `${name}.mjs`), 'utf8');
  // These upstream bundles already expose pdfjsLib / pdfjsWorker on globalThis.
  // A classic-script wrapper avoids ESM and Worker file:// restrictions. Parsing
  // and rendering stay local, using PDF.js's built-in main-thread worker mode.
  const exports = code.match(/^export \{[^\n]+\};$/gm);
  if (exports?.length !== 1 || !code.includes('globalThis.pdfjs')) {
    throw new Error(`Structure inattendue du bundle ${name}.`);
  }
  code = code.replace(/^export \{[^\n]+\};$/m, '')
    .replaceAll('import.meta.url', '__pdfjsSourceURL')
    .replace(/^\/\/# sourceMappingURL=.*$/gm, '');
  const header = `// PDF.js ${metadata.version} — adaptation locale, voir vendor/README.md.\n`;
  await writeFile(resolve(root, 'vendor', `${name}.local.js`),
    `${header}(function () {\n'use strict';\nconst __pdfjsSourceURL = document.currentScript.src;\n${code}\n})();\n`);
}
await copyFile(resolve(source, 'LICENSE'), resolve(root, 'vendor', 'LICENSE.pdfjs'));
console.log(`PDF.js ${metadata.version} préparé pour une ouverture directe.`);
