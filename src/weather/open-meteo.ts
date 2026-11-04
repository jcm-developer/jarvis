import type { DayForecast, WeatherLocation, WeatherOptions, WeatherProvider } from './provider';
import { WeatherError } from './provider';

/**
 * @fileoverview Open-Meteo's forecast API: free, no key, no account, which is why it was
 * picked (docs/roadmap.md, phase 18). One request per briefing, so its non-commercial
 * limits (thousands a day) are never in sight.
 */

const ENDPOINT = 'https://api.open-meteo.com/v1/forecast';

/** Used only when the caller sets no cap; the briefing always sets one. */
const DEFAULT_TIMEOUT_MS = 4_000;

interface WireDaily {
  weather_code?: Array<number | null>;
  temperature_2m_max?: Array<number | null>;
  temperature_2m_min?: Array<number | null>;
  precipitation_probability_max?: Array<number | null>;
}

/** Open-Meteo client for today's forecast. */
export class OpenMeteoWeather implements WeatherProvider {
  readonly name = 'open-meteo';

  /**
   * Fetches today's daily forecast in the user's time zone.
   *
   * @param location - Where to forecast for.
   * @param timezone - The user's IANA time zone; Open-Meteo cuts the day there.
   * @param [options] - Time cap.
   * @return Today's min, max, weather code and rain probability.
   * @throws WeatherError When the request fails or the answer lacks today's values.
   */
  async today(
    location: WeatherLocation,
    timezone: string,
    options?: WeatherOptions,
  ): Promise<DayForecast> {
    const params = new URLSearchParams({
      latitude: String(location.latitude),
      longitude: String(location.longitude),
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      timezone,
      forecast_days: '1',
    });

    let response: Response;
    try {
      response = await fetch(`${ENDPOINT}?${params.toString()}`, {
        signal: AbortSignal.timeout(Math.max(1_000, options?.timeoutMs ?? DEFAULT_TIMEOUT_MS)),
      });
    } catch (error) {
      throw new WeatherError(`open-meteo: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!response.ok) throw new WeatherError(`open-meteo: HTTP ${response.status}`);

    let daily: WireDaily | undefined;
    try {
      daily = ((await response.json()) as { daily?: WireDaily }).daily;
    } catch {
      throw new WeatherError('open-meteo: la respuesta no era JSON');
    }

    const min = daily?.temperature_2m_min?.[0];
    const max = daily?.temperature_2m_max?.[0];
    const code = daily?.weather_code?.[0];
    // Never trust external data: a forecast missing any of the three says nothing worth
    // a line, and a half sentence is worse than none.
    if (typeof min !== 'number' || typeof max !== 'number' || typeof code !== 'number') {
      throw new WeatherError('open-meteo: faltan los datos de hoy');
    }
    const rain = daily?.precipitation_probability_max?.[0];
    return { min, max, code, rainChance: typeof rain === 'number' ? rain : null };
  }
}
