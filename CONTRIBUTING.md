# Contributing

Issues and pull requests are welcome.

1. Use Node.js 22 or later and pnpm 10, then run `pnpm install`.
2. Keep calculations in `src/tools.ts` as pure functions, and user-facing texts in `src/messages/en.json`.
3. Add a test for each change. For a metric, calculate the expected value by hand.
4. Run `pnpm lint && pnpm typecheck && pnpm test` before opening a pull request.
5. Use synthetic data only.
