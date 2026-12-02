import http, { Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import {
  callDependencyWithResilience,
  CircuitBreaker,
  ClientRateLimiter,
  DEFAULT_RESILIENCE_CONFIG,
  ResilienceConfig,
} from './resilience.js';

export interface GatewayOptions {
  apiBaseUrl: string;
  dependencyBaseUrl: string;
  resilienceConfig?: ResilienceConfig;
  rateLimitMax?: number;
  rateLimitWindowMs?: number;
}

export function createApiGateway(options: GatewayOptions): {
  server: Server;
  breaker: CircuitBreaker;
  rateLimiter: ClientRateLimiter;
  logs: string[];
  start: () => Promise<string>;
} {
  const config = options.resilienceConfig ?? DEFAULT_RESILIENCE_CONFIG;
  const breaker = new CircuitBreaker(config.failureThreshold, config.openTimeoutMs);
  const rateLimiter = new ClientRateLimiter(
    options.rateLimitMax ?? 100,
    options.rateLimitWindowMs ?? 1000,
  );
  const logs: string[] = [];
  const log = (line: string) => logs.push(line);

  const server = http.createServer(async (req, res) => {
    const requestId = String(req.headers['x-request-id'] || randomUUID());
    const clientKey = String(req.headers['x-client-id'] || '127.0.0.1');
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = req.method ?? 'GET';

    const limitCheck = rateLimiter.allow(clientKey);
    if (!limitCheck.allowed) {
      log(`[${requestId}] Rate limit exceeded for client=${clientKey}`);
      res.writeHead(429, {
        'content-type': 'application/json; charset=utf-8',
        'x-request-id': requestId,
        'retry-after': String(limitCheck.retryAfterSec),
      });
      res.end(JSON.stringify({ error: 'TOO_MANY_REQUESTS', message: 'Перевищено ліміт запитів' }));
      return;
    }

    // Маршрут читання із залежності (GET /tariff-quote)
    if (method === 'GET' && url.pathname === '/tariff-quote') {
      const result = await callDependencyWithResilience(
        options.dependencyBaseUrl,
        requestId,
        config,
        breaker,
        log,
      );
      res.writeHead(result.status, {
        'content-type': 'application/json; charset=utf-8',
        'x-request-id': requestId,
        'x-attempts-used': String(result.attemptsUsed),
      });
      res.end(JSON.stringify(result.data));
      return;
    }

    // BFF-маршрут: зведений вигляд відправлення + тариф із залежності (з fallback при збої)
    const bffMatch = url.pathname.match(/^\/bff\/shipments\/([^/]+)\/summary$/);
    if (method === 'GET' && bffMatch) {
      const shipmentId = decodeURIComponent(bffMatch[1]);
      const apiRes = await fetch(`${options.apiBaseUrl}/shipments/${encodeURIComponent(shipmentId)}`, {
        headers: { 'x-request-id': requestId },
      });
      const shipmentJson = (await apiRes.json()) as Record<string, unknown>;
      if (!apiRes.ok) {
        res.writeHead(apiRes.status, { 'content-type': 'application/json', 'x-request-id': requestId });
        res.end(JSON.stringify(shipmentJson));
        return;
      }

      const depRes = await callDependencyWithResilience(
        options.dependencyBaseUrl,
        requestId,
        config,
        breaker,
        log,
      );

      res.writeHead(200, {
        'content-type': 'application/json; charset=utf-8',
        'x-request-id': requestId,
      });
      res.end(
        JSON.stringify({
          shipment: {
            id: shipmentJson.id,
            status: shipmentJson.status,
            lockerId: shipmentJson.lockerId,
            cellSize: shipmentJson.cellSize,
          },
          tariff: depRes.ok ? depRes.data.tariffUah : null,
          degraded: !depRes.ok,
        }),
      );
      return;
    }

    // Проксі до Shipments API (POST/GET/reserve/cancel) — БЕЗ автоматичного ретраю для мутацій
    if (url.pathname.startsWith('/shipments')) {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const rawBody = Buffer.concat(chunks);

      const upstreamRes = await fetch(`${options.apiBaseUrl}${url.pathname}${url.search}`, {
        method,
        headers: {
          'content-type': String(req.headers['content-type'] ?? 'application/json'),
          'x-request-id': requestId,
        },
        body: method !== 'GET' && method !== 'HEAD' && rawBody.length > 0 ? rawBody : undefined,
      });

      const text = await upstreamRes.text();
      res.writeHead(upstreamRes.status, {
        'content-type': upstreamRes.headers.get('content-type') ?? 'application/json',
        'x-request-id': requestId,
      });
      res.end(text);
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json', 'x-request-id': requestId });
    res.end(JSON.stringify({ error: 'NOT_FOUND', message: 'Маршрут не знайдено' }));
  });

  return {
    server,
    breaker,
    rateLimiter,
    logs,
    start: async () => {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      return `http://127.0.0.1:${port}`;
    },
  };
}
