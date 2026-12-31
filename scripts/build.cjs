const webpack = require('webpack');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { name, version, dependencies } = require('../package.json');
const deps = {
  '@jupyterlab/docregistry': '^4.0.0',
  '@lumino/widgets': '^2.0.0',
  '@jupyterlab/notebook': '^4.0.0',
  '@jupyterlab/services': '^7.0.0',
  '@jupyterlab/ui-components': '^4.0.0'
};

const shared = Object.fromEntries(
  Object.keys(deps).map((key) => [key, { singleton: true, requiredVersion: false, import: false }])
);
const config = {
  mode: 'production',
  entry: {},
  output: {
    path: path.resolve('dist/static'),
    uniqueName: name,
    publicPath: 'auto',
    filename: '[name].[contenthash].js',
    clean: true
  },
  module: {
    rules: [
      { test: /\.ts$/, loader: path.resolve('scripts/typescript-loader.cjs') },
      { test: /\.css$/, type: 'asset/source' }
    ]
  },
  plugins: [
    new webpack.container.ModuleFederationPlugin({
      name,
      library: { type: 'var', name: ['_JUPYTERLAB', name] },
      filename: 'remoteEntry.[contenthash].js',
      exposes: { './extension': './src/index.ts' },
      shared
    })
  ]
};

function digest(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function sources() {
  const paths = fs
    .readdirSync('src', { recursive: true })
    .map((file) => 'src/' + file.split(path.sep).join('/'))
    .filter((file) => /\.(ts|css)$/.test(file));
  paths.push(
    'package.json',
    'package-lock.json',
    'tsconfig.json',
    'scripts/build.cjs',
    'scripts/typescript-loader.cjs'
  );
  return Object.fromEntries(paths.sort().map((file) => [file, digest(file)]));
}

function copyResources() {
  const root = 'node_modules/pdfjs-dist';
  const version = dependencies['pdfjs-dist'];
  if (
    require('../node_modules/pdfjs-dist/package.json').version !== version ||
    require('../node_modules/marked/package.json').version !== dependencies.marked
  ) {
    throw Error('依赖版本不一致，请运行 npm ci --ignore-scripts');
  }
  const dest = 'dist/static/pdfjs-' + version;
  fs.mkdirSync(dest, { recursive: true });
  for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs', 'LICENSE']) {
    fs.cpSync(root + '/' + dir, dest + '/' + dir, { recursive: true });
  }
  for (const file of ['pdf', 'pdf.worker']) {
    fs.copyFileSync(root + '/build/' + file + '.min.mjs', dest + '/' + file + '.js');
  }
  fs.copyFileSync('node_modules/marked/LICENSE', 'dist/static/marked-LICENSE.txt');
}

const manifest = 'dist/.build.json';
fs.rmSync(manifest, { force: true });
const inputs = sources();
webpack(config, (err, stats) => {
  if (err || stats.hasErrors()) {
    console.error(err || stats.toString());
    process.exitCode = 1;
    return;
  }
  copyResources();
  const load = 'static/' + fs.readdirSync('dist/static').find((n) => n.startsWith('remoteEntry.'));
  fs.writeFileSync(
    'dist/package.json',
    JSON.stringify(
      {
        name,
        version,
        description: 'Notebook 与 PDF 阅读批注与 Codex 问答',
        dependencies: deps,
        jupyterlab: { extension: true, _build: { load, extension: './extension' } }
      },
      null,
      2
    )
  );
  const files = fs
    .readdirSync('dist/static', { recursive: true })
    .map((file) => 'static/' + file.split(path.sep).join('/'))
    .filter((file) => fs.statSync('dist/' + file).isFile());
  files.push('package.json');
  const assets = Object.fromEntries(files.map((file) => [file, digest('dist/' + file)]));
  fs.writeFileSync(manifest, JSON.stringify({ inputs, assets }, null, 2));
  console.log(load);
});
