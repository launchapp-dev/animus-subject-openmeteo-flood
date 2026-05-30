import { definePlugin, PluginKind, type Subject, type SubjectBackend, type SubjectListParams, type SubjectStatus } from "@launchapp-dev/animus-plugin-sdk";

const NAME = "animus-subject-openmeteo-flood";
const VERSION = "0.1.0";
const SUBJECT_KIND = "openmeteo.flood";
const DEFAULT_API_URL = "https://flood-api.open-meteo.com/v1";
const DEFAULT_LATITUDE = 59.9;
const DEFAULT_LONGITUDE = 10.75;
const DEFAULT_TIMEZONE = "auto";
const DEFAULT_CELL_SELECTION = "nearest";

interface Config {
  apiUrl: string;
  latitude: number;
  longitude: number;
  locationLabel?: string;
  timezone: string;
  forecastDays: number;
  pastDays: number;
  cellSelection: string;
  localQuery?: string;
  apiKey?: string;
  limit: number;
}

interface OpenMeteoFloodResponse {
  latitude?: number;
  longitude?: number;
  generationtime_ms?: number;
  utc_offset_seconds?: number;
  timezone?: string;
  timezone_abbreviation?: string;
  daily?: {
    time?: string[];
    river_discharge?: number[];
    river_discharge_mean?: number[];
    river_discharge_median?: number[];
    river_discharge_max?: number[];
    river_discharge_min?: number[];
    river_discharge_p25?: number[];
    river_discharge_p75?: number[];
  };
  daily_units?: Record<string, string>;
}

interface FloodRecord {
  date: string;
  riverDischarge?: number;
  riverDischargeMean?: number;
  riverDischargeMedian?: number;
  riverDischargeMax?: number;
  riverDischargeMin?: number;
  riverDischargeP25?: number;
  riverDischargeP75?: number;
  source: OpenMeteoFloodResponse;
}

function optionalEnv(name: string): string | undefined {
  const raw = process.env[name]?.trim();
  return raw === "" ? undefined : raw;
}

function normalizeBaseUrl(raw: string | undefined, fallback: string): string {
  return (raw ?? fallback).replace(/\/+$/, "");
}

function readNumber(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const value = Number.parseFloat(raw);
  return Number.isFinite(value) ? value : fallback;
}

function readPositiveInt(raw: string | undefined, fallback: number, max: number): number {
  if (!raw) return fallback;
  const value = Number.parseInt(raw, 10);
  if (!Number.isFinite(value) || value < 0) return fallback;
  return Math.min(value, max);
}

function readConfig(): Config {
  const forecastDays = readPositiveInt(optionalEnv("OPENMETEO_FLOOD_FORECAST_DAYS"), 3, 210);
  return {
    apiUrl: normalizeBaseUrl(optionalEnv("OPENMETEO_FLOOD_API_URL"), DEFAULT_API_URL),
    latitude: readNumber(optionalEnv("OPENMETEO_FLOOD_LATITUDE"), DEFAULT_LATITUDE),
    longitude: readNumber(optionalEnv("OPENMETEO_FLOOD_LONGITUDE"), DEFAULT_LONGITUDE),
    locationLabel: optionalEnv("OPENMETEO_FLOOD_LOCATION_LABEL"),
    timezone: optionalEnv("OPENMETEO_FLOOD_TIMEZONE") ?? DEFAULT_TIMEZONE,
    forecastDays,
    pastDays: readPositiveInt(optionalEnv("OPENMETEO_FLOOD_PAST_DAYS"), 0, 92),
    cellSelection: optionalEnv("OPENMETEO_FLOOD_CELL_SELECTION") ?? DEFAULT_CELL_SELECTION,
    localQuery: optionalEnv("OPENMETEO_FLOOD_LOCAL_QUERY"),
    apiKey: optionalEnv("OPENMETEO_FLOOD_API_KEY"),
    limit: readPositiveInt(optionalEnv("OPENMETEO_FLOOD_LIMIT"), Math.max(1, forecastDays), 210),
  };
}

function encodePart(value: string): string {
  return encodeURIComponent(value);
}

function decodePart(value: string): string {
  return decodeURIComponent(value);
}

function floodSubjectId(date: string): string {
  return `${SUBJECT_KIND}:${encodePart(date)}`;
}

