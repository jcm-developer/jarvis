import type { DayForecast } from '../weather/provider';

/**
 * @fileoverview Today's forecast as one Spanish sentence for the morning briefing.
 *
 * Written in code like the rest of the briefing (docs/decisions.md, D7): a model asked to
 * describe the weather adds adjectives the numbers do not support. What it says is the
 * sky, the range and, when it is likely enough to matter, the rain.
 */

/** Below this, a rain probability is noise and is left out. */
const RAIN_WORTH_SAYING = 30;

/**
 * Names a WMO weather interpretation code as it reads after "Día" ("Día nublado", "Día de
 * lluvia").
 *
 * @param code - The WMO code (0-99).
 * @return The sky in words, or null for a code outside the table.
 */
export function weatherLabel(code: number): string | null {
  if (code === 0) return 'despejado';
  if (code === 1 || code === 2) return 'con algunas nubes';
  if (code === 3) return 'nublado';
  if (code === 45 || code === 48) return 'con niebla';
  if (code >= 51 && code <= 57) return 'con llovizna';
  if (code >= 61 && code <= 67) return 'de lluvia';
  if (code >= 71 && code <= 77) return 'de nieve';
  if (code >= 80 && code <= 82) return 'de chubascos';
  if (code === 85 || code === 86) return 'de chubascos de nieve';
  if (code >= 95 && code <= 99) return 'de tormenta';
  return null;
}

/**
 * Writes the briefing's weather sentence.
 *
 * @param forecast - Today's forecast.
 * @return For example "Día nublado, de 9 a 17 grados, con un 70 % de probabilidad de
 *     lluvia."
 */
export function forecastSentence(forecast: DayForecast): string {
  const min = Math.round(forecast.min);
  const max = Math.round(forecast.max);
  const sky = weatherLabel(forecast.code);
  const range = min === max ? `${max} grados` : `de ${min} a ${max} grados`;
  const rain =
    forecast.rainChance !== null && forecast.rainChance >= RAIN_WORTH_SAYING
      ? `, con un ${Math.round(forecast.rainChance)} % de probabilidad de lluvia`
      : '';
  return sky ? `Día ${sky}, ${range}${rain}.` : `Hoy, ${range}${rain}.`;
}
