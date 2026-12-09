import { defineConfig } from "vitest/config";

// The integration test files share one Postgres and one Redis queue. Each file
// starts its own worker, so running files in parallel lets one file's worker
// pick up another file's jobs. Run them one after another.
export default defineConfig({
  test: { fileParallelism: false },
});
