export interface ShipmentDeliveredEvent {
  event_id: string;
  event_type: 'ShipmentDelivered';
  schema_version: number;
  occurred_at: string;
  aggregate_id: string;
  payload: {
    shipmentId: string;
    senderId: string;
    lockerId: string;
    cellNumber: string;
    deliveredAt: string;
  };
}

export function parseAndValidateDeliveredEvent(raw: string): ShipmentDeliveredEvent {
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Подія має бути JSON-обʼєктом');
  }

  const obj = parsed as Record<string, unknown>;
  const payload =
    typeof obj.payload === 'object' && obj.payload !== null && !Array.isArray(obj.payload)
      ? (obj.payload as Record<string, unknown>)
      : null;

  if (
    typeof obj.event_id !== 'string' ||
    !obj.event_id.trim() ||
    obj.event_type !== 'ShipmentDelivered' ||
    typeof obj.schema_version !== 'number' ||
    typeof obj.occurred_at !== 'string' ||
    typeof obj.aggregate_id !== 'string' ||
    !obj.aggregate_id.trim() ||
    !payload ||
    typeof payload.shipmentId !== 'string' ||
    typeof payload.senderId !== 'string' ||
    typeof payload.lockerId !== 'string' ||
    typeof payload.cellNumber !== 'string' ||
    typeof payload.deliveredAt !== 'string'
  ) {
    throw new Error('Невалідна схема події ShipmentDelivered');
  }

  return {
    event_id: obj.event_id,
    event_type: 'ShipmentDelivered',
    schema_version: obj.schema_version,
    occurred_at: obj.occurred_at,
    aggregate_id: obj.aggregate_id,
    payload: {
      shipmentId: payload.shipmentId,
      senderId: payload.senderId,
      lockerId: payload.lockerId,
      cellNumber: payload.cellNumber,
      deliveredAt: payload.deliveredAt,
    },
  };
}
