const assert = require('node:assert/strict');
const test = require('node:test');

const {
  findMatchingRule,
  parseRules,
  subtractMonths,
} = require('../dist/policy');

test('subtractMonths clamps to the last day of shorter months', () => {
  const result = subtractMonths(new Date('2026-03-31T12:00:00.000Z'), 1);

  assert.equal(result.toISOString(), '2026-02-28T12:00:00.000Z');
});

test('findMatchingRule matches 6 month policy with 5 or fewer upvotes', () => {
  const rules = parseRules('[{"months":6,"upvotes":5,"operator":"<="},{"months":12,"upvotes":10,"operator":"<"}]', new Date('2026-06-16T00:00:00.000Z'));
  const match = findMatchingRule(rules, new Date('2025-12-16T00:00:00.000Z'), 5);

  assert.equal(match.name, '6-month policy');
});

test('findMatchingRule does not match 6 month policy with more than 5 upvotes', () => {
  const rules = parseRules('[{"months":6,"upvotes":5,"operator":"<="},{"months":12,"upvotes":10,"operator":"<"}]', new Date('2026-06-16T00:00:00.000Z'));
  const match = findMatchingRule(rules, new Date('2025-12-16T00:00:00.000Z'), 6);

  assert.equal(match, null);
});

test('findMatchingRule matches 12 month policy with fewer than 10 upvotes', () => {
  const rules = parseRules('[{"months":6,"upvotes":5,"operator":"<="},{"months":12,"upvotes":10,"operator":"<"}]', new Date('2026-06-16T00:00:00.000Z'));
  const match = findMatchingRule(rules, new Date('2025-06-16T00:00:00.000Z'), 9);

  assert.equal(match.name, '12-month policy');
});

test('findMatchingRule does not match 12 month policy with exactly 10 upvotes', () => {
  const rules = parseRules('[{"months":6,"upvotes":5,"operator":"<="},{"months":12,"upvotes":10,"operator":"<"}]', new Date('2026-06-16T00:00:00.000Z'));
  const match = findMatchingRule(rules, new Date('2025-06-16T00:00:00.000Z'), 10);

  assert.equal(match, null);
});
