import { CellSize } from '../domain/value-objects.js';
import { ShipmentDto } from './server.js';

export interface CreateShipmentPayload {
  id: string;
  senderId: string;
  recipientName: string;
  lockerId: string;
  cellSize: CellSize;
  weightGrams: number;
}

export class ShipmentsApiClient {
  constructor(private readonly baseUrl: string) {}

  async createShipment(payload: CreateShipmentPayload): Promise<{ status: number; data: ShipmentDto }> {
    const response = await fetch(`${this.baseUrl}/shipments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await response.json()) as ShipmentDto;
    return { status: response.status, data };
  }

  async getShipment(id: string): Promise<{ status: number; data: ShipmentDto }> {
    const response = await fetch(`${this.baseUrl}/shipments/${encodeURIComponent(id)}`);
    const data = (await response.json()) as ShipmentDto;
    return { status: response.status, data };
  }

  async reserveCell(id: string, cellNumber: string): Promise<{ status: number; data: ShipmentDto }> {
    const response = await fetch(`${this.baseUrl}/shipments/${encodeURIComponent(id)}/reserve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cellNumber }),
    });
    const data = (await response.json()) as ShipmentDto;
    return { status: response.status, data };
  }

  async cancelShipment(id: string, reason?: string): Promise<{ status: number; data: ShipmentDto }> {
    const response = await fetch(`${this.baseUrl}/shipments/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(reason ? { reason } : {}),
    });
    const data = (await response.json()) as ShipmentDto;
    return { status: response.status, data };
  }
}
