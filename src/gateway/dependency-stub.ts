import http, { Server } from 'node:http';
import { AddressInfo } from 'node:net';

export interface DependencyBehavior {
  delayMs: number;
  failCountRemaining: number;
  statusCodeOnFail: number;
  callCount: number;
  seenRequestIds: string[];
}

export function createTariffDependencyStub(initial: Partial<DependencyBehavior> = {}): {
  server: Server;
  state: DependencyBehavior;
  start: () => Promise<string>;
} {
  const state: DependencyBehavior = {
    delayMs: initial.delayMs ?? 0,
    failCountRemaining: initial.failCountRemaining ?? 0,
    statusCodeOnFail: initial.statusCodeOnFail ?? 503,
    callCount: 0,
    seenRequestIds: [],
  };

  const server = http.createServer(async (req, res) => {
    state.callCount += 1;
    const reqId = String(req.headers['x-request-id'] ?? 'unknown');
    state.seenRequestIds.push(reqId);

    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/__admin/configure' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf-8') || '{}') as Partial<DependencyBehavior>;
      if (typeof body.delayMs === 'number') state.delayMs = body.delayMs;
      if (typeof body.failCountRemaining === 'number') state.failCountRemaining = body.failCountRemaining;
      if (typeof body.statusCodeOnFail === 'number') state.statusCodeOnFail = body.statusCodeOnFail;
      if (body.callCount === 0) state.callCount = 0;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(state));
      return;
    }

    if (state.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, state.delayMs));
    }

    if (state.failCountRemaining > 0) {
      state.failCountRemaining -= 1;
      res.writeHead(state.statusCodeOnFail, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'UPSTREAM_UNAVAILABLE', message: 'Тимчасова помилка залежності' }));
      return;
    }

    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        tariffUah: 85,
        lockerAvailable: true,
        source: 'tariff-dependency-stub',
      }),
    );
  });

  return {
    server,
    state,
    start: async () => {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      return `http://127.0.0.1:${port}`;
    },
  };
}
