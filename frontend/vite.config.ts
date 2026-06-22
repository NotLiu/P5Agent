import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { execSync } from "child_process";

function getCommitSha(): string {
  // In Docker builds, VITE_COMMIT_SHA is set from the COMMIT_SHA build arg.
  // In local dev / CI, fall back to reading git directly.
  if (process.env.VITE_COMMIT_SHA) return process.env.VITE_COMMIT_SHA;
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf-8" }).trim();
  } catch {
    return "dev";
  }
}

export default defineConfig({
  plugins: [react()],
  define: {
    __COMMIT_SHA__: JSON.stringify(getCommitSha()),
  },
  server: {
    port: 5173,
  },
});
