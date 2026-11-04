/**
 * @fileoverview The weather contract. Same criterion as every external layer: whoever asks
 * for today's forecast does not know who produces it (see docs/architecture.md).
 *
 * Only the morning briefing reads it, and the briefing must go out without it: a provider
 * failure is an exception the caller catches and turns into a missing line, never into a
 * missing message.
 */

/** Where to forecast for: coordinates, since there is no places register yet (phase 29). */
export interface WeatherLocation {
  latitude: number;
  longitude: number;
}

/** Today's forecast, already reduced to what one sentence of the briefing says. */
export interface DayForecast {
  /** Lowest and highest temperature of the local day, in degrees Celsius. */
  min: number;
  max: number;
  /** WMO weather interpretation code for the day (0 clear, 61 rain, 95 storm...). */
  code: number;
  /** Highest precipitation probability of the day, 0-100, or null when not given. */
  rainChance: number | null;
}

/** Per-call options for a forecast. */
export interface WeatherOptions {
  /** Cap for this call. Set by the tick's global budget. */
  timeoutMs?: number;
}

/** A source of daily forecasts. */
export interface WeatherProvider {
  readonly name: string;
  /**
   * Returns today's forecast for a place, today being the local day in `timezone`.
   *
   * @param location - Where to forecast for.
   * @param timezone - The user's IANA time zone, which defines "today".
   * @param [options] - Time cap.
   * @return The day's forecast.
   * @throws WeatherError When the provider fails or answers something unusable.
   */
  today(location: WeatherLocation, timezone: string, options?: WeatherOptions): Promise<DayForecast>;
}

/** A failed or unusable forecast. The caller logs it and drops the line. */
export class WeatherError extends Error {
  /**
   * Creates the error.
   *
   * @param message - What went wrong, for the logs.
   */
  constructor(message: string) {
    super(message);
    this.name = 'WeatherError';
  }
}
