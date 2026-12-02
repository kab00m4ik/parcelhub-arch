import http, { IncomingMessage, Server, ServerResponse } from 'node:http';
import { toShipmentDto } from '../api/server.js';
import { DomainError } from '../domain/errors.js';
import { Shipment } from '../domain/shipment.js';
import { ShipmentRepository } from '../domain/shipment-repository.js';
import { InMemoryShipmentRepository } from '../infrastructure/in-memory-shipment-repository.js';
import { LocalJwtService, ParcelHubTokenClaims } from './jwt-service.js';

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {};
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new SyntaxError('Invalid JSON object');
  }
  return parsed as Record<string, unknown>;
}

export function createProtectedShipmentsServer(
  jwtService: LocalJwtService,
  repo: ShipmentRepository = new InMemoryShipmentRepository(),
): Server {
  return http.createServer(async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      sendJson(res, 401, { error: 'UNAUTHORIZED', message: 'Відсутній або некоректний заголовок Authorization' });
      return;
    }

    const token = authHeader.slice('Bearer '.length).trim();
    let claims: ParcelHubTokenClaims;
    try {
      claims = await jwtService.verifyToken(token);
    } catch {
      sendJson(res, 401, { error: 'UNAUTHORIZED', message: 'Невалідний або прострочений JWT токен' });
      return;
    }

    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    // POST /shipments — створення відправлення від імені автентифікованого користувача (sub)
    if (method === 'POST' && pathname === '/shipments') {
      if (claims.role !== 'customer') {
        sendJson(res, 403, { error: 'FORBIDDEN', message: 'Створювати відправлення може лише customer' });
        return;
      }

      let body: Record<string, unknown>;
      try {
        body = await readJsonBody(req);
      } catch {
        sendJson(res, 400, { error: 'BAD_REQUEST', message: 'Некоректний JSON' });
        return;
      }

      const { id, recipientName, lockerId, cellSize, weightGrams } = body;
      if (
        typeof id !== 'string' ||
        typeof recipientName !== 'string' ||
        typeof lockerId !== 'string' ||
        (cellSize !== 'S' && cellSize !== 'M' && cellSize !== 'L') ||
        typeof weightGrams !== 'number'
      ) {
        sendJson(res, 400, { error: 'BAD_REQUEST', message: 'Некоректні поля запиту' });
        return;
      }

      try {
        // Власник ресурсу задається виключно з перевіреного sub токена
        const shipment = Shipment.create({
          id,
          senderId: claims.sub,
          recipientName,
          lockerId,
          cellSize,
          weightGrams,
        });
        await repo.save(shipment);
        sendJson(res, 201, toShipmentDto(shipment));
      } catch (err) {
        if (err instanceof DomainError) {
          sendJson(res, 422, { error: 'UNPROCESSABLE_CONTENT', message: err.message });
          return;
        }
        throw err;
      }
      return;
    }

    // GET /shipments/:id — власник (senderId === sub) або оператор
    const getMatch = pathname.match(/^\/shipments\/([^/]+)$/);
    if (method === 'GET' && getMatch) {
      const shipmentId = decodeURIComponent(getMatch[1]);
      const shipment = await repo.findById(shipmentId);
      if (!shipment) {
        sendJson(res, 404, { error: 'NOT_FOUND', message: 'Відправлення не знайдено' });
        return;
      }

      const isOwner = shipment.senderId === claims.sub;
      const isOperator = claims.role === 'operator';
      if (!isOwner && !isOperator) {
        sendJson(res, 403, { error: 'FORBIDDEN', message: 'Немає прав доступу до чужого відправлення' });
        return;
      }

      sendJson(res, 200, toShipmentDto(shipment));
      return;
    }

    // POST /shipments/:id/cancel — лише власник відправлення (senderId === sub)
    const cancelMatch = pathname.match(/^\/shipments\/([^/]+)\/cancel$/);
    if (method === 'POST' && cancelMatch) {
      const shipmentId = decodeURIComponent(cancelMatch[1]);
      const shipment = await repo.findById(shipmentId);
      if (!shipment) {
        sendJson(res, 404, { error: 'NOT_FOUND', message: 'Відправлення не знайдено' });
        return;
      }

      if (shipment.senderId !== claims.sub) {
        sendJson(res, 403, {
          error: 'FORBIDDEN',
          message: 'Скасувати відправлення може лише його власник',
        });
        return;
      }

      try {
        shipment.cancel('Cancelled by owner');
        await repo.save(shipment);
        sendJson(res, 200, toShipmentDto(shipment));
      } catch (err) {
        if (err instanceof DomainError) {
          sendJson(res, 409, { error: 'CONFLICT', message: err.message });
          return;
        }
        throw err;
      }
      return;
    }

    sendJson(res, 404, { error: 'NOT_FOUND', message: 'Маршрут не знайдено' });
  });
}
