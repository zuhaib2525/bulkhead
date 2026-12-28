// Puts the page, its scripts and the Python files of the kernel into docs/index.html.

import { readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';

const { outputFiles } = await build({
  entryPoints: ['main.js'],
  bundle: true,
  minify: true,
  write: false,
  format: 'esm',
  target: 'es2022',
  loader: { '.py': 'text' },
  legalComments: 'none',
});

const font = (family, file, weight) => {
  const data = readFileSync(`node_modules/${file}`).toString('base64');
  return `@font-face { font-family: ${family}; font-weight: ${weight}; src: url(data:font/woff2;base64,${data}) format('woff2'); }`;
};
const fonts = [
  font('Gloock', '@fontsource/gloock/files/gloock-latin-400-normal.woff2', 400),
  font("'Instrument Sans Variable'", '@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2', '400 700'),
].join('\n');

const page = readFileSync('index.html', 'utf8')
  .replace('/*FONTS*/', () => fonts)
  .replace('/*SCRIPT*/', () => outputFiles[0].text.replaceAll('</script', '<\\/script').replaceAll('</head>', '<\\/head>'));
writeFileSync('../docs/index.html', page);
console.log(`docs/index.html, ${Math.round(page.length / 1024)} KB`);