function parseFloodSubjectId(id: string): string {
  const raw = id.startsWith(`${SUBJECT_KIND}:`) ? id.slice(`${SUBJECT_KIND}:`.length) : id;
  const date = decodePart(raw).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`expected id '${SUBJECT_KIND}:<yyyy-mm-dd>', got '${id}'`);
  return date;
}

function dischargeValue(record: FloodRecord): number {
  return record.riverDischarge ?? record.riverDischargeMean ?? 0;
}

function uncertaintyRatio(record: FloodRecord): number {
  const low = record.riverDischargeP25 ?? record.riverDischargeMin;
  const high = record.riverDischargeP75 ?? record.riverDischargeMax;
  const mid = dischargeValue(record);
  if (low === undefined || high === undefined || mid <= 0) return 0;
  return Math.max(0, (high - low) / mid);
}

function dischargeState(record: FloodRecord): string {
  const discharge = dischargeValue(record);
  if (discharge >= 5000) return "extreme";
  if (discharge >= 1000) return "very-high";
  if (discharge >= 250) return "high";
  if (discharge > 0) return "observed";
  return "unknown";
}

function statusFromRecord(record: FloodRecord): SubjectStatus {
  const state = dischargeState(record);
  if (state === "extreme" || state === "very-high") return "blocked";
  if (state === "high" || uncertaintyRatio(record) >= 0.75) return "in-progress";
  return "ready";
}

function priorityFromRecord(record: FloodRecord): number {
  const discharge = dischargeValue(record);
  if (discharge >= 5000) return 1;
  if (discharge >= 1000 || uncertaintyRatio(record) >= 1) return 2;
  if (discharge > 0) return 3;
  return 4;
}

function locationLabel(config: Config): string {
  return config.locationLabel ?? `${config.latitude},${config.longitude}`;
}

function titleFromRecord(config: Config, record: FloodRecord): string {
  return `${record.date} flood forecast for ${locationLabel(config)}`;
}

function dateToIso(date: string): string {
  return `${date}T00:00:00.000Z`;
}

function labelsFromRecord(config: Config, record: FloodRecord): string[] {
  const labels = new Set<string>(["openmeteo", "flood", "river-discharge", dischargeState(record), `date:${record.date}`, `timezone:${record.source.timezone ?? config.timezone}`]);
  if (config.locationLabel) labels.add(`location:${config.locationLabel}`);
  if (config.cellSelection) labels.add(`cell:${config.cellSelection}`);
  if ((record.riverDischargeMax ?? dischargeValue(record)) > dischargeValue(record)) labels.add("ensemble-spread");
  if (uncertaintyRatio(record) >= 0.75) labels.add("uncertain");
  return [...labels];
}

function descriptionFromRecord(record: FloodRecord): string {
  const unit = record.source.daily_units?.river_discharge ?? "m3/s";
  return [
    `state:${dischargeState(record)}`,
    record.riverDischarge !== undefined ? `discharge:${record.riverDischarge}${unit}` : undefined,
    record.riverDischargeMean !== undefined ? `mean:${record.riverDischargeMean}${unit}` : undefined,
    record.riverDischargeMax !== undefined ? `max:${record.riverDischargeMax}${unit}` : undefined,
    record.riverDischargeMin !== undefined ? `min:${record.riverDischargeMin}${unit}` : undefined,
    uncertaintyRatio(record) > 0 ? `spread:${uncertaintyRatio(record).toFixed(2)}` : undefined,
  ].filter(Boolean).join(" | ");
}

function subjectFromRecord(config: Config, record: FloodRecord, fetchedAt = new Date().toISOString()): Subject {
  return {
    id: floodSubjectId(record.date),
    kind: SUBJECT_KIND,
    title: titleFromRecord(config, record),
    description: descriptionFromRecord(record),
    status: statusFromRecord(record),
    created_at: dateToIso(record.date),
    updated_at: fetchedAt,
    labels: labelsFromRecord(config, record),
    assignee: record.source.timezone ?? config.timezone,
    url: "https://open-meteo.com/en/docs/flood-api",
    native_status: dischargeState(record),
    priority: priorityFromRecord(record),
    custom: {
      date: record.date,
      location_label: config.locationLabel,
      latitude: record.source.latitude ?? config.latitude,
      longitude: record.source.longitude ?? config.longitude,
      timezone: record.source.timezone,
      timezone_abbreviation: record.source.timezone_abbreviation,
      cell_selection: config.cellSelection,
      river_discharge: record.riverDischarge,
      river_discharge_mean: record.riverDischargeMean,
      river_discharge_median: record.riverDischargeMedian,
      river_discharge_max: record.riverDischargeMax,
      river_discharge_min: record.riverDischargeMin,
      river_discharge_p25: record.riverDischargeP25,
      river_discharge_p75: record.riverDischargeP75,
      discharge_state: dischargeState(record),
      uncertainty_ratio: uncertaintyRatio(record),
      daily_units: record.source.daily_units,
      raw: record.source,
    },
  };
}

