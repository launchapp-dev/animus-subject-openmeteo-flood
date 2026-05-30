# animus-subject-openmeteo-flood

Open-Meteo flood forecasts subject backend plugin for Animus.

This plugin uses the public Open-Meteo Flood API to expose daily river-discharge forecasts as Animus subjects, including discharge, ensemble statistics, forecast cell metadata, and uncertainty-derived labels for a configured coordinate.

## Usage

```sh
animus plugin install launchapp-dev/animus-subject-openmeteo-flood
```

Optional environment:

- `OPENMETEO_FLOOD_LATITUDE`: latitude, default `59.9`
- `OPENMETEO_FLOOD_LONGITUDE`: longitude, default `10.75`
- `OPENMETEO_FLOOD_LOCATION_LABEL`: human-readable flood location label
- `OPENMETEO_FLOOD_TIMEZONE`: timezone, default `auto`
- `OPENMETEO_FLOOD_FORECAST_DAYS`: forecast days from 0 to 210, default `3`
- `OPENMETEO_FLOOD_PAST_DAYS`: past days from 0 to 92, default `0`
- `OPENMETEO_FLOOD_CELL_SELECTION`: grid-cell selection, default `nearest`
- `OPENMETEO_FLOOD_API_URL`: API base URL, default `https://flood-api.open-meteo.com/v1`
- `OPENMETEO_FLOOD_LOCAL_QUERY`: local post-fetch text filter
- `OPENMETEO_FLOOD_LIMIT`: max flood forecast records from 1 to 210, default forecast days
- `OPENMETEO_FLOOD_API_KEY`: optional commercial API key

## Development

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run manifest
```
