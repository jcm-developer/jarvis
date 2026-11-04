import { OpenMeteoWeather } from './open-meteo';
import type { WeatherProvider } from './provider';

/**
 * @fileoverview Picks the weather implementation. There is one, Open-Meteo, keyless; the
 * factory exists so that switching provider stays a change in this directory only, like
 * every other external layer (see docs/architecture.md).
 */

/**
 * Creates the weather provider.
 *
 * @return The Open-Meteo client.
 */
export function createWeatherProvider(): WeatherProvider {
  return new OpenMeteoWeather();
}
