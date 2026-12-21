// src/index.html の /*APP*/ に、src/js/main.js（three・FBXLoader・mp4-muxer 込み）を一本にまとめて入れ、直下の index.html に書き出す
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const r = await build({
  entryPoints: [join(root, 'src/js/main.js')],
  bundle: true, format: 'esm', minify: true, write: false, target: 'es2020',
  legalComments: 'none', logLevel: 'warning',
  loader: { '.jpg': 'dataurl', '.fbx': 'binary' },   // perch.fbx：N の木（src/model）   // とまり木の木の皮・葉（羽結びのもの。src/tex）
});
const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const html = readFileSync(join(root, 'src/index.html'), 'utf8');
if (!html.includes('/*APP*/')) throw new Error('src/index.html に /*APP*/ が無い');
const out = html.replace('/*APP*/', () => js);
writeFileSync(join(root, 'index.html'), out);
console.log(`index.html ${(out.length / 1024).toFixed(0)} KB`);
