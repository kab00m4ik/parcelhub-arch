export type OptimizationDirection = 'min' | 'max';

export interface Criterion {
  key: string;
  label: string;
  unit: string;
  direction: OptimizationDirection;
  origin: 'synthetic' | 'measured' | 'reference';
}

export interface Alternative {
  id: string;
  name: string;
  metrics: Record<string, number>;
}

export interface WeightProfile {
  name: string;
  description: string;
  weights: Record<string, number>;
}

export interface EvaluatedAlternative {
  id: string;
  name: string;
  normalizedLosses: Record<string, number>;
  integralScoreJ: number;
}

const criteria: Criterion[] = [
  {
    key: 'latency_p95',
    label: 'Час відповіді p95',
    unit: 'мс',
    direction: 'min',
    origin: 'synthetic',
  },
  {
    key: 'availability',
    label: 'Очікувана доступність',
    unit: '%',
    direction: 'max',
    origin: 'synthetic',
  },
  {
    key: 'monthly_cost',
    label: 'Місячні витрати',
    unit: 'USD/міс',
    direction: 'min',
    origin: 'synthetic',
  },
  {
    key: 'ops_complexity',
    label: 'Складність супроводу',
    unit: 'бали (1..10)',
    direction: 'min',
    origin: 'synthetic',
  },
];

const alternatives: Alternative[] = [
  {
    id: 'Alt-A',
    name: 'Single-Node Modular Monolith (SQLite + RabbitMQ)',
    metrics: {
      latency_p95: 65,
      availability: 99.2,
      monthly_cost: 25,
      ops_complexity: 2,
    },
  },
  {
    id: 'Alt-B',
    name: 'Cloud HA Modular Monolith (2x App + Managed PostgreSQL/RabbitMQ)',
    metrics: {
      latency_p95: 95,
      availability: 99.8,
      monthly_cost: 140,
      ops_complexity: 5,
    },
  },
  {
    id: 'Alt-C',
    name: 'Distributed Microservices (Separate Services & DBs)',
    metrics: {
      latency_p95: 175,
      availability: 99.7,
      monthly_cost: 320,
      ops_complexity: 9,
    },
  },
];

const weightProfiles: WeightProfile[] = [
  {
    name: 'W_MVP',
    description: 'Профіль 1: Мінімальний бюджет та швидкий запуск MVP',
    weights: {
      latency_p95: 0.25,
      availability: 0.15,
      monthly_cost: 0.35,
      ops_complexity: 0.25,
    },
  },
  {
    name: 'W_PRODUCTION_HA',
    description: 'Профіль 2: Висока доступність та продуктова надійність',
    weights: {
      latency_p95: 0.25,
      availability: 0.45,
      monthly_cost: 0.15,
      ops_complexity: 0.15,
    },
  },
];

function validateWeights(profile: WeightProfile, criteriaList: Criterion[]): void {
  let sum = 0;
  for (const c of criteriaList) {
    const w = profile.weights[c.key] ?? 0;
    if (w < 0) {
      throw new Error(`Від'ємна вага для критерію ${c.key} у профілі ${profile.name}`);
    }
    sum += w;
  }
  if (Math.abs(sum - 1) > 1e-9) {
    throw new Error(`Сума ваг у профілі ${profile.name} дорівнює ${sum}, очікується 1.0`);
  }
}

export function evaluateAlternatives(
  alts: Alternative[],
  crits: Criterion[],
  profile: WeightProfile,
): EvaluatedAlternative[] {
  validateWeights(profile, crits);

  const bounds: Record<string, { min: number; max: number }> = {};
  for (const c of crits) {
    const values = alts.map((a) => a.metrics[c.key]);
    bounds[c.key] = {
      min: Math.min(...values),
      max: Math.max(...values),
    };
  }

  const results = alts.map((alt) => {
    const normalizedLosses: Record<string, number> = {};
    let integralScoreJ = 0;

    for (const c of crits) {
      const val = alt.metrics[c.key];
      const { min, max } = bounds[c.key];
      let loss = 0;

      if (max !== min) {
        loss = c.direction === 'min' ? (val - min) / (max - min) : (max - val) / (max - min);
      }

      normalizedLosses[c.key] = Number(loss.toFixed(4));
      integralScoreJ += (profile.weights[c.key] ?? 0) * loss;
    }

    return {
      id: alt.id,
      name: alt.name,
      normalizedLosses,
      integralScoreJ: Number(integralScoreJ.toFixed(4)),
    };
  });

  return results.sort((a, b) => a.integralScoreJ - b.integralScoreJ);
}

function run(): void {
  console.log('=== ParcelHub: Багатометрикове оцінювання конфігурацій (ЛР №4) ===\n');

  for (const profile of weightProfiles) {
    console.log(`${profile.description} [${profile.name}]`);
    console.log('Ваги:', profile.weights);

    const ranked = evaluateAlternatives(alternatives, criteria, profile);
    console.table(
      ranked.map((r, index) => ({
        Rank: index + 1,
        ID: r.id,
        Configuration: r.name,
        ...r.normalizedLosses,
        J_Score: r.integralScoreJ,
      })),
    );

    const bestScore = ranked[0].integralScoreJ;
    const winners = ranked.filter((r) => Math.abs(r.integralScoreJ - bestScore) < 1e-9);
    console.log(
      `Найкращий вибір (мінімальне J): ${winners.map((w) => `${w.id} (J=${w.integralScoreJ})`).join(', ')}\n`,
    );
  }
}

run();
