// Development only. Runtime needs no Node, server, CDN or model download.
// npm install --prefix /tmp/copies-paddle-build --ignore-scripts \
//   @paddleocr/paddleocr-js@0.4.2 onnxruntime-web@1.31.1 esbuild@0.27.2
// Download the two official *_onnx_infer.tar archives into that directory as
// PP-OCRv6_small_det.tar and PP-OCRv6_small_rec.tar, then run:
// node scripts/prepare-paddle.mjs /tmp/copies-paddle-build
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { craftInvokerFunction, __emval_get_method_caller } from './opencv-csp.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = resolve(process.argv[2] || '/tmp/copies-paddle-build');
const modules = resolve(source, 'node_modules');
const { build } = await import(pathToFileURL(resolve(modules, 'esbuild/lib/main.js')).href);
const pins = { '@paddleocr/paddleocr-js': '0.4.2', 'onnxruntime-web': '1.31.1', '@techstark/opencv-js': '4.10.0-release.1', 'js-yaml': '4.3.2', 'clipper-lib': '6.4.2', esbuild: '0.27.2' };
for (const [name, version] of Object.entries(pins)) {
  const pkg = JSON.parse(await readFile(resolve(modules, name, 'package.json'), 'utf8'));
  if (pkg.version !== version) throw new Error(`Version attendue : ${name}@${version}.`);
}
const files = { wasm: resolve(modules, 'onnxruntime-web/dist/ort-wasm-simd-threaded.wasm'), det: resolve(source, 'PP-OCRv6_small_det.tar'), rec: resolve(source, 'PP-OCRv6_small_rec.tar') };
const assets = {}, hashes = {};
for (const [key, file] of Object.entries(files)) {
  const bytes = await readFile(file);
  assets[key] = bytes.toString('base64');
  hashes[key] = { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}
const result = await build({
  entryPoints: [resolve(root, 'scripts/paddle-worker.mjs')], bundle: true,
  format: 'iife', platform: 'browser', target: 'chrome120', minify: true,
  legalComments: 'eof', write: false, nodePaths: [modules],
  external: ['fs', 'path'], // Unreachable OpenCV Node-only branches.
  // WASM-only bundle includes its Emscripten factory; no dynamic module fetch.
  alias: { 'onnxruntime-web': resolve(modules, 'onnxruntime-web/dist/ort.wasm.bundle.min.mjs') },
  plugins: [{ name: 'local-assets', setup(build) {
    build.onResolve({ filter: /^copies-paddle-assets$/ }, () => ({ path: 'assets', namespace: 'copies' }));
    build.onLoad({ filter: /.*/, namespace: 'copies' }, () => ({ contents: `export default ${JSON.stringify(assets)};`, loader: 'js' }));
    build.onLoad({ filter: /@techstark\/opencv-js\/dist\/opencv\.js$/ }, async ({ path }) => {
      let contents = await readFile(path, 'utf8');
      if ((contents.match(/new Function\(/g) || []).length !== 2) throw new Error('Structure OpenCV inattendue.');
      // Emscripten uses four dynamically generated forwarding functions. Plain
      // closures preserve their names/arity without granting unsafe-eval to the
      // app or Worker. All WASM and image-processing code stays unchanged.
      contents = contents.replace(/function createNamedFunction\(name,body\)\{.*?\}function extendError/, 'function createNamedFunction(name,body){var forward=function(){return body.apply(this,arguments)};Object.defineProperty(forward,"name",{value:makeLegalFunctionName(name)});return forward}function extendError');
      contents = contents.replace(/function makeDynCaller\(dynCall\)\{.*?\}var fp;/, 'function makeDynCaller(dynCall){var forward=function(){return dynCall.apply(null,[rawFunction].concat(Array.prototype.slice.call(arguments,0,signature.length-1)))};Object.defineProperty(forward,"name",{value:"dynCall_"+signature+"_"+rawFunction});Object.defineProperty(forward,"length",{value:signature.length-1});return forward}var fp;');
      contents = contents.replace(/function craftInvokerFunction\(.*?function heap32VectorToArray/, () => craftInvokerFunction.toString() + 'function heap32VectorToArray');
      contents = contents.replace(/function __emval_get_method_caller\(.*?function __emval_get_property/, () => __emval_get_method_caller.toString() + 'function __emval_get_property');
      if (contents.includes('new Function(') || contents.includes('new_(Function,')) throw new Error('Adaptation CSP OpenCV incomplète.');
      return { contents, loader: 'js', resolveDir: dirname(path) };
    });
  } }]
});
await mkdir(resolve(root, 'vendor'), { recursive: true });
await writeFile(resolve(root, 'vendor/paddle.local.js'), `// PaddleOCR 0.4.2, PP-OCRv6 small; offline bundle. See vendor/README.md.\nwindow.CopiesPaddleWorkerSource = ${JSON.stringify(result.outputFiles[0].text)};\n`);
await writeFile(resolve(root, 'vendor/paddle-manifest.json'), JSON.stringify({ packages: pins, assets: hashes }, null, 2) + '\n');
console.log(`PaddleOCR local préparé (${Math.round(result.outputFiles[0].text.length / 1024 / 1024)} Mo).`);
