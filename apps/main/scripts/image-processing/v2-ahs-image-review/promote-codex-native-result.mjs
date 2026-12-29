import { findNewestPng, promoteImage } from "./promote-image.mjs";
import { getCounts, getItem, REVIEW_DB_PATH } from "./review-db.mjs";

function getArg(name) {
  const prefix = `${name}=`;
  const inline = process.argv.find((arg) => arg.startsWith(prefix));

  if (inline) {
    return inline.slice(prefix.length);
  }

  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : null;
}

function printUsage() {
  console.error(
    [
      "Usage:",
      "  pnpm main exec node scripts/image-processing/v2-ahs-image-review/promote-codex-native-result.mjs --id <queue-id> --agent <subagent-id>",
      "  pnpm main exec node scripts/image-processing/v2-ahs-image-review/promote-codex-native-result.mjs --id <queue-id> --src <generated-png>",
    ].join("\n"),
  );
}

const id = getArg("--id");
const agentId = getArg("--agent");
const explicitSource = getArg("--src");

if (!id || (!agentId && !explicitSource)) {
  printUsage();
  process.exit(1);
}

const sourcePath = explicitSource ?? findNewestPng(agentId);

if (!sourcePath)
  throw new Error(`No non-empty generated PNG found for ${agentId}`);
const editedPath = await promoteImage(id, agentId, sourcePath);

console.log(`[v2-image-review] promoted ${id}`);
console.log(`[v2-image-review] source=${sourcePath}`);
console.log(`[v2-image-review] edited=${editedPath}`);
console.log(`[v2-image-review] db=${REVIEW_DB_PATH}`);
console.table([getItem(id)]);
console.table(getCounts());
