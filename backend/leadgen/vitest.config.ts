import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // Minimal env so config-reading modules never fail during tests.
    env: {
      DATABASE_URL: "postgresql://test:test@localhost:5432/test",
      CONTACT_EMAIL: "test@example.com",
      LOG_LEVEL: "silent",
    },
  },
});
