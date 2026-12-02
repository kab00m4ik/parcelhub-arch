import { randomUUID } from 'node:crypto';
import { DomainError } from './errors.js';
import { ShipmentDomainEvent } from './events.js';
import { CellSize, LockerCellReservation, ParcelWeight } from './value-objects.js';

export type ShipmentStatus =
  | 'CREATED'
  | 'CELL_RESERVED'
  | 'CONFIRMED'
  | 'DELIVERED'
  | 'CANCELLED';

export interface CreateShipmentProps {
  id: string;
  senderId: string;
  recipientName: string;
  lockerId: string;
  cellSize: CellSize;
  weightGrams: number;
}

export class Shipment {
  private _status: ShipmentStatus;
  private _reservation: LockerCellReservation | null;
  private _domainEvents: ShipmentDomainEvent[] = [];

  private constructor(
    public readonly id: string,
    public readonly senderId: string,
    public readonly recipientName: string,
    public readonly lockerId: string,
    public readonly cellSize: CellSize,
    public readonly weight: ParcelWeight,
    status: ShipmentStatus,
    reservation: LockerCellReservation | null,
  ) {
    this._status = status;
    this._reservation = reservation;
  }

  static create(props: CreateShipmentProps): Shipment {
    if (!props.id.trim()) {
      throw new DomainError('Ідентифікатор відправлення обовʼязковий');
    }
    if (!props.senderId.trim()) {
      throw new DomainError('Ідентифікатор відправника обовʼязковий');
    }
    if (!props.recipientName.trim()) {
      throw new DomainError('Імʼя отримувача обовʼязкове');
    }
    if (!props.lockerId.trim()) {
      throw new DomainError('Ідентифікатор поштомата обовʼязковий');
    }

    const weight = ParcelWeight.create(props.weightGrams);
    if (!weight.fitsInCell(props.cellSize)) {
      throw new DomainError(
        `Вага ${weight.grams} г перевищує допустимий ліміт для комірки розміру ${props.cellSize}`,
      );
    }

    const shipment = new Shipment(
      props.id.trim(),
      props.senderId.trim(),
      props.recipientName.trim(),
      props.lockerId.trim(),
      props.cellSize,
      weight,
      'CREATED',
      null,
    );

    shipment.recordEvent('ShipmentCreated', {
      senderId: shipment.senderId,
      lockerId: shipment.lockerId,
      cellSize: shipment.cellSize,
      weightGrams: shipment.weight.grams,
    });

    return shipment;
  }

  get status(): ShipmentStatus {
    return this._status;
  }

  get reservation(): LockerCellReservation | null {
    return this._reservation;
  }

  reserveCell(cellNumber: string): void {
    if (this._status !== 'CREATED') {
      throw new DomainError(
        `Неможливо зарезервувати комірку у стані ${this._status}`,
      );
    }

    this._reservation = LockerCellReservation.create(
      this.lockerId,
      cellNumber,
      this.cellSize,
    );
    this._status = 'CELL_RESERVED';

    this.recordEvent('ShipmentCellReserved', {
      lockerId: this.lockerId,
      cellNumber: this._reservation.cellNumber,
      cellSize: this.cellSize,
    });
  }

  confirm(): void {
    if (this._status !== 'CELL_RESERVED' || !this._reservation) {
      throw new DomainError(
        `Підтвердження можливе лише після резервування комірки (поточний стан: ${this._status})`,
      );
    }

    this._status = 'CONFIRMED';
    this.recordEvent('ShipmentConfirmed', {
      lockerId: this._reservation.lockerId,
      cellNumber: this._reservation.cellNumber,
    });
  }

  markDelivered(): void {
    if (this._status !== 'CONFIRMED') {
      throw new DomainError(
        `Видача можлива лише для підтвердженого відправлення (поточний стан: ${this._status})`,
      );
    }

    this._status = 'DELIVERED';
    this.recordEvent('ShipmentDelivered', {
      senderId: this.senderId,
      lockerId: this.lockerId,
      cellNumber: this._reservation?.cellNumber ?? null,
    });
  }

  cancel(reason = 'Cancelled by user'): void {
    if (this._status === 'DELIVERED' || this._status === 'CANCELLED') {
      throw new DomainError(
        `Неможливо скасувати відправлення у фінальному стані ${this._status}`,
      );
    }

    const previousStatus = this._status;
    this._status = 'CANCELLED';
    this.recordEvent('ShipmentCancelled', {
      previousStatus,
      reason,
      releasedCell: this._reservation?.cellNumber ?? null,
    });
  }

  pullDomainEvents(): ShipmentDomainEvent[] {
    const events = [...this._domainEvents];
    this._domainEvents = [];
    return events;
  }

  private recordEvent(
    eventType: ShipmentDomainEvent['eventType'],
    payload: Record<string, unknown>,
  ): void {
    this._domainEvents.push({
      eventId: randomUUID(),
      eventType,
      shipmentId: this.id,
      occurredAt: new Date().toISOString(),
      payload,
    });
  }
}
