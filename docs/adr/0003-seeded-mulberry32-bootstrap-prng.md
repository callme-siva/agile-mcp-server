# ADR 0003: Seeded Mulberry32 PRNG for Reproducible Bootstrap Forecasting

## Status
Accepted

## Context
Monte Carlo delivery forecasting (`forecast_how_many` and `forecast_when`) samples with replacement from historical throughput to simulate delivery outcomes across thousands of trials.

In development, testing, and automated evaluation, unseeded random number generation causes flaky test assertions, non-reproducible reports, and unpredictable client tool calls. Furthermore, browsers and Node.js environments do not provide built-in seeding for `Math.random()`.

## Decision
We implement `mulberry32`, a compact 32-bit pseudo-random number generator:
- Accepts an integer seed (defaulting to `0`).
- Provides deterministic pseudo-random floats in the interval $[0, 1)$.
- All forecast tool results return the `seed` used in the response metadata (`trials, seed, at_confidence, warnings`).
- Any invocation providing the same seed and input throughput generates an identical percentile distribution.

## Consequences
- Reproducible results across regression test suites.
- Client applications can pass an explicit seed for auditable, replayable forecasts, or let the seed vary for stochastic scenario exploration.
- Documentation explicitly clarifies that while constant inputs yield exact answers across platforms, stochastic random sequences differ from Python's Mersenne Twister implementation.
