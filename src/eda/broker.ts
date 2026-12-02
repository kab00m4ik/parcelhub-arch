import amqp, { Channel, ChannelModel, ConsumeMessage } from 'amqplib';
import { parseAndValidateDeliveredEvent, ShipmentDeliveredEvent } from './event-schema.js';
import { EdapSqliteStore } from './sqlite-store.js';

export const DELIVERED_QUEUE = 'parcelhub.shipment.delivered';
export const DELIVERED_DLQ = 'parcelhub.shipment.delivered.dlq';

export interface ConsumerOptions {
  maxRetries?: number;
  retryDelayMs?: number;
  stopAfterCommitBeforeAck?: boolean;
  onLog?: (entry: string) => void;
}

export class RabbitEdaClient {
  private connection: ChannelModel | null = null;
  private channel: Channel | null = null;

  constructor(private readonly url = process.env.RABBITMQ_URL ?? 'amqp://guest:guest@127.0.0.1:5672') {}

  async connect(): Promise<void> {
    this.connection = await amqp.connect(this.url);
    this.channel = await this.connection.createChannel();
    await this.channel.assertQueue(DELIVERED_QUEUE, { durable: true });
    await this.channel.assertQueue(DELIVERED_DLQ, { durable: true });
    await this.channel.prefetch(1);
  }

  async purgeQueues(): Promise<void> {
    if (!this.channel) throw new Error('Канал RabbitMQ не підключено');
    await this.channel.purgeQueue(DELIVERED_QUEUE);
    await this.channel.purgeQueue(DELIVERED_DLQ);
  }

  async publishRaw(rawBuffer: Buffer, headers: Record<string, unknown> = {}): Promise<void> {
    if (!this.channel) throw new Error('Канал RabbitMQ не підключено');
    const ok = this.channel.sendToQueue(DELIVERED_QUEUE, rawBuffer, {
      persistent: true,
      contentType: 'application/json',
      headers,
    });
    if (!ok) {
      await new Promise<void>((resolve) => this.channel!.once('drain', resolve));
    }
    await this.channel.waitForConfirms?.();
  }

  async publishDeliveredEvent(event: ShipmentDeliveredEvent): Promise<void> {
    await this.publishRaw(Buffer.from(JSON.stringify(event), 'utf-8'));
  }

  async consumeSingleMessage(
    store: EdapSqliteStore,
    options: ConsumerOptions = {},
  ): Promise<{ outcome: 'ACKED' | 'STOPPED_BEFORE_ACK' | 'SENT_TO_DLQ'; eventId?: string }> {
    if (!this.channel) throw new Error('Канал RabbitMQ не підключено');
    const maxRetries = options.maxRetries ?? 2;
    const retryDelayMs = options.retryDelayMs ?? 25;
    const log = options.onLog ?? (() => {});

    return new Promise((resolve, reject) => {
      let settled = false;
      let consumerTag = '';

      const finish = async (
        result: { outcome: 'ACKED' | 'STOPPED_BEFORE_ACK' | 'SENT_TO_DLQ'; eventId?: string },
        err?: unknown,
      ) => {
        if (settled) return;
        settled = true;
        try {
          if (consumerTag && this.channel) {
            await this.channel.cancel(consumerTag);
          }
        } catch {
          // ігноруємо при закритті
        }
        if (err) reject(err);
        else resolve(result);
      };

      this.channel!
        .consume(
          DELIVERED_QUEUE,
          async (msg: ConsumeMessage | null) => {
            if (!msg || settled) return;
            const rawText = msg.content.toString('utf-8');
            let event: ShipmentDeliveredEvent;

            try {
              event = parseAndValidateDeliveredEvent(rawText);
            } catch (validationErr) {
              const reason = validationErr instanceof Error ? validationErr.message : 'Помилка валідації';
              log(`[DLQ] Невалідне повідомлення: ${reason}`);
              store.recordFailedEvent(null, reason, rawText);
              this.channel!.sendToQueue(DELIVERED_DLQ, msg.content, {
                persistent: true,
                headers: { errorReason: reason },
              });
              this.channel!.ack(msg);
              await finish({ outcome: 'SENT_TO_DLQ' });
              return;
            }

            let attempt = 0;
            while (true) {
              try {
                const res = store.processEventAtomically(event);
                log(
                  `[TX_COMMIT] event_id=${event.event_id} duplicate=${res.duplicate} stale=${res.stale}`,
                );

                if (options.stopAfterCommitBeforeAck) {
                  log(`[STOP_BEFORE_ACK] Зупинка після COMMIT до ACK для event_id=${event.event_id}`);
                  await finish({ outcome: 'STOPPED_BEFORE_ACK', eventId: event.event_id });
                  return;
                }

                this.channel!.ack(msg);
                log(`[ACK] Підтверджено event_id=${event.event_id}`);
                await finish({ outcome: 'ACKED', eventId: event.event_id });
                return;
              } catch (err) {
                attempt += 1;
                const message = err instanceof Error ? err.message : 'Тимчасова помилка обробки';
                log(`[RETRY ${attempt}/${maxRetries}] event_id=${event.event_id}: ${message}`);

                if (attempt > maxRetries) {
                  store.recordFailedEvent(event.event_id, message, rawText);
                  this.channel!.sendToQueue(DELIVERED_DLQ, msg.content, {
                    persistent: true,
                    headers: { eventId: event.event_id, errorReason: message },
                  });
                  this.channel!.ack(msg);
                  log(`[DLQ] Вичерпано спроби для event_id=${event.event_id}`);
                  await finish({ outcome: 'SENT_TO_DLQ', eventId: event.event_id });
                  return;
                }

                await new Promise((r) => setTimeout(r, retryDelayMs));
              }
            }
          },
          { noAck: false },
        )
        .then((res) => {
          consumerTag = res.consumerTag;
        })
        .catch((err) => finish({ outcome: 'SENT_TO_DLQ' }, err));
    });
  }

  async close(): Promise<void> {
    try {
      await this.channel?.close();
    } catch {
      // ігноруємо
    }
    try {
      await this.connection?.close();
    } catch {
      // ігноруємо
    }
    this.channel = null;
    this.connection = null;
  }
}
