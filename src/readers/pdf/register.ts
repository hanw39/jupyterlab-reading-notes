import type { ReaderContent } from '../document.ts';
import type { JupyterFrontEnd } from '@jupyterlab/application';
import { ABCWidgetFactory, DocumentWidget, type DocumentRegistry } from '@jupyterlab/docregistry';
import { Widget } from '@lumino/widgets';
import type { Request } from '../../infrastructure/http/client.ts';
import { el, btn } from '../../ui/dom.ts';
export const factoryName = 'PDF 阅读批注';
export function registerPdf(
  app: JupyterFrontEnd,
  request: Request,
  say: (message: string) => void,
  openPanel: () => void,
  changed: (widget: DocumentWidget) => void
) {
  // No PDF renderer or worker is loaded for a settings/data migration.
  app.restored
    .then(async () => {
      if (!globalThis.indexedDB?.databases) return;
      const names = await indexedDB.databases();
      if (!names.some((x) => x.name === 'jupyterlab-reading-notes')) return;
      const module = await import('../../infrastructure/repositories/migration.ts');
      const { added, errors } = await module.migrate(request);
      if (errors.length) say('部分旧批注未能迁移。浏览器原记录已保留，请勿清理。');
      else if (added) say('已将 ' + added + ' 条旧批注迁移到本机 SQLite');
    })
    .catch((e) => {
      if (e.status !== 404) console.warn('旧批注迁移待重试');
    });

  class ReaderFactory extends ABCWidgetFactory<DocumentWidget> {
    createNewWidget(context: DocumentRegistry.Context) {
      const content = new Widget() as ReaderContent;
      class ReaderDocument extends DocumentWidget<ReaderContent> {
        dispose() {
          if (!this.isDisposed) content.flushPosition?.();
          super.dispose();
        }
      }
      const w = new ReaderDocument({ context, content });
      content.node.textContent = '加载阅读器…';
      import('./reader.ts')
        .then(({ initialize }) =>
          initialize(w, {
            el,
            btn,
            say,
            request,
            openPanel,
            changed: () => {
              if (app.shell.currentWidget === w) changed(w);
            }
          })
        )
        .catch((error) => {
          if (!w.isDisposed) {
            console.error('PDF 阅读批注', error);
            content.node.replaceChildren(
              el('p', '', '无法打开此 PDF，请检查文档是否加密，或改用原生阅读器。'),
              btn(
                '使用原生 PDF 阅读器',
                '使用原生 PDF 阅读器',
                () => app.commands.execute('docmanager:open', { path: context.path, factory: 'PDF' }),
                'rn-open-pdf'
              )
            );
          }
        });
      return w;
    }
  }
  app.docRegistry.addWidgetFactory(
    new ReaderFactory({
      name: factoryName,
      fileTypes: ['PDF'],
      defaultFor: ['PDF'],
      modelName: 'base64',
      readOnly: true
    })
  );
  app.docRegistry.addWidgetExtension('PDF', {
    createNew(widget, context) {
      const button = btn(
        '阅读批注',
        '使用批注阅读器打开 PDF',
        () => app.commands.execute('docmanager:open', { path: context.path, factory: factoryName }),
        'rn-open-pdf'
      );
      const tool = new Widget({ node: button });
      (widget as DocumentWidget).toolbar.addItem('reading-notes', tool);
      return tool;
    }
  });
}
