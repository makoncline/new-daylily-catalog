import { readFile } from "node:fs/promises";
import sharp from "sharp";

export class InvalidImageError extends Error {}

/** @param {string} filePath */
export async function validateSourceImage(filePath) {
  const bytes = await readFile(filePath);
  try {
    const image = sharp(bytes);
    const { width, height, format } = await image.metadata();
    if (format === "svg" || !(width >= 32 && height >= 32)) {
      throw new InvalidImageError(
        `Unusable source image: ${format} ${width}x${height}`,
      );
    }
    // Reading metadata alone can succeed on a truncated image.
    await image.stats();
  } catch (error) {
    if (error instanceof InvalidImageError) throw error;
    throw new InvalidImageError(`Cannot decode source image: ${error}`);
  }
}

/** @param {Buffer} bytes */
export async function validateGeneratedPng(bytes) {
  if (bytes.length === 0)
    throw new InvalidImageError("No non-empty generated PNG found");
  try {
    const image = sharp(bytes);
    const { width, height, format } = await image.metadata();
    if (format !== "png" || !(width >= 256 && height >= 256)) {
      throw new InvalidImageError(
        `Unusable generated image: ${format} ${width}x${height}`,
      );
    }
    const { data, info } = await image
      .flatten()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const { channels } = await sharp(data, { raw: info }).stats();
    if (channels.every((channel) => channel.stdev < 1)) {
      throw new InvalidImageError("Generated image is blank or nearly uniform");
    }
  } catch (error) {
    if (error instanceof InvalidImageError) throw error;
    throw new InvalidImageError(`Cannot decode generated PNG: ${error}`);
  }
}
