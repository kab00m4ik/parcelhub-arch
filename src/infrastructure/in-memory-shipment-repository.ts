import { Shipment } from '../domain/shipment.js';
import { ShipmentRepository } from '../domain/shipment-repository.js';

export class InMemoryShipmentRepository implements ShipmentRepository {
  private readonly storage = new Map<string, Shipment>();

  async save(shipment: Shipment): Promise<void> {
    this.storage.set(shipment.id, shipment);
  }

  async findById(id: string): Promise<Shipment | null> {
    return this.storage.get(id) ?? null;
  }
}
