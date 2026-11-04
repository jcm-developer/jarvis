/**
 * @fileoverview The briefing's weather (phase 18, weather only): the sentence, the
 * Open-Meteo client against a fake `fetch`, and the briefing with and without it.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { MADRID, load } = require('./helpers.cjs');

const { forecastSentence, weatherLabel } = load('lib/forecast');
const { OpenMeteoWeather } = load('weather/open-meteo');
const { buildBriefingText } = load('cron/briefing');

const MADRID_POINT = { latitude: 40.4168, longitude: -3.7038 };

test('the sentence: sky, rounded range, and rain only when likely', () => {
  assert.equal(
    forecastSentence({ min: 8.6, max: 17.2, code: 3, rainChance: 70 }),
    'Día nublado, de 9 a 17 grados, con un 70 % de probabilidad de lluvia.',
  );
  assert.equal(forecastSentence({ min: 10, max: 22, code: 0, rainChance: 10 }), 'Día despejado, de 10 a 22 grados.');
  assert.equal(forecastSentence({ min: 5, max: 5, code: 63, rainChance: null }), 'Día de lluvia, 5 grados.');
  assert.equal(forecastSentence({ min: -2, max: 4, code: 42, rainChance: 0 }), 'Hoy, de -2 a 4 grados.');
});

test('WMO codes map to their family', () => {
  assert.equal(weatherLabel(2), 'con algunas nubes');
  assert.equal(weatherLabel(48), 'con niebla');
  assert.equal(weatherLabel(81), 'de chubascos');
  assert.equal(weatherLabel(96), 'de tormenta');
  assert.equal(weatherLabel(7), null);
});

/**
 * Replaces `fetch` for one call.
 *
 * @param {Function} answer - Receives the URL and returns a Response.
 * @return {Object} What was requested, filled in after the call.
 */
function fakeFetch(answer) {
  const seen = {};
  globalThis.fetch = async (url) => {
    seen.url = String(url);
    return answer(seen.url);
  };
  return seen;
}

test('the client asks for today in the user zone and reads the first day', async () => {
  const seen = fakeFetch(
    () =>
      new Response(
        JSON.stringify({
          daily: {
            weather_code: [61],
            temperature_2m_max: [15.4],
            temperature_2m_min: [7.9],
            precipitation_probability_max: [80],
          },
        }),
      ),
  );
  const forecast = await new OpenMeteoWeather().today(MADRID_POINT, MADRID, { timeoutMs: 2000 });
  assert.deepEqual(forecast, { min: 7.9, max: 15.4, code: 61, rainChance: 80 });
  assert.match(seen.url, /latitude=40\.4168/);
  assert.match(seen.url, /timezone=Europe%2FMadrid/);
  assert.match(seen.url, /forecast_days=1/);
});

test('the client refuses an error status or a forecast with missing values', async () => {
  fakeFetch(() => new Response('{}', { status: 503 }));
  await assert.rejects(new OpenMeteoWeather().today(MADRID_POINT, MADRID), /HTTP 503/);
  fakeFetch(() => new Response(JSON.stringify({ daily: { weather_code: [3] } })));
  await assert.rejects(new OpenMeteoWeather().today(MADRID_POINT, MADRID), /faltan/);
});

test('the briefing carries the weather after the birthdays, and nothing without it', () => {
  const now = new Date('2026-11-04T07:10:00Z');
  const forecast = { min: 9, max: 17, code: 3, rainChance: 70 };
  const withWeather = buildBriefingText(
    [],
    [],
    MADRID,
    now,
    [{ name: 'Ana', date: '2026-11-04', age: null }],
    forecast,
  );
  assert.match(
    withWeather,
    /Hoy es el cumpleaños de Ana\.\n\nDía nublado, de 9 a 17 grados, con un 70 % de probabilidad de lluvia\.\n\nNo tienes nada apuntado/,
  );
  assert.doesNotMatch(buildBriefingText([], [], MADRID, now), /grados/);
});
