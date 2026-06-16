const assert = require('node:assert/strict');
const test = require('node:test');

const { main } = require('../dist/main');

const defaultRules = '[{"months":6,"upvotes":5,"operator":"<="},{"months":12,"upvotes":10,"operator":"<"}]';
const commentTemplate = 'Matched {{policy}} because {{reason}} with {{upvotes}} upvotes and label {{label}}.';

test('dry run finds matching issues without commenting or closing', async () => {
  const calls = [];

  await withEnv({
    GITHUB_REPOSITORY: 'pocket-id/pocket-id',
    'INPUT_GITHUB-TOKEN': 'test-token',
    INPUT_LABEL: 'needs more upvotes',
    'INPUT_ISSUE-TYPE': 'Feature',
    INPUT_RULES: defaultRules,
    'INPUT_DRY-RUN': 'true',
    'INPUT_CLOSE-REASON': 'not_planned',
    INPUT_COMMENT: commentTemplate,
  }, async () => {
    await withFetch(calls, async (url, options) => {
      assert.equal(options.method ?? 'GET', 'GET');
      assert.equal(url.pathname, '/repos/pocket-id/pocket-id/issues');
      assert.equal(url.searchParams.get('labels'), 'needs more upvotes');
      assert.equal(url.searchParams.get('type'), 'Feature');

      return jsonResponse([
        issue({ number: 1, createdAt: '2025-12-16T00:00:00.000Z', upvotes: 5 }),
        issue({ number: 2, createdAt: '2025-12-16T00:00:00.000Z', upvotes: 6 }),
        issue({ number: 3, createdAt: '2025-06-16T00:00:00.000Z', upvotes: 9 }),
        issue({ number: 4, createdAt: '2025-06-16T00:00:00.000Z', upvotes: 0, pullRequest: true }),
      ]);
    }, () => main({ now: new Date('2026-06-16T00:00:00.000Z') }));
  });

  assert.equal(calls.length, 1);
  assert.equal(calls.filter((call) => call.method !== 'GET').length, 0);
});

test('matching issue is commented and closed outside dry run', async () => {
  const calls = [];

  await withEnv({
    GITHUB_REPOSITORY: 'pocket-id/pocket-id',
    'INPUT_GITHUB-TOKEN': 'test-token',
    INPUT_LABEL: 'needs more upvotes',
    'INPUT_ISSUE-TYPE': 'Feature',
    INPUT_RULES: defaultRules,
    'INPUT_DRY-RUN': 'false',
    'INPUT_CLOSE-REASON': 'not_planned',
    INPUT_COMMENT: commentTemplate,
  }, async () => {
    await withFetch(calls, async (url, options) => {
      // Mock the issue list returned by GitHub.
      if (url.pathname === '/repos/pocket-id/pocket-id/issues') {
        return jsonResponse([
          issue({ number: 1, createdAt: '2025-12-16T00:00:00.000Z' }),
        ]);
      }

      // Mock 5 upvotes for the issue when the issue summary does not include reactions.
      if (url.pathname === '/repos/pocket-id/pocket-id/issues/1/reactions') {
        return jsonResponse([
          { content: '+1' },
          { content: '+1' },
          { content: '+1' },
          { content: '+1' },
          { content: '+1' },
        ]);
      }

      // Assert comment content and mock comment creation
      if (url.pathname === '/repos/pocket-id/pocket-id/issues/1/comments') {
        assert.equal(options.method, 'POST');
        const body = JSON.parse(options.body);
        assert.match(body.body, /Matched 6-month policy/);
        assert.match(body.body, /5 upvotes/);
        return jsonResponse({ id: 1 });
      }

      // Assert issue closure and mock issue update
      if (url.pathname === '/repos/pocket-id/pocket-id/issues/1') {
        assert.equal(options.method, 'PATCH');
        assert.deepEqual(JSON.parse(options.body), {
          state: 'closed',
          state_reason: 'not_planned',
        });
        return jsonResponse({ number: 1, state: 'closed' });
      }

      throw new Error(`Unexpected request: ${options.method ?? 'GET'} ${url}`);
    }, () => main({ now: new Date('2026-06-16T00:00:00.000Z') }));
  });

  assert.deepEqual(
    calls.map((call) => `${call.method} ${call.pathname}`),
    [
      'GET /repos/pocket-id/pocket-id/issues',
      'GET /repos/pocket-id/pocket-id/issues/1/reactions',
      'POST /repos/pocket-id/pocket-id/issues/1/comments',
      'PATCH /repos/pocket-id/pocket-id/issues/1',
    ],
  );
});

function issue({
  number,
  createdAt,
  upvotes,
  pullRequest = false,
}) {
  return {
    number,
    title: `Issue ${number}`,
    created_at: createdAt,
    reactions: Number.isInteger(upvotes) ? { '+1': upvotes } : undefined,
    ...(pullRequest ? { pull_request: {} } : {}),
  };
}

async function withEnv(values, callback) {
  const previousValues = new Map();

  for (const [key, value] of Object.entries(values)) {
    previousValues.set(key, process.env[key]);
    process.env[key] = value;
  }

  try {
    await callback();
  } finally {
    for (const [key, value] of previousValues) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

async function withFetch(calls, handler, callback) {
  const previousFetch = global.fetch;

  global.fetch = async (input, options = {}) => {
    const url = new URL(input);
    calls.push({
      method: options.method ?? 'GET',
      pathname: url.pathname,
      search: url.search,
    });

    return handler(url, options);
  };

  try {
    await callback();
  } finally {
    global.fetch = previousFetch;
  }
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
    },
  });
}
