import { describe, expect, it } from "vitest";
import {
  dateToIso,
  descriptionFromRecord,
  dischargeState,
  dischargeValue,
  floodSubjectId,
  labelsFromRecord,
  listLimit,
  matchesConfiguredFilters,
  matchesFilters,
  parseFloodSubjectId,
  priorityFromRecord,
  recordsFromResponse,
  statusFromRecord,
  subjectFromRecord,
  titleFromRecord,
  uncertaintyRatio,
} from "./index";

const config = {
  apiUrl: "https://flood-api.open-meteo.com/v1",
  latitude: 59.9,
  longitude: 10.75,
  locationLabel: "Oslo River Cell",
  timezone: "auto",
  forecastDays: 3,
  pastDays: 0,
  cellSelection: "nearest",
  limit: 3,
};

const response = {
  latitude: 59.925003,
  longitude: 10.725006,
  timezone: "Europe/Oslo",
  timezone_abbreviation: "CEST",
  daily_units: {
    time: "iso8601",
    river_discharge: "m3/s",
    river_discharge_mean: "m3/s",
    river_discharge_max: "m3/s",
    river_discharge_min: "m3/s",
    river_discharge_p25: "m3/s",
    river_discharge_p75: "m3/s",
  },
  daily: {
    time: ["2026-05-30", "2026-05-31", "2026-06-01"],
    river_discharge: [4.19, 3.97, 3.91],
    river_discharge_mean: [4.18, 3.96, 4.19],
    river_discharge_max: [4.19, 3.97, 5.93],
    river_discharge_min: [4.15, 3.94, 3.75],
    river_discharge_p25: [4.15, 3.97, 3.79],
    river_discharge_p75: [4.19, 3.97, 4.47],
  },
};

const record = recordsFromResponse(response)[0]!;

describe("Open-Meteo flood helpers", () => {
  it("builds ids and records", () => {
    expect(recordsFromResponse(response)).toHaveLength(3);
    expect(floodSubjectId("2026-05-30")).toBe("openmeteo.flood:2026-05-30");
    expect(parseFloodSubjectId("openmeteo.flood:2026-05-30")).toBe("2026-05-30");
    expect(parseFloodSubjectId("2026-05-30")).toBe("2026-05-30");
    expect(() => parseFloodSubjectId("openmeteo.flood:not-a-date")).toThrow(/expected id/);
  });

  it("maps records to subjects", () => {
    const subject = subjectFromRecord(config, record, "2026-05-30T08:00:00Z");
    expect(subject.id).toBe("openmeteo.flood:2026-05-30");
    expect(subject.kind).toBe("openmeteo.flood");
    expect(subject.title).toBe("2026-05-30 flood forecast for Oslo River Cell");
    expect(subject.status).toBe("ready");
    expect(subject.native_status).toBe("observed");
    expect(subject.assignee).toBe("Europe/Oslo");
    expect(subject.priority).toBe(3);
    expect(subject.custom?.river_discharge).toBe(4.19);
    expect(subject.custom?.river_discharge_mean).toBe(4.18);
    expect(subject.custom?.river_discharge_max).toBe(4.19);
    expect(subject.custom?.discharge_state).toBe("observed");
  });

  it("classifies flood discharge", () => {
    expect(titleFromRecord(config, record)).toBe("2026-05-30 flood forecast for Oslo River Cell");
    expect(descriptionFromRecord(record)).toBe("state:observed | discharge:4.19m3/s | mean:4.18m3/s | max:4.19m3/s | min:4.15m3/s | spread:0.01");
    expect(dischargeValue(record)).toBe(4.19);
    expect(dischargeState(record)).toBe("observed");
    expect(dischargeState({ ...record, riverDischarge: 300 })).toBe("high");
    expect(dischargeState({ ...record, riverDischarge: 1200 })).toBe("very-high");
    expect(dischargeState({ ...record, riverDischarge: 6000 })).toBe("extreme");
    expect(statusFromRecord({ ...record, riverDischarge: 1200 })).toBe("blocked");
    expect(priorityFromRecord({ ...record, riverDischarge: 6000 })).toBe(1);
    expect(uncertaintyRatio(record)).toBeCloseTo(0.01, 2);
  });

  it("labels and filters flood records", () => {
    expect(labelsFromRecord(config, record)).toEqual([
      "openmeteo",
      "flood",
      "river-discharge",
      "observed",
      "date:2026-05-30",
      "timezone:Europe/Oslo",
      "location:Oslo River Cell",
      "cell:nearest",
    ]);
    expect(matchesConfiguredFilters({ ...config, localQuery: "observed" }, record)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, localQuery: "4.19" }, record)).toBe(true);
    expect(matchesConfiguredFilters({ ...config, localQuery: "does-not-match" }, record)).toBe(false);
    expect(matchesFilters(config, record, { labels_all: ["openmeteo", "river-discharge"] })).toBe(true);
  });

  it("normalizes dates and limits", () => {
    expect(dateToIso("2026-05-30")).toBe("2026-05-30T00:00:00.000Z");
    expect(listLimit({ limit: 2 }, 3)).toBe(2);
    expect(listLimit({ limit: 200 }, 3)).toBe(3);
    expect(listLimit({}, 3)).toBe(3);
  });
});
