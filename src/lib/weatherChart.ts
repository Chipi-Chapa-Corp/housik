type Reading = { date: string; temperature: number | null };

function segment(x: number, from: number | null | undefined, to: number | null | undefined) {
  if (from == null || to == null) return null;
  return {
    forward: `M${x - 50} ${from} C${x} ${from} ${x} ${to} ${x + 50} ${to}`,
    back: `V${to} C${x} ${to} ${x} ${from} ${x - 50} ${from}Z`
  };
}

export function weatherChart<T extends Reading>(days: T[], nights: T[]) {
  const temperatures = [...days, ...nights].map((r) => r.temperature).filter((t) => t !== null);
  const high = Math.max(...temperatures);
  const low = Math.min(...temperatures);
  const scale = 80 / Math.max(6, high - low);
  function series(readings: T[]) {
    return new Map(
      readings.map((reading) => [
        reading.date,
        {
          ...reading,
          y:
            reading.temperature === null
              ? null
              : 40 + ((high + low) / 2 - reading.temperature) * scale
        }
      ])
    );
  }
  const daytime = series(days);
  const nighttime = series(nights);
  const dates = [...new Set([...daytime.keys(), ...nighttime.keys()])].sort();
  const columns = dates.map((date) => ({
    date,
    day: daytime.get(date),
    night: nighttime.get(date)
  }));
  let dayPath = '',
    nightPath = '',
    band = '';
  for (let i = 1; i < columns.length; i++) {
    const a = columns[i - 1],
      b = columns[i];
    const x = i * 100;
    const day = segment(x, a.day?.y, b.day?.y);
    const night = segment(x, a.night?.y, b.night?.y);
    if (day) dayPath += day.forward;
    if (night) nightPath += night.forward;
    if (day && night) band += day.forward + night.back;
  }
  return { columns, dayPath, nightPath, band };
}
