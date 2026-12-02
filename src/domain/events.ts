export interface ShipmentDomainEvent {
  readonly eventId: string;
  readonly eventType:
    | 'ShipmentCreated'
    | 'ShipmentCellReserved'
    | 'ShipmentConfirmed'
    | 'ShipmentDelivered'
    | 'ShipmentCancelled';
  readonly shipmentId: string;
  readonly occurredAt: string;
  readonly payload: Record<string, unknown>;
}
