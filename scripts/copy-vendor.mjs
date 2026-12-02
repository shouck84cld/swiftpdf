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
