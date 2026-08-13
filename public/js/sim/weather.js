// São Paulo weather: wet season roughly October–March with late-afternoon
// storms, drier winters with cold fronts. Rain pushes people off buses and
// motorbikes onto rail (demand up) while slowing the railway down (supply down).

const CODES = {
  clear:   { label: 'Céu limpo',      icon: '☀︎', demand: 1.00, speed: 1.00, fail: 1.00 },
  cloudy:  { label: 'Nublado',        icon: '☁︎', demand: 1.01, speed: 1.00, fail: 1.00 },
  drizzle: { label: 'Garoa',          icon: '🌦', demand: 1.05, speed: 0.97, fail: 1.15 },
  rain:    { label: 'Chuva',          icon: '🌧', demand: 1.09, speed: 0.92, fail: 1.45 },
  storm:   { label: 'Temporal',       icon: '⛈', demand: 1.13, speed: 0.82, fail: 2.40 },
  heat:    { label: 'Onda de calor',  icon: '🔥', demand: 0.97, speed: 0.97, fail: 1.70 },
  cold:    { label: 'Frente fria',    icon: '❄︎', demand: 1.03, speed: 0.99, fail: 1.10 },
};

export function makeDayWeather(date, rng) {
  const m = date.getMonth(); // 0 = Jan
  const wet = m <= 2 || m >= 9;                     // Oct–Mar
  const baseHigh = wet ? rng.range(26, 34) : rng.range(18, 27);
  const baseLow = baseHigh - rng.range(6, 11);

  const pRain = wet ? 0.58 : 0.24;
  let bands = [];
  if (rng.chance(pRain)) {
    // Convective storms cluster in the afternoon; frontal rain can hit any time.
    const convective = wet && rng.chance(0.7);
    const start = convective ? rng.range(13, 19) : rng.range(0, 22);
    const dur = convective ? rng.range(1.2, 4) : rng.range(3, 10);
    const heavy = rng.chance(convective ? 0.45 : 0.25);
    bands.push({ from: start, to: Math.min(24, start + dur), code: heavy ? 'storm' : 'rain' });
    if (heavy && rng.chance(0.5)) {
      bands.push({ from: Math.max(0, start - 1.2), to: start, code: 'drizzle' });
    }
  } else if (rng.chance(0.3)) {
    bands.push({ from: rng.range(4, 10), to: rng.range(11, 16), code: 'drizzle' });
  }

  let baseCode = 'clear';
  if (!wet && baseHigh < 20 && rng.chance(0.6)) baseCode = 'cold';
  else if (baseHigh > 32) baseCode = 'heat';
  else if (rng.chance(0.4)) baseCode = 'cloudy';

  const totalRain = bands.reduce((a, b) => a + (b.code === 'storm' ? 32 : b.code === 'rain' ? 12 : 3) * (b.to - b.from) / 3, 0);

  return { baseCode, bands, baseHigh, baseLow, totalRain: Math.round(totalRain), wet };
}

export function weatherAt(day, hour) {
  let code = day.baseCode;
  for (const b of day.bands) {
    if (hour >= b.from && hour < b.to) {
      code = (code === 'storm' || b.code === 'storm') ? 'storm' : b.code;
    }
  }
  // Diurnal temperature curve peaking around 15:00.
  const phase = Math.cos(((hour - 15) / 24) * 2 * Math.PI);
  let temp = day.baseLow + (day.baseHigh - day.baseLow) * (0.5 + 0.5 * phase);
  if (code === 'storm' || code === 'rain') temp -= 3.5;
  // A hot day is not a heat wave at six in the morning.
  if (code === 'heat' && temp < 30) code = 'cloudy';
  if (code === 'cold' && temp > 18) code = 'cloudy';
  const c = CODES[code];
  return {
    code, label: c.label, icon: c.icon,
    temp: Math.round(temp * 10) / 10,
    demandMult: c.demand, speedMult: c.speed, failMult: c.fail,
    raining: code === 'rain' || code === 'storm' || code === 'drizzle',
    storm: code === 'storm',
  };
}

export { CODES as WEATHER_CODES };
