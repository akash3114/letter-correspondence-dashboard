/**
 * Test-only defaults. Vitest loads this before any test module so Better Auth
 * configuration never reads a real secret or a production origin in tests.
 */
export const BETTER_AUTH_TEST_SECRET =
  "test-only-better-auth-secret-000000000000";
export const BETTER_AUTH_TEST_URL = "http://localhost:3000";

process.env.BETTER_AUTH_SECRET ||= BETTER_AUTH_TEST_SECRET;
process.env.BETTER_AUTH_URL ||= BETTER_AUTH_TEST_URL;
