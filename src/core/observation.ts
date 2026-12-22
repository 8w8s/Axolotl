import { STATUSES } from "./types.js";
import type { CheckObservation, Status } from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function fixtureObservation(value: unknown): CheckObservation {
  if (!isRecord(value)) return { value, actual: value, raw: value };
  let status: Status | undefined;
  if (typeof value.status === "string" && STATUSES.includes(value.status as Status)) {
    status = value.status as Status;
  } else if (value.partial === true) {
    status = "partial";
  } else if (typeof value.pass === "boolean") {
    status = value.pass ? "pass" : "fail";
  }
  return {
    status,
    value,
    actual: value.actual ?? value,
    reason: typeof value.reason === "string" ? value.reason : undefined,
    raw: value
  };
}

export function unknownObservation(reason: string, metricNames: string[] = []): CheckObservation {
  return {
    status: "unknown",
    reason,
    unknownReasons: Object.fromEntries(metricNames.map((name) => [name, reason])),
    metrics: Object.fromEntries(metricNames.map((name) => [name, "unknown"]))
  };
}
