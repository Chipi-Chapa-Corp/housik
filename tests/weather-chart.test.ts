import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weatherChart } from '../src/lib/weatherChart';

function reading(date: string, temperature: number | null) {
  return { date, temperature };
}

test('the current night keeps its own date after midnight through the morning of departure', () => {
  const night = reading('2027-01-02', -15);
  const departure = reading('2027-01-03', -12);
  for (const nights of [[night], []]) {
    const { columns } = weatherChart([departure], nights);
    assert.deepEqual(
      columns.map((c) => c.date),
      [...nights, departure].map((r) => r.date)
    );
    assert.equal(columns.at(-1)?.night, undefined);
    assert.equal(columns.at(-1)?.day?.temperature, -12);
    if (nights.length) {
      assert.equal(columns[0].day, undefined);
      assert.equal(columns[0].night?.temperature, -15);
    }
  }
});

test('both lines use the same temperature scale even when nights are warmer', () => {
  const { columns } = weatherChart(
    [reading('2026-12-31', -4), reading('2027-01-01', 0), reading('2027-01-02', 4)],
    [reading('2026-12-31', 0), reading('2027-01-01', 0)]
  );
  const [cold, mild, warm] = columns.map((c) => c.day!.y!);
  assert.ok(cold > mild && mild > warm);
  assert.equal(cold - mild, mild - warm);
  assert.equal(columns[0].night?.y, mild);
  assert.equal(columns[1].night?.y, mild);
});

test('a missing temperature breaks only its own curve and the shaded area', () => {
  const graph = weatherChart(
    [reading('2026-12-29', 1), reading('2026-12-30', null), reading('2026-12-31', 2)],
    [reading('2026-12-29', -2), reading('2026-12-30', -5)]
  );
  assert.equal(graph.dayPath, '');
  assert.equal(graph.band, '');
  assert.notEqual(graph.nightPath, '');
  assert.equal(graph.columns[1].day?.y, null);
});
