import { defineConfig } from "tsup";

// Bundles our own code plus the workspace engine package into dist/.
// npm dependencies stay external and are installed in the Docker image.
export default defineConfig({
  entry: ["src/api.ts", "src/worker.ts", "src/migrate.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  noExternal: ["@anw/engine"],
  clean: true,
  sourcemap: true,
});
