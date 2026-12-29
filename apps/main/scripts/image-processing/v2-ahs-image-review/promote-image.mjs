import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { validateGeneratedPng } from "./image-validation.mjs";
import { getItem, REVIEW_EDITED_DIR, updateStatus } from "./review-db.mjs";

const generatedRoot = path.resolve(
  process.env.CODEX_GENERATED_IMAGES_ROOT ||
    path.join(os.homedir(), ".codex", "generated_images"),
);

export function findNewestPng(agentId, root = generatedRoot) {
  const directory = path.join(root, agentId);
  if (!fs.existsSync(directory)) return null;
  const images = fs
    .readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".png"))
    .map((entry) => path.join(directory, entry.name))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  // An empty result is a failed generation, not a missing session.
  return images.find((file) => fs.statSync(file).size > 0) ?? images[0] ?? null;
}

export async function promoteImage(id, agentId, sourcePath) {
  const bytes = await fs.promises.readFile(sourcePath);
  await validateGeneratedPng(bytes);

  const row = getItem(id);
  if (!row) throw new Error(`Queue row does not exist: ${id}`);
  if (agentId && row.codexNativeAgentId !== agentId) {
    throw new Error(`Queue row ${id} has a different Codex agent`);
  }

  const editedPath = path.join(REVIEW_EDITED_DIR, `${id}.png`);
  const temporaryPath = `${editedPath}.${process.pid}.part`;
  try {
    fs.writeFileSync(temporaryPath, bytes);
    fs.renameSync(temporaryPath, editedPath);
  } finally {
    fs.rmSync(temporaryPath, { force: true });
  }
  if (
    !updateStatus(id, "review", {
      editedPath,
      lastError: null,
      promptVersion: "codex-native-imagegen-v1-square",
    })
  ) {
    throw new Error(`Failed to update queue row: ${id}`);
  }
  return editedPath;
}
