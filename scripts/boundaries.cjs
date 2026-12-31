// Check both static and dynamic imports, including type-only edges.
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve('src');
const rules = {
  core: ['core'],
  'core/merge': ['core/merge'],
  'core/storage': ['core/storage', 'core/merge'],
  features: ['features', 'ui'],
  'features/annotations': ['features/annotations'],
  'features/reading': ['features/reading', 'features/annotations'],
  'features/dictionary': ['features/dictionary'],
  'readers/pdf/session.ts': ['core', 'features/annotations', 'readers/pdf/pages.ts'],
  'readers/pdf/pages.ts': ['core', 'features/annotations'],
  'infrastructure/http': ['infrastructure/http'],
  infrastructure: [
    'core',
    'infrastructure',
    'features/annotations',
    'readers/pdf/pages.ts',
    'features/vocabulary/model.ts'
  ],
  'readers/notebook': ['features', 'readers/document.ts'],
  ui: ['ui', 'features/annotations', 'readers/document.ts', 'readers/text.ts'],
  integrations: ['ui', 'features/annotations', 'integrations', 'readers/document.ts']
};
function check(file) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const scope = Object.keys(rules)
    .filter((key) => file === key || file.startsWith(key + '/'))
    .sort((a, b) => b.length - a.length)[0];
  function visit(node) {
    const mod =
      ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isCallExpression(node) &&
            (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
              (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
          ? node.arguments[0]
          : ts.isImportTypeNode(node)
            ? node.argument.literal
            : undefined;
    if (mod && ts.isStringLiteral(mod)) {
      const name = mod.text;
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), name));
      if (
        scope &&
        (name.startsWith('.')
          ? !rules[scope].some((k) => target === k || target.startsWith(k + '/'))
          : scope.startsWith('core') || scope.startsWith('features/'))
      ) {
        throw Error('Invalid dependency: ' + file + ' -> ' + name);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
}
for (const name of fs.readdirSync(root, { recursive: true })) {
  if (name.endsWith('.ts')) check(name.split(path.sep).join('/'));
}
