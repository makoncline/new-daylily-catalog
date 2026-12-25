import { readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { issuePreview } from "../src/server/catalog-importer/preview.ts";

async function main() {
  const [input, base, output] = process.argv.slice(2);
  const url = base && URL.parse(base);
  if (
    !input ||
    !output ||
    !url ||
    url.origin !== base ||
    url.protocol !== "http:" ||
    !url.port ||
    !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
  ) {
    throw new Error("Use an input file, loopback origin and new output file.");
  }

  if ((await stat(input)).size > 10 * 1024 * 1024)
    throw new Error("File too large.");
  const result = await issuePreview(JSON.parse(await readFile(input, "utf8")));
  try {
    const link = `${base}/playground?catalog=${result.token}`;
    const access = [
      `[Open the unlisted local catalog](${link})`,
      "",
      "Keep this link on this computer. Anyone with access to this server and link can view the public price sheet. The link grants no account rights.",
      "",
      `${result.count} rows. Expires ${new Date(result.expiresAt).toISOString()}.`,
      "",
      `The measurement ID is \`${result.previewId}\``,
      "",
      `To revoke access, delete \`${await realpath(result.path)}\`.`,
      "",
    ].join("\n");
    await writeFile(output, access, { flag: "wx", mode: 0o600 });
  } catch (error) {
    await rm(result.path, { force: true });
    throw error;
  }
}

main().catch(() => {
  console.error(
    "Could not issue the preview. Check the catalog, the local HTTP origin, and the new access file path.",
  );
  process.exitCode = 1;
});
