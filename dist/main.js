"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.main = main;
exports.countUpvotes = countUpvotes;
exports.paginate = paginate;
exports.request = request;
exports.renderComment = renderComment;
const node_fs_1 = require("node:fs");
const policy_1 = require("./policy");
const apiVersion = "2026-03-10";
async function main(options = {}) {
    const token = input("github-token") || env("GITHUB_TOKEN");
    const repository = requiredEnv("GITHUB_REPOSITORY");
    const [owner, repo] = repository.split("/");
    if (!token) {
        throw new Error("github-token input or GITHUB_TOKEN environment variable is required");
    }
    if (!owner || !repo) {
        throw new Error(`GITHUB_REPOSITORY must be in owner/repo format, got "${repository}"`);
    }
    const label = requiredInput("label").trim();
    const issueType = input("issue-type").trim();
    const dryRun = input("dry-run").toLowerCase() === "true";
    const commentTemplate = input("comment");
    const rules = (0, policy_1.parseRules)(requiredInput("rules"), options.now ?? new Date());
    info(`Scanning ${repository} for open issues with label "${label}".`);
    if (issueType) {
        info(`Filtering by issue type "${issueType}".`);
    }
    for (const rule of rules) {
        info(`${rule.name}: created on or before ${rule.cutoff.toISOString()}; ${rule.reason}.`);
    }
    const issues = await paginate(token, `/repos/${owner}/${repo}/issues`, {
        state: "open",
        labels: label,
        per_page: "100",
        ...(issueType ? { type: issueType } : {}),
    });
    let matchedCount = 0;
    let skippedCount = 0;
    for (const issue of issues) {
        if (issue.pull_request) {
            skippedCount += 1;
            continue;
        }
        const createdAt = new Date(issue.created_at);
        const upvotes = await countUpvotes(token, owner, repo, issue);
        const matchingRule = (0, policy_1.findMatchingRule)(rules, createdAt, upvotes);
        if (!matchingRule) {
            skippedCount += 1;
            continue;
        }
        matchedCount += 1;
        info(`${dryRun ? "Would close" : "Closing"} #${issue.number} "${issue.title}": created ${issue.created_at}, ${upvotes} upvotes, matched ${matchingRule.name}.`);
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
async function commentAndCloseIssue({ commentTemplate, issue, label, owner, repo, rule, token, upvotes, }) {
    if (commentTemplate.trim()) {
        await request(token, `/repos/${owner}/${repo}/issues/${issue.number}/comments`, {
            method: "POST",
            body: {
                body: renderComment(commentTemplate, {
                    label,
                    policy: rule.name,
                    reason: rule.reason,
                    upvotes: String(upvotes),
                }),
            },
        });
    }
    await request(token, `/repos/${owner}/${repo}/issues/${issue.number}`, {
        method: "PATCH",
        body: {
            state: "closed",
            state_reason: "not_planned",
        },
    });
}
async function countUpvotes(token, owner, repo, issue) {
    const summarizedUpvotes = issue.reactions?.["+1"];
    if (typeof summarizedUpvotes === "number" &&
        Number.isInteger(summarizedUpvotes)) {
        return summarizedUpvotes;
    }
    const reactions = await paginate(token, `/repos/${owner}/${repo}/issues/${issue.number}/reactions`, {
        content: "+1",
        per_page: "100",
    });
    return reactions.length;
}
async function paginate(token, path, query = {}) {
    const results = [];
    let page = 1;
    while (true) {
        const pageResults = await request(token, path, {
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
async function request(token, path, options = {}) {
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
        throw new Error(`GitHub API ${response.status} ${response.statusText} for ${url}: ${body}`);
    }
    if (response.status === 204) {
        return null;
    }
    return response.json();
}
function renderComment(template, values) {
    return template.replace(/\{\{(label|policy|reason|upvotes)\}\}/g, (_match, key) => values[key]);
}
function input(name) {
    return process.env[`INPUT_${name.toUpperCase()}`] ?? "";
}
function requiredInput(name) {
    const value = input(name);
    if (!value) {
        throw new Error(`${name} input is required`);
    }
    return value;
}
function requiredEnv(name) {
    const value = process.env[name];
    if (!value) {
        throw new Error(`${name} is required`);
    }
    return value;
}
function env(name, fallback = "") {
    return process.env[name] ?? fallback;
}
function info(message) {
    console.log(`::notice::${message}`);
}
function summary(rows) {
    const output = [
        "## Low Demand Closer",
        "",
        "| Metric | Value |",
        "| --- | --- |",
        ...rows.map(([key, value]) => `| ${escapeTable(key)} | ${escapeTable(value)} |`),
        "",
    ].join("\n");
    if (process.env.GITHUB_STEP_SUMMARY) {
        (0, node_fs_1.appendFileSync)(process.env.GITHUB_STEP_SUMMARY, output);
        return;
    }
    console.log(output);
}
function escapeTable(value) {
    return value.replace(/\|/g, "\\|");
}
if (require.main === module) {
    main().catch((error) => {
        console.error(error);
        process.exitCode = 1;
    });
}
