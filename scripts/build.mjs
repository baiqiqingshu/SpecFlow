import {build as bundle, transform} from 'esbuild'
import {rmSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, readdirSync, existsSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const text = path => readFileSync(path, 'utf8').replace(/^\uFEFF/, '')

export async function build(out = join(root, 'dist', 'app')) {
  const {version} = JSON.parse(text(join(root, 'package.json')))
  rmSync(out, {recursive: true, force: true})
  mkdirSync(join(out, 'web'), {recursive: true})
  const common = {bundle: true, minify: true, charset: 'utf8', legalComments: 'none', logLevel: 'warning'}
  await bundle({...common, entryPoints: [join(root, 'server.mjs'), join(root, 'cli.mjs')], outdir: out, outExtension: {'.js': '.mjs'}, platform: 'node', format: 'esm', target: 'node20'})
  await bundle({...common, entryPoints: {app: join(root, 'web', 'main.mjs')}, outdir: join(out, 'web'), platform: 'browser', format: 'esm', target: 'es2022'})
  const html = text(join(root, 'web', 'index.html'))
  const linked = [...html.matchAll(/<link\s+rel="stylesheet"\s+href="([^"]+\.css)"\s*>/g)].map(m => m[1])
  const all = readdirSync(join(root, 'web')).filter(f => f.endsWith('.css'))
  const css = [...linked, ...all.filter(f => !linked.includes(f))].map(f => text(join(root, 'web', f))).join('\n')
  writeFileSync(join(out, 'web', 'app.css'), (await transform(css, {loader: 'css', minify: true, charset: 'utf8'})).code)
  writeFileSync(join(out, 'web', 'index.html'), html
    .replace(/[ \t]*<link\s+rel="stylesheet"\s+href="[^"]+\.css"\s*>\r?\n?/g, '')
    .replace(/[ \t]*<script\s+type="module"\s+src="[^"]+"\s*><\/script>\r?\n?/, '  <link rel="stylesheet" href="app.css">\n  <script type="module" src="app.js"></script>\n'))
  copyFileSync(join(root, 'web', 'favicon.svg'), join(out, 'web', 'favicon.svg'))
  for (const size of [32, 48, 64]) {
    const icon = `favicon-${size}.png`
    copyFileSync(join(root, 'web', icon), join(out, 'web', icon))
  }
  copyFileSync(join(root, 'workflows.json'), join(out, 'workflows.json'))
  copyFileSync(join(root, 'install-sf.mjs'), join(out, 'install-sf.mjs'))
  copyFileSync(join(root, 'launcher', 'service-log.mjs'), join(out, 'service-log.mjs'))
  writeFileSync(join(out, 'package.json'), JSON.stringify({name: 'specflow-app', version, private: true, type: 'module'}))
  console.log(`构建完成：${out}`)
  return out
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  build(process.argv[2] ? resolve(process.argv[2]) : undefined).catch(e => { console.error(e.message); process.exitCode = 1 })
}
