export type RuleOperator = '<' | '<=';

export interface DemandRule {
  months: number;
  upvotes: number;
  operator: RuleOperator;
  name: string;
  cutoff: Date;
  reason: string;
}

export function subtractMonths(date: Date, months: number): Date {
  const result = new Date(date);
  const originalDay = result.getUTCDate();

  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() - months);

  const lastDayOfTargetMonth = new Date(Date.UTC(
    result.getUTCFullYear(),
    result.getUTCMonth() + 1,
    0,
  )).getUTCDate();

  result.setUTCDate(Math.min(originalDay, lastDayOfTargetMonth));
  return result;
}

export function parseRules(value: string, now = new Date()): DemandRule[] {
  let parsed: unknown;

  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error(`rules must be valid JSON: ${errorMessage(error)}`);
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('rules must be a non-empty JSON array');
  }

  return parsed
    .map((rule, index) => normalizeRule(rule, index, now))
    .sort((a, b) => b.months - a.months);
}

function normalizeRule(rule: unknown, index: number, now: Date): DemandRule {
  if (!isRecord(rule)) {
    throw new Error(`rules[${index}] must be an object`);
  }

  const months = Number(rule.months);
  const upvotes = Number(rule.upvotes);
  const operator = typeof rule.operator === 'string' ? rule.operator : '<=';

  if (!Number.isInteger(months) || months < 1) {
    throw new Error(`rules[${index}].months must be a positive integer`);
  }

  if (!Number.isInteger(upvotes) || upvotes < 0) {
    throw new Error(`rules[${index}].upvotes must be a non-negative integer`);
  }

  if (!isRuleOperator(operator)) {
    throw new Error(`rules[${index}].operator must be "<" or "<="`);
  }

  return {
    months,
    upvotes,
    operator,
    name: `${months}-month policy`,
    cutoff: subtractMonths(now, months),
    reason: `it is at least ${months} months old and has ${operator === '<' ? 'fewer than' : 'no more than'} ${upvotes} upvotes`,
  };
}

export function matchesRule(rule: DemandRule, createdAt: Date, upvotes: number): boolean {
  const oldEnough = createdAt <= rule.cutoff;
  const lowEnoughDemand = rule.operator === '<'
    ? upvotes < rule.upvotes
    : upvotes <= rule.upvotes;

  return oldEnough && lowEnoughDemand;
}

export function findMatchingRule(rules: DemandRule[], createdAt: Date, upvotes: number): DemandRule | null {
  return rules.find((rule) => matchesRule(rule, createdAt, upvotes)) ?? null;
}

function isRuleOperator(value: string): value is RuleOperator {
  return value === '<' || value === '<=';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