function recordsFromResponse(response: OpenMeteoFloodResponse): FloodRecord[] {
  const dates = response.daily?.time ?? [];
  return dates.map((date, index) => ({
    date,
    riverDischarge: response.daily?.river_discharge?.[index],
    riverDischargeMean: response.daily?.river_discharge_mean?.[index],
    riverDischargeMedian: response.daily?.river_discharge_median?.[index],
    riverDischargeMax: response.daily?.river_discharge_max?.[index],
    riverDischargeMin: response.daily?.river_discharge_min?.[index],
    riverDischargeP25: response.daily?.river_discharge_p25?.[index],
    riverDischargeP75: response.daily?.river_discharge_p75?.[index],
    source: response,
  }));
}

function matchesConfiguredFilters(config: Config, record: FloodRecord): boolean {
  if (!config.localQuery) return true;
  const needle = config.localQuery.toLowerCase();
  const haystack = [
    record.date,
    dischargeState(record),
    config.locationLabel,
    record.source.timezone,
    config.cellSelection,
    record.riverDischarge,
    record.riverDischargeMean,
    record.riverDischargeMax,
    record.riverDischargeMin,
  ].join(" ").toLowerCase();
  return haystack.includes(needle);
}

function matchesFilters(config: Config, record: FloodRecord, params: SubjectListParams): boolean {
  if (!record.date || !matchesConfiguredFilters(config, record)) return false;
  const subject = subjectFromRecord(config, record);
  if (params.status && params.status.length > 0 && !params.status.includes(subject.status)) return false;
  if (params.assignee && params.assignee.length > 0 && (!subject.assignee || !params.assignee.includes(subject.assignee))) return false;
  const labels = new Set(subject.labels ?? []);
  if (params.labels_all && !params.labels_all.every((label) => labels.has(label))) return false;
  if (params.labels_any && params.labels_any.length > 0 && !params.labels_any.some((label) => labels.has(label))) return false;
  if (params.updated_since && new Date(subject.updated_at) < new Date(params.updated_since)) return false;
  return true;
}

function listLimit(params: SubjectListParams, fallback: number): number {
  const value = params.limit;
  if (value === undefined || !Number.isFinite(value) || value < 1) return fallback;
  return Math.min(Math.trunc(value), fallback);
}

class OpenMeteoFloodClient {
  constructor(private readonly config: Config) {}

