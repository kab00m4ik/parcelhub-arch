export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface ResilienceConfig {
  attemptTimeoutMs: number;
  deadlineMs: number;
  maxAttempts: number;
  baseBackoffMs: number;
  maxJitterMs: number;
  failureThreshold: number;
  openTimeoutMs: number;
}

export const DEFAULT_RESILIENCE_CONFIG: ResilienceConfig = {
  attemptTimeoutMs: 120,
  deadlineMs: 450,
  maxAttempts: 3,
  baseBackoffMs: 35,
  maxJitterMs: 20,
  failureThreshold: 3,
  openTimeoutMs: 300,
};

export class CircuitOpenError extends Error {
  constructor(message = 'Circuit breaker is OPEN') {
    super(message);
    this.name = 'CircuitOpenError';
  }
}

export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private consecutiveFailures = 0;
  private openedAtMs = 0;
  private halfOpenProbeInFlight = false;
  public readonly transitions: Array<{ from: CircuitState; to: CircuitState; at: string }> = [];

  constructor(
    private readonly failureThreshold: number,
    private readonly openTimeoutMs: number,
  ) {}

  getState(): CircuitState {
    if (this.state === 'OPEN' && Date.now() - this.openedAtMs >= this.openTimeoutMs) {
      this.transitionTo('HALF_OPEN');
    }
    return this.state;
  }

  canRequest(): boolean {
    const current = this.getState();
    if (current === 'CLOSED') return true;
    if (current === 'OPEN') return false;
    if (current === 'HALF_OPEN' && !this.halfOpenProbeInFlight) {
      this.halfOpenProbeInFlight = true;
      return true;
    }
    return false;
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.halfOpenProbeInFlight = false;
    if (this.state !== 'CLOSED') {
      this.transitionTo('CLOSED');
    }
  }

  recordFailure(): void {
    this.halfOpenProbeInFlight = false;
    this.consecutiveFailures += 1;
    if (this.state === 'HALF_OPEN' || this.consecutiveFailures >= this.failureThreshold) {
      this.transitionTo('OPEN');
      this.openedAtMs = Date.now();
    }
  }

  reset(): void {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.openedAtMs = 0;
    this.halfOpenProbeInFlight = false;
    this.transitions.length = 0;
  }

  private transitionTo(next: CircuitState): void {
    if (this.state !== next) {
      const prev = this.state;
      this.state = next;
      this.transitions.push({ from: prev, to: next, at: new Date().toISOString() });
    }
  }
}

export class ClientRateLimiter {
  private readonly buckets = new Map<string, { count: number; windowStartMs: number }>();

  constructor(
    private readonly maxRequestsPerWindow: number,
    private readonly windowMs: number,
  ) {}

  allow(clientKey: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const existing = this.buckets.get(clientKey);
    if (!existing || now - existing.windowStartMs >= this.windowMs) {
      this.buckets.set(clientKey, { count: 1, windowStartMs: now });
      return { allowed: true, retryAfterSec: 0 };
    }

    if (existing.count >= this.maxRequestsPerWindow) {
      const retryAfterSec = Math.max(1, Math.ceil((this.windowMs - (now - existing.windowStartMs)) / 1000));
      return { allowed: false, retryAfterSec };
    }

    existing.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  }

  reset(): void {
    this.buckets.clear();
  }
}

export async function callDependencyWithResilience(
  dependencyUrl: string,
  requestId: string,
  config: ResilienceConfig,
  breaker: CircuitBreaker,
  onLog: (line: string) => void = () => {},
): Promise<{ ok: boolean; status: number; data: Record<string, unknown>; attemptsUsed: number }> {
  const deadlineAt = Date.now() + config.deadlineMs;
  let attemptsUsed = 0;
  let lastErrorMessage = 'Upstream error';
  let lastStatus = 503;

  for (let attempt = 1; attempt <= config.maxAttempts; attempt += 1) {
    const remainingTotal = deadlineAt - Date.now();
    if (remainingTotal <= 0) {
      onLog(`[${requestId}] Deadline exceeded (${config.deadlineMs}ms) before attempt ${attempt}`);
      return {
        ok: false,
        status: 504,
        data: { error: 'DEADLINE_EXCEEDED', message: 'Перевищено загальний deadline запиту' },
        attemptsUsed,
      };
    }

    if (!breaker.canRequest()) {
      onLog(`[${requestId}] Circuit breaker is ${breaker.getState()}; fail-fast`);
      return {
        ok: false,
        status: 503,
        data: { error: 'CIRCUIT_OPEN', message: 'Залежність тимчасово відключена Circuit Breaker' },
        attemptsUsed,
      };
    }

    attemptsUsed += 1;
    const perAttemptTimeout = Math.min(config.attemptTimeoutMs, remainingTotal);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), perAttemptTimeout);

    try {
      const res = await fetch(`${dependencyUrl}/tariff-quote`, {
        headers: { 'x-request-id': requestId },
        signal: controller.signal,
      });
      clearTimeout(timer);

      const json = (await res.json()) as Record<string, unknown>;
      if (res.ok) {
        breaker.recordSuccess();
        onLog(`[${requestId}] Attempt ${attempt} succeeded (${res.status}), breaker=${breaker.getState()}`);
        return { ok: true, status: 200, data: json, attemptsUsed };
      }

      lastStatus = res.status;
      lastErrorMessage = String(json.message ?? `Upstream status ${res.status}`);
      const retryableHttp = res.status === 502 || res.status === 503 || res.status === 504;

      breaker.recordFailure();
      onLog(
        `[${requestId}] Attempt ${attempt} failed with HTTP ${res.status}, retryable=${retryableHttp}, breaker=${breaker.getState()}`,
      );

      if (!retryableHttp || attempt === config.maxAttempts || breaker.getState() === 'OPEN') {
        return {
          ok: false,
          status: breaker.getState() === 'OPEN' ? 503 : res.status,
          data: { error: 'UPSTREAM_ERROR', message: lastErrorMessage, breaker: breaker.getState() },
          attemptsUsed,
        };
      }
    } catch (err) {
      clearTimeout(timer);
      breaker.recordFailure();
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastErrorMessage = isAbort ? `Timeout after ${perAttemptTimeout}ms` : 'Network failure';
      lastStatus = 504;
      onLog(
        `[${requestId}] Attempt ${attempt} error (${lastErrorMessage}), breaker=${breaker.getState()}`,
      );

      if (attempt === config.maxAttempts || breaker.getState() === 'OPEN') {
        return {
          ok: false,
          status: breaker.getState() === 'OPEN' ? 503 : 504,
          data: { error: 'UPSTREAM_TIMEOUT_OR_ERROR', message: lastErrorMessage, breaker: breaker.getState() },
          attemptsUsed,
        };
      }
    }

    const backoff = config.baseBackoffMs * 2 ** (attempt - 1);
    const jitter = Math.floor(Math.random() * (config.maxJitterMs + 1));
    const sleepMs = Math.min(backoff + jitter, Math.max(0, deadlineAt - Date.now()));
    if (sleepMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, sleepMs));
    }
  }

  return {
    ok: false,
    status: lastStatus,
    data: { error: 'UPSTREAM_ERROR', message: lastErrorMessage },
    attemptsUsed,
  };
}
