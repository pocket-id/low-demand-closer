"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.subtractMonths = subtractMonths;
exports.parseRules = parseRules;
exports.matchesRule = matchesRule;
exports.findMatchingRule = findMatchingRule;
function subtractMonths(date, months) {
    const result = new Date(date);
    const originalDay = result.getUTCDate();
    result.setUTCDate(1);
    result.setUTCMonth(result.getUTCMonth() - months);
    const lastDayOfTargetMonth = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
    result.setUTCDate(Math.min(originalDay, lastDayOfTargetMonth));
    return result;
}
function parseRules(value, now = new Date()) {
    let parsed;
    try {
        parsed = JSON.parse(value);
    }
    catch (error) {
        throw new Error(`rules must be valid JSON: ${errorMessage(error)}`);
    }
    if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new Error('rules must be a non-empty JSON array');
    }
    return parsed
        .map((rule, index) => normalizeRule(rule, index, now))
        .sort((a, b) => b.months - a.months);
}
function normalizeRule(rule, index, now) {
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
function matchesRule(rule, createdAt, upvotes) {
    const oldEnough = createdAt <= rule.cutoff;
    const lowEnoughDemand = rule.operator === '<'
        ? upvotes < rule.upvotes
        : upvotes <= rule.upvotes;
    return oldEnough && lowEnoughDemand;
}
function findMatchingRule(rules, createdAt, upvotes) {
    return rules.find((rule) => matchesRule(rule, createdAt, upvotes)) ?? null;
}
function isRuleOperator(value) {
    return value === '<' || value === '<=';
}
function isRecord(value) {
    return typeof value === 'object' && value !== null;
}
function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
