import { findNewestPng, promoteImage } from "./promote-image.mjs";
import { getCounts, getItem, REVIEW_DB_PATH } from "./review-db.mjs";

function getAllArgs(name) {
  const values = [];

  for (let index = 0; index < process.argv.length; index += 1) {
    const arg = process.argv[index];
    const prefix = `${name}=`;

    if (arg.startsWith(prefix)) {
      values.push(arg.slice(prefix.length));
    } else if (arg === name && process.argv[index + 1]) {
      values.push(process.argv[index + 1]);
      index += 1;
    }
  }

  return values;
}

function printUsage() {
  console.error(
    [
      "Usage:",
      "  pnpm main exec node scripts/image-processing/v2-ahs-image-review/promote-codex-native-batch.mjs --pair <queue-id>=<subagent-id> [--pair <queue-id>=<subagent-id> ...]",
      "",
      "Example:",
      "  pnpm main exec node scripts/image-processing/v2-ahs-image-review/promote-codex-native-batch.mjs --pair cr-ahs-123=019... --pair cr-ahs-456=019...",
    ].join("\n"),
  );
}

function parsePair(pair) {
  const separatorIndex = pair.indexOf("=");

  if (separatorIndex < 1 || separatorIndex === pair.length - 1) {
    throw new Error(`Invalid --pair value: ${pair}`);
  }

  return {
    id: pair.slice(0, separatorIndex),
    agentId: pair.slice(separatorIndex + 1),
  };
}

const pairs = getAllArgs("--pair").map(parsePair);

if (!pairs.length) {
  printUsage();
  process.exit(1);
}

const results = [];

for (const { id, agentId } of pairs) {
  const found = findNewestPng(agentId);

  if (!found) {
    results.push({
      id,
      agentId,
      status: "missing",
      message: "No non-empty generated PNG found",
    });
    continue;
  }

  const currentRow = getItem(id);

  if (!currentRow) {
    results.push({
      id,
      agentId,
      status: "missing-row",
      message: "Queue row does not exist",
    });
    continue;
  }

  if (currentRow.codexNativeAgentId !== agentId) {
    results.push({
      id,
      agentId,
      status: "agent-mismatch",
      message: currentRow.codexNativeAgentId
        ? `Assigned to ${currentRow.codexNativeAgentId}`
        : "Queue row has no recorded Codex agent",
    });
    continue;
  }

  try {
    const edited = await promoteImage(id, agentId, found);
    results.push({ id, agentId, status: "promoted", source: found, edited });
  } catch (error) {
    results.push({ id, agentId, status: "failed", message: error.message });
  }
}

console.log(`[v2-image-review] db=${REVIEW_DB_PATH}`);
console.table(results);
console.table(getCounts());

if (results.some((result) => result.status !== "promoted")) {
  process.exitCode = 1;
}
