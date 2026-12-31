import type { JupyterFrontEndPlugin } from '@jupyterlab/application';
import { INotebookTracker } from '@jupyterlab/notebook';
import { ServerConnection } from '@jupyterlab/services';
import { makeAPI } from './infrastructure/http/client.ts';
import { activateWorkspace } from './workspace.ts';

const plugin: JupyterFrontEndPlugin<void> = {
  id: 'jupyterlab-reading-notes:plugin',
  autoStart: true,
  requires: [INotebookTracker],
  activate(app, tracker: INotebookTracker) {
    const request = makeAPI(ServerConnection, app.serviceManager.serverSettings);
    activateWorkspace(app, tracker, request);
  }
};
export default plugin;
