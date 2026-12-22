# Limitations

## Forecasts

- They resample your past throughput. They cannot know about new team members, holidays or changed scope.
- Weeks are treated as independent, so a trend is reported as a warning, not built into the forecast.
- The default seed is 0, so results repeat. Change the seed to see how much a result varies.
- `forecast_when` stops at 520 periods by default. If too few simulations finish, the value is `null` and a warning says so. When some simulations do not finish, the remaining percentiles are calculated from the finished ones and lean optimistic.

## Flow metrics

- Ages and cycle times are calendar days, not working days.
- Percentiles use the nearest-rank method, so results are always values that occurred.
- Little's Law is a check on past data for a stable system. It is not a forecast.

## Story readiness

- Rules look for English words and phrases. A good story with unusual wording can be flagged, and a poor story with the right words can pass.

## CSV files

- Simple comma-separated values only. Quoted cells that contain commas are not supported.
- Rows with invalid dates are left out, and the result says how many.

## Protocol

- Built for MCP version 2025-11-25 with the official TypeScript SDK.
