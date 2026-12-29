import { existsSync } from "node:fs";
import {
  mkdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { issuePreview } from "../src/server/catalog-importer/preview.ts";

async function stage() {
  const [mode, input, output] = process.argv.slice(2);
  if (process.argv.length !== 5 || mode !== "--production" || !input || !output)
    throw new Error();
  const file = await stat(input);
  if (!file.isFile() || file.size > 10 * 1024 * 1024) throw new Error();
  const source = JSON.parse(await readFile(input, "utf8"));

  const parent = await realpath(dirname(output));
  const root = resolve(import.meta.dirname, "../../..");
  for (let dir = parent; ; dir = dirname(dir)) {
    if (dir === root || existsSync(join(dir, ".git"))) throw new Error();
    if (dir === dirname(dir)) break;
  }

  const directory = join(parent, basename(output));
  await mkdir(directory, { mode: 0o700 });
  try {
    const result = await issuePreview(source, directory);
    const access = [
      `https://daylilycatalog.com/playground?catalog=${result.token}`,
      "",
      `Preview ID: ${result.previewId}`,
      `Expires: ${new Date(result.expiresAt).toISOString()}`,
      "Send this unlisted link directly to the grower. A forwarded copy also works.",
      `Transfer only ${basename(result.path)}. Delete the server copy to revoke access.`,
      "",
    ].join("\n");
    await writeFile(join(directory, "access.md"), access, {
      flag: "wx",
      mode: 0o600,
    });
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}

stage().catch(() => {
  console.error(
    "Cannot stage the catalog. Use --production, a valid input file and a new directory outside Git.",
  );
  process.exitCode = 1;
});
