import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // Mirrors the tsconfig path alias so route handlers can be imported in tests.
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    // The `.db.test.ts` suites boot a real Postgres in WASM (PGlite) and apply
    // every migration in `beforeAll`. That alone runs ~10s on a warm machine —
    // right at vitest's default hookTimeout — so under parallel load the hook
    // was timing out rather than failing on anything real. Give DB setup room.
    hookTimeout: 60_000,
    testTimeout: 30_000,
    // Coverage spans everything that runs on the server: the library core, API
    // route handlers, the proxy and sign-in. React pages and one-off scripts are
    // out of scope.
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "text", "json-summary", "html", "lcov"],
      reportsDirectory: "./coverage",
      include: ["src/lib/**/*.ts", "src/app/api/**/*.ts", "src/proxy.ts"],
      exclude: [
        "**/*.test.ts",
        "src/test/**",
        "**/*.d.ts",
      ],
      // Enforced so the number can't quietly rot. Set just under the current
      // measurement (87.6 stmts / 89.1 lines / 80.0 branches / 87.5 funcs) —
      // close enough to catch a real regression, with enough slack that an
      // ordinary refactor doesn't fail CI on rounding.
      thresholds: {
        statements: 86,
        lines: 88,
        branches: 79,
        functions: 86,
      },
    },
  },
});
