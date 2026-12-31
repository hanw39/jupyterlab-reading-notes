import type { ServerConnection } from '@jupyterlab/services';
export type Request = <T = unknown>(key: string, value?: unknown) => Promise<T>;
// Use the existing authenticated Jupyter transport. The PDF itself never enters this API.
export function makeAPI(
  connection: typeof ServerConnection,
  settings: ServerConnection.ISettings
): Request {
  const prefix = settings.baseUrl.replace(/\/?$/, '/') + 'api/reading-notes/v1/';
  return async function request<T>(key: string, value?: unknown): Promise<T> {
    const body = value ? JSON.stringify(value) : undefined;
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 15000);
    try {
      const r = await connection.makeRequest(
        prefix + key,
        {
          method: body ? 'PUT' : 'GET',
          body,
          cache: 'no-store',
          signal: controller.signal,
          keepalive: !!body && body.length < 14000,
          headers: { 'Content-Type': 'application/json' }
        },
        settings
      );
      if (!r.ok) {
        throw Object.assign(Error('Request failed'), { status: r.status });
      }
      return await r.json();
    } finally {
      clearTimeout(timer);
    }
  };
}
