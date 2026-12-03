import fs from 'node:fs';
import path from 'node:path';

const vendorDir = path.resolve('dist/vendor');
fs.mkdirSync(vendorDir, { recursive: true });

const files = [
  ['node_modules/pdfjs-dist/build/pdf.min.js', 'pdf.min.js'],
  ['node_modules/pdfjs-dist/build/pdf.worker.min.js', 'pdf.worker.min.js'],
  ['node_modules/pdf-lib/dist/pdf-lib.min.js', 'pdf-lib.min.js'],
  ['node_modules/mammoth/mammoth.browser.min.js', 'mammoth.browser.min.js'],
  ['node_modules/lucide/dist/umd/lucide.min.js', 'lucide.min.js'],
];

for (const [src, dest] of files) {
  const srcPath = path.resolve(src);
  if (!fs.existsSync(srcPath)) {
    throw new Error('Missing vendor file: ' + srcPath);
  }
  fs.copyFileSync(srcPath, path.join(vendorDir, dest));
  console.log('Bundled vendor/' + dest);
}

// Bundle Tailwind Play runtime locally so the desktop app works 100% offline
const twDest = path.join(vendorDir, 'tailwind.min.js');
if (!fs.existsSync(twDest)) {
  const res = await fetch('https://cdn.tailwindcss.com');
  if (!res.ok) {
    throw new Error('Failed to fetch Tailwind runtime: ' + res.status);
  }
  fs.writeFileSync(twDest, await res.text(), 'utf8');
  console.log('Bundled vendor/tailwind.min.js');
}