  async requestJson<T>(path: string, query: Record<string, string | number | undefined> = {}): Promise<T> {
    const url = new URL(`${this.config.apiUrl}${path}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    if (this.config.apiKey) url.searchParams.set("apikey", this.config.apiKey);
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": `${NAME}/${VERSION} (https://github.com/launchapp-dev/${NAME}; mailto:opensource@launchapp.dev)`,
      },
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`Open-Meteo Flood API ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    return JSON.parse(text) as T;
  }

  async list(): Promise<FloodRecord[]> {
    const response = await this.requestJson<OpenMeteoFloodResponse>("/flood", {
      latitude: this.config.latitude,
      longitude: this.config.longitude,
      daily: "river_discharge,river_discharge_mean,river_discharge_median,river_discharge_max,river_discharge_min,river_discharge_p25,river_discharge_p75",
      forecast_days: this.config.forecastDays,
      past_days: this.config.pastDays,
      timezone: this.config.timezone,
      cell_selection: this.config.cellSelection,
    });
    return recordsFromResponse(response).slice(0, this.config.limit);
  }

  async get(date: string): Promise<FloodRecord> {
    const record = (await this.list()).find((candidate) => candidate.date === date);
    if (!record) throw new Error(`Open-Meteo flood forecast not found: ${date}`);
    return record;
  }
}

function buildBackend(): SubjectBackend {
  let cached: { client: OpenMeteoFloodClient; config: Config } | null = null;
  const runtime = (): { client: OpenMeteoFloodClient; config: Config } => {
    if (!cached) {
      const config = readConfig();
      cached = { client: new OpenMeteoFloodClient(config), config };
    }
    return cached;
  };
  return {
    async list(params) {
      const { client, config } = runtime();
      const records = (await client.list()).slice(0, listLimit(params, config.limit));
      return {
        subjects: records.filter((record) => matchesFilters(config, record, params)).map((record) => subjectFromRecord(config, record)),
        next_cursor: null,
        fetched_at: new Date().toISOString(),
      };
    },
    async get(params) {
      const { client, config } = runtime();
      return subjectFromRecord(config, await client.get(parseFloodSubjectId(params.id)));
    },
    schema() {
      return {
        kinds: [SUBJECT_KIND],
        status_values: ["ready", "in-progress", "blocked", "done", "cancelled"],
        supports_watch: false,
        supports_create: false,
        supports_pagination: false,
        native_status_values: ["unknown", "observed", "high", "very-high", "extreme"],
        status_dispatch_hints: [
          { native_status: "extreme", status: "blocked" },
          { native_status: "very-high", status: "blocked" },
          { native_status: "high", status: "in-progress" },
          { native_status: "observed", status: "ready" },
        ],
        custom_fields: ["date", "location_label", "latitude", "longitude", "timezone", "timezone_abbreviation", "cell_selection", "river_discharge", "river_discharge_mean", "river_discharge_median", "river_discharge_max", "river_discharge_min", "river_discharge_p25", "river_discharge_p75", "discharge_state", "uncertainty_ratio", "daily_units", "raw"],
      };
    },
    async health() {
      try {
        const { client } = runtime();
        await client.list();
        return { status: "healthy", uptime_ms: null, memory_usage_bytes: null, last_error: null };
      } catch (err) {
        return { status: "unhealthy", uptime_ms: null, memory_usage_bytes: null, last_error: String(err) };
      }
    },
  };
}

export {
  OpenMeteoFloodClient,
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
};

const plugin = definePlugin({
  kind: PluginKind.SubjectBackend,
  name: NAME,
  version: VERSION,
  description: "Open-Meteo flood forecasts subject backend plugin for Animus",
  subject_kinds: [SUBJECT_KIND],
  env_required: [
    { name: "OPENMETEO_FLOOD_LATITUDE", description: `Optional latitude. Defaults to ${DEFAULT_LATITUDE}.`, required: false },
    { name: "OPENMETEO_FLOOD_LONGITUDE", description: `Optional longitude. Defaults to ${DEFAULT_LONGITUDE}.`, required: false },
    { name: "OPENMETEO_FLOOD_LOCATION_LABEL", description: "Optional human-readable flood location label.", required: false },
    { name: "OPENMETEO_FLOOD_TIMEZONE", description: `Optional timezone. Defaults to ${DEFAULT_TIMEZONE}.`, required: false },
    { name: "OPENMETEO_FLOOD_FORECAST_DAYS", description: "Optional flood forecast days from 0 to 210. Defaults to 3.", required: false },
    { name: "OPENMETEO_FLOOD_PAST_DAYS", description: "Optional past days from 0 to 92. Defaults to 0.", required: false },
    { name: "OPENMETEO_FLOOD_CELL_SELECTION", description: `Optional grid-cell selection. Defaults to ${DEFAULT_CELL_SELECTION}.`, required: false },
    { name: "OPENMETEO_FLOOD_API_URL", description: `Optional Open-Meteo Flood API base URL. Defaults to ${DEFAULT_API_URL}.`, required: false },
    { name: "OPENMETEO_FLOOD_LOCAL_QUERY", description: "Optional local text query applied to flood forecasts after fetch.", required: false },
    { name: "OPENMETEO_FLOOD_LIMIT", description: "Optional maximum flood forecast count from 1 to 210. Defaults to forecast days.", required: false },
    { name: "OPENMETEO_FLOOD_API_KEY", description: "Optional Open-Meteo commercial API key.", required: false, sensitive: true },
  ],
  impl: buildBackend(),
});

function isDirectRun(): boolean {
  const entry = process.argv[1] ?? "";
  return entry.endsWith("index.cjs") || entry.endsWith("index.js") || entry.endsWith(NAME);
}

if (isDirectRun()) {
  plugin.run().catch((err) => {
    process.stderr.write(`[${NAME}] fatal: ${String(err)}\n`);
    process.exit(1);
  });
}
