import http, { IncomingMessage, Server, ServerResponse } from 'node:http';
import { DomainError } from '../domain/errors.js';
import { Shipment } from '../domain/shipment.js';
import { ShipmentRepository } from '../domain/shipment-repository.js';
import { CellSize } from '../domain/value-objects.js';
import { InMemoryShipmentRepository } from '../infrastructure/in-memory-shipment-repository.js';

export interface ShipmentDto {
  id: string;
  senderId: string;
  recipientName: string;
  lockerId: string;
  cellSize: CellSize;
  weightGrams: number;
  status: string;
  reservation: {
    lockerId: string;
    cellNumber: string;
    size: CellSize;
  } | null;
}

export function toShipmentDto(shipment: Shipment): ShipmentDto {
  return {
    id: shipment.id,
    senderId: shipment.senderId,
    recipientName: shipment.recipientName,
    lockerId: shipment.lockerId,
    cellSize: shipment.cellSize,
    weightGrams: shipment.weight.grams,
    status: shipment.status,
    reservation: shipment.reservation
      ? {
          lockerId: shipment.reservation.lockerId,
          cellNumber: shipment.reservation.cellNumber,
          size: shipment.reservation.size,
        }
      : null,
  };
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
    ...headers,
  });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) {
    return {};
  }
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new SyntaxError('JSON body must be an object');
  }
  return parsed as Record<string, unknown>;
}

export function createShipmentsApp(
  repo: ShipmentRepository = new InMemoryShipmentRepository(),
): Server {
  return http.createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    try {
      // POST /shipments
      if (method === 'POST' && pathname === '/shipments') {
        let body: Record<string, unknown>;
        try {
          body = await readJsonBody(req);
        } catch {
          sendJson(res, 400, { error: 'BAD_REQUEST', message: 'Некоректний JSON у тілі запиту' });
          return;
        }

        const { id, senderId, recipientName, lockerId, cellSize, weightGrams } = body;
        if (
          typeof id !== 'string' ||
          typeof senderId !== 'string' ||
          typeof recipientName !== 'string' ||
          typeof lockerId !== 'string' ||
          (cellSize !== 'S' && cellSize !== 'M' && cellSize !== 'L') ||
          typeof weightGrams !== 'number'
        ) {
          sendJson(res, 400, {
            error: 'BAD_REQUEST',
            message: 'Некоректні типи або відсутні обовʼязкові поля запиту',
          });
          return;
        }

        const existing = await repo.findById(id.trim());
        if (existing) {
          sendJson(res, 409, {
            error: 'CONFLICT',
            message: `Відправлення з id "${id}" вже існує`,
          });
          return;
        }

        try {
          const shipment = Shipment.create({
            id,
            senderId,
            recipientName,
            lockerId,
            cellSize,
            weightGrams,
          });
          await repo.save(shipment);
          sendJson(res, 201, toShipmentDto(shipment), {
            Location: `/shipments/${encodeURIComponent(shipment.id)}`,
          });
        } catch (err) {
          if (err instanceof DomainError) {
            sendJson(res, 422, { error: 'UNPROCESSABLE_CONTENT', message: err.message });
            return;
          }
          throw err;
        }
        return;
      }

      // GET /shipments/:id
      const getMatch = pathname.match(/^\/shipments\/([^/]+)$/);
      if (method === 'GET' && getMatch) {
        const shipmentId = decodeURIComponent(getMatch[1]);
        const shipment = await repo.findById(shipmentId);
        if (!shipment) {
          sendJson(res, 404, { error: 'NOT_FOUND', message: 'Відправлення не знайдено' });
          return;
        }
        sendJson(res, 200, toShipmentDto(shipment));
        return;
      }

      // POST /shipments/:id/reserve
      const reserveMatch = pathname.match(/^\/shipments\/([^/]+)\/reserve$/);
      if (method === 'POST' && reserveMatch) {
        const shipmentId = decodeURIComponent(reserveMatch[1]);
        const shipment = await repo.findById(shipmentId);
        if (!shipment) {
          sendJson(res, 404, { error: 'NOT_FOUND', message: 'Відправлення не знайдено' });
          return;
        }

        let body: Record<string, unknown>;
        try {
          body = await readJsonBody(req);
        } catch {
          sendJson(res, 400, { error: 'BAD_REQUEST', message: 'Некоректний JSON' });
          return;
        }

        if (typeof body.cellNumber !== 'string' || !body.cellNumber.trim()) {
          sendJson(res, 400, { error: 'BAD_REQUEST', message: 'Поле cellNumber обовʼязкове' });
          return;
        }

        try {
          shipment.reserveCell(body.cellNumber);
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

      // POST /shipments/:id/cancel
      const cancelMatch = pathname.match(/^\/shipments\/([^/]+)\/cancel$/);
      if (method === 'POST' && cancelMatch) {
        const shipmentId = decodeURIComponent(cancelMatch[1]);
        const shipment = await repo.findById(shipmentId);
        if (!shipment) {
          sendJson(res, 404, { error: 'NOT_FOUND', message: 'Відправлення не знайдено' });
          return;
        }

        let body: Record<string, unknown> = {};
        try {
          body = await readJsonBody(req);
        } catch {
          sendJson(res, 400, { error: 'BAD_REQUEST', message: 'Некоректний JSON' });
          return;
        }

        const reason = typeof body.reason === 'string' && body.reason.trim()
          ? body.reason.trim()
          : 'Cancelled via API';

        try {
          shipment.cancel(reason);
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
    } catch (err) {
      sendJson(res, 500, {
        error: 'INTERNAL_SERVER_ERROR',
        message: err instanceof Error ? err.message : 'Внутрішня помилка сервера',
      });
    }
  });
}
