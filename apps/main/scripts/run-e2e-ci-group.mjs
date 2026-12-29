#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import path from "node:path";
import {
  e2eCiGroups,
  getE2eCiGroup,
  validateE2eCiGroups,
} from "./e2e-ci-groups.mjs";

const [groupArgument, ...playwrightArguments] = process.argv.slice(2);
const appRoot = path.resolve(import.meta.dirname, "..");
const { assigned } = validateE2eCiGroups({ appRoot });
const files =
  groupArgument === "all"
    ? assigned
    : e2eCiGroups[getE2eCiGroup(groupArgument ?? "")];

const result = spawnSync(
  process.platform === "win32" ? "pnpm.cmd" : "pnpm",
  ["exec", "playwright", "test", ...files, ...playwrightArguments],
  { cwd: appRoot, env: process.env, stdio: "inherit" },
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
