import { appendFileSync } from "node:fs";

import { findMatchingRule, parseRules, type DemandRule } from "./policy";

const apiVersion = "2026-03-10";

interface MainOptions {
  now?: Date;
}

interface GitHubIssue {
  number: number;
  title: string;
  created_at: string;
  pull_request?: unknown;
  reactions?: {
    "+1"?: number;
  };
}

interface GitHubReaction {
  content: string;
}

interface RequestOptions {
  method?: string;
  query?: Record<string, string>;
  body?: unknown;
}

interface RenderValues {
  label: string;
  policy: string;
  reason: string;
  upvotes: string;
}

export async function main(options: MainOptions = {}): Promise<void> {
  const token = input("github-token") || env("GITHUB_TOKEN");
  const repository = requiredEnv("GITHUB_REPOSITORY");
  const [owner, repo] = repository.split("/");

  if (!token) {
    throw new Error(
      "github-token input or GITHUB_TOKEN environment variable is required",
    );
  }

  if (!owner || !repo) {
    throw new Error(
      `GITHUB_REPOSITORY must be in owner/repo format, got "${repository}"`,
    );
  }

  const label = requiredInput("label").trim();
  const issueType = input("issue-type").trim();
  const dryRun = input("dry-run").toLowerCase() === "true";
  const commentTemplate = input("comment");
  const rules = parseRules(
    requiredInput("rules"),
    options.now ?? new Date(),
  );

  info(`Scanning ${repository} for open issues with label "${label}".`);
  if (issueType) {
    info(`Filtering by issue type "${issueType}".`);
  }

  for (const rule of rules) {
    info(
      `${rule.name}: created on or before ${rule.cutoff.toISOString()}; ${rule.reason}.`,
    );
  }

  const issues = await paginate<GitHubIssue>(
    token,
    `/repos/${owner}/${repo}/issues`,
    {
      state: "open",
      labels: label,
      per_page: "100",
      ...(issueType ? { type: issueType } : {}),
    },
  );

  let matchedCount = 0;
  let skippedCount = 0;

  for (const issue of issues) {
    if (issue.pull_request) {
      skippedCount += 1;
      continue;
    }

    const createdAt = new Date(issue.created_at);
    const upvotes = await countUpvotes(token, owner, repo, issue);
    const matchingRule = findMatchingRule(rules, createdAt, upvotes);

    if (!matchingRule) {
      skippedCount += 1;
      continue;
    }

    matchedCount += 1;
    info(
      `${dryRun ? "Would close" : "Closing"} #${issue.number} "${issue.title}": created ${issue.created_at}, ${upvotes} upvotes, matched ${matchingRule.name}.`,
    );

    if (dryRun) {
      continue;
    }

    await commentAndCloseIssue({
      commentTemplate,
      issue,
      label,
      owner,
      repo,
      rule: matchingRule,
      token,
      upvotes,
    });
  }

  summary([
    ["Matched issues", String(matchedCount)],
    ["Skipped issues", String(skippedCount)],
    ["Dry run", String(dryRun)],
    ["Required label", label],
    ["Issue type", issueType || "not filtered"],
  ]);
}

async function commentAndCloseIssue({
  commentTemplate,
  issue,
  label,
  owner,
  repo,
  rule,
  token,
  upvotes,
}: {
  commentTemplate: string;
  issue: GitHubIssue;
  label: string;
  owner: string;
  repo: string;
  rule: DemandRule;
  token: string;
  upvotes: number;
}): Promise<void> {
  if (commentTemplate.trim()) {
    await request(
      token,
      `/repos/${owner}/${repo}/issues/${issue.number}/comments`,
      {
        method: "POST",
        body: {
          body: renderComment(commentTemplate, {
            label,
            policy: rule.name,
            reason: rule.reason,
            upvotes: String(upvotes),
          }),
        },
      },
    );
  }

  await request(token, `/repos/${owner}/${repo}/issues/${issue.number}`, {
    method: "PATCH",
    body: {
      state: "closed",
      state_reason: "not_planned",
    },
  });
}

export async function countUpvotes(
  token: string,
  owner: string,
  repo: string,
  issue: GitHubIssue,
): Promise<number> {
  const summarizedUpvotes = issue.reactions?.["+1"];
  if (
    typeof summarizedUpvotes === "number" &&
    Number.isInteger(summarizedUpvotes)
  ) {
    return summarizedUpvotes;
  }

  const reactions = await paginate<GitHubReaction>(
    token,
    `/repos/${owner}/${repo}/issues/${issue.number}/reactions`,
    {
      content: "+1",
      per_page: "100",
    },
  );

  return reactions.length;
}

export async function paginate<T>(
  token: string,
  path: string,
  query: Record<string, string> = {},
): Promise<T[]> {
  const results: T[] = [];
  let page = 1;

  while (true) {
    const pageResults = await request<T[]>(token, path, {
      query: {
        ...query,
        page: String(page),
      },
    });

    results.push(...pageResults);

    if (pageResults.length < Number(query.per_page ?? 100)) {
      return results;
    }

    page += 1;
  }
}

export async function request<T = unknown>(
  token: string,
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const url = new URL(`https://api.github.com${path}`);

  for (const [key, value] of Object.entries(options.query ?? {})) {
    url.searchParams.set(key, value);
  }

  const response = await fetch(url, {
    method: options.method ?? "GET",
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "x-github-api-version": apiVersion,
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `GitHub API ${response.status} ${response.statusText} for ${url}: ${body}`,
    );
  }

  if (response.status === 204) {
    return null as T;
  }

  return response.json() as Promise<T>;
}

export function renderComment(template: string, values: RenderValues): string {
  return template.replace(
    /\{\{(label|policy|reason|upvotes)\}\}/g,
    (_match, key: keyof RenderValues) => values[key],
  );
}

function input(name: string): string {
  return process.env[`INPUT_${name.toUpperCase()}`] ?? "";
}

function requiredInput(name: string): string {
  const value = input(name);
  if (!value) {
    throw new Error(`${name} input is required`);
  }

  return value;
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required`);
  }

  return value;
}

function env(name: string, fallback = ""): string {
  return process.env[name] ?? fallback;
}

function info(message: string): void {
  console.log(`::notice::${message}`);
}

function summary(rows: Array<[string, string]>): void {
  const output = [
    "## Low Demand Closer",
    "",
    "| Metric | Value |",
    "| --- | --- |",
    ...rows.map(
      ([key, value]) => `| ${escapeTable(key)} | ${escapeTable(value)} |`,
    ),
    "",
  ].join("\n");

  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, output);
    return;
  }

  console.log(output);
}

function escapeTable(value: string): string {
  return value.replace(/\|/g, "\\|");
}

if (require.main === module) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
