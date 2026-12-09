import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  // Compile the shared engine package (its catalog is used for the palette and forms).
  transpilePackages: ["@anw/engine", "geist"],
  // Small self-contained server bundle for the Docker image.
  output: "standalone",
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
};

export default config;
