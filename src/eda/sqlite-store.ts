import Database from 'better-sqlite3';
import { ShipmentDeliveredEvent } from './event-schema.js';

export interface DeliveredProjectionRow {
  shipment_id: string;
  sender_id: string;
  locker_id: string;
  cell_number: string;
  delivered_at: string;
  last_event_id: string;
}

export interface FailedEventRow {
  id: number;
  event_id: string | null;
  reason: string;
  raw_payload: string;
  created_at: string;
}

export class EdapSqliteStore {
  private readonly db: Database.Database;
  public failBeforeCommit = false;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS processed_events (
        event_id TEXT PRIMARY KEY,
        aggregate_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        processed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS delivered_shipments (
        shipment_id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL,
        locker_id TEXT NOT NULL,
        cell_number TEXT NOT NULL,
        delivered_at TEXT NOT NULL,
        last_event_id TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS failed_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT,
        reason TEXT NOT NULL,
        raw_payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  processEventAtomically(event: ShipmentDeliveredEvent): { duplicate: boolean; stale: boolean } {
    const tx = this.db.transaction((ev: ShipmentDeliveredEvent) => {
      const alreadyProcessed = this.db
        .prepare('SELECT event_id FROM processed_events WHERE event_id = ?')
        .get(ev.event_id);

      if (alreadyProcessed) {
        return { duplicate: true, stale: false };
      }

      if (this.failBeforeCommit) {
        this.failBeforeCommit = false;
        throw new Error('Симульований збій до COMMIT транзакції SQLite');
      }

      const existingProjection = this.db
        .prepare('SELECT delivered_at FROM delivered_shipments WHERE shipment_id = ?')
        .get(ev.payload.shipmentId) as { delivered_at: string } | undefined;

      const isStale =
        existingProjection !== undefined &&
        new Date(ev.payload.deliveredAt).getTime() < new Date(existingProjection.delivered_at).getTime();

      this.db
        .prepare(
          `INSERT INTO processed_events (event_id, aggregate_id, event_type, processed_at)
           VALUES (?, ?, ?, ?)`,
        )
        .run(ev.event_id, ev.aggregate_id, ev.event_type, new Date().toISOString());

      if (!isStale) {
        this.db
          .prepare(
            `INSERT INTO delivered_shipments (shipment_id, sender_id, locker_id, cell_number, delivered_at, last_event_id)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(shipment_id) DO UPDATE SET
               sender_id = excluded.sender_id,
               locker_id = excluded.locker_id,
               cell_number = excluded.cell_number,
               delivered_at = excluded.delivered_at,
               last_event_id = excluded.last_event_id`,
          )
          .run(
            ev.payload.shipmentId,
            ev.payload.senderId,
            ev.payload.lockerId,
            ev.payload.cellNumber,
            ev.payload.deliveredAt,
            ev.event_id,
          );
      }

      return { duplicate: false, stale: isStale };
    });

    return tx(event);
  }

  recordFailedEvent(eventId: string | null, reason: string, rawPayload: string): void {
    this.db
      .prepare(
        `INSERT INTO failed_events (event_id, reason, raw_payload, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(eventId, reason, rawPayload, new Date().toISOString());
  }

  getDeliveredCount(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM delivered_shipments').get() as { cnt: number };
    return row.cnt;
  }

  getDeliveredByShipmentId(shipmentId: string): DeliveredProjectionRow | undefined {
    return this.db
      .prepare('SELECT * FROM delivered_shipments WHERE shipment_id = ?')
      .get(shipmentId) as DeliveredProjectionRow | undefined;
  }

  getProcessedEventCount(eventId: string): number {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM processed_events WHERE event_id = ?')
      .get(eventId) as { cnt: number };
    return row.cnt;
  }

  getFailedEvents(): FailedEventRow[] {
    return this.db.prepare('SELECT * FROM failed_events ORDER BY id ASC').all() as FailedEventRow[];
  }

  close(): void {
    this.db.close();
  }
}
