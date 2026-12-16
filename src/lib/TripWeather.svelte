<script module lang="ts">
  const resolvedWeather = new WeakMap<object, unknown>();
</script>

<script lang="ts">
  import {
    ArrowUpRight,
    CloudSun,
    Droplet,
    History,
    Info,
    Moon,
    Snowflake,
    Sun
  } from '@lucide/svelte';
  import WeatherIcon from './WeatherIcon.svelte';
  import { weatherChart } from './weatherChart';
  import type { PageData } from '../routes/trip/[id]/$types';

  type Weather = Extract<PageData, { access: 'member' }>['weather'];
  type Report = Awaited<Weather>;
  type Reading = Exclude<Report, null | 'location'>['days'][number];
  let {
    weather,
    onLocation,
    expectWeather = false,
    daysCount = 5
  }: {
    weather: Weather;
    onLocation: () => void;
    expectWeather?: boolean;
    daysCount?: number;
  } = $props();

  let status = $state<'pending' | 'ready'>('pending');
  let report = $state<Report>(null);
  let settledFromPending = $state(false);

  $effect.pre(() => {
    const current = weather;
    if (current && typeof current === 'object' && resolvedWeather.has(current)) {
      report = resolvedWeather.get(current) as Report;
      status = 'ready';
      settledFromPending = false;
      return;
    }
    status = 'pending';
    settledFromPending = false;
    let active = true;
    Promise.resolve(current).then((value) => {
      if (current && typeof current === 'object') resolvedWeather.set(current, value);
      if (!active) return;
      settledFromPending = true;
      report = value;
      status = 'ready';
    });
    return () => {
      active = false;
    };
  });

  const skeletonCols = $derived(Array.from({ length: Math.min(Math.max(daysCount, 2), 7) }));
  const id = $props.id();
  const shortDate = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    timeZone: 'UTC'
  });
  const fullDate = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC'
  });
  const rangeDate = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC'
  });
  const fields = { temperature: 'temperature', chance: 'precipitation chance', sky: 'conditions' };

  function dateRange(start: string, end: string) {
    const from = Date.parse(start),
      to = Date.parse(end);
    if (start.slice(0, 4) !== end.slice(0, 4))
      return `${rangeDate.format(from)} – ${rangeDate.format(to)}`;
    return rangeDate.formatRange(from, to);
  }

  function source(day: Reading) {
    if (day.temperature === null && day.chance === null && !day.sky) return 'Unavailable';
    if (!day.historical.length) return 'Forecast';
    if (day.historical.length === 3) return '10-year average';
    return 'Forecast with historical ' + day.historical.map((field) => fields[field]).join(' and ');
  }

  function sourceRanges(readings: Reading[]) {
    const ranges: { start: string; end: string; label: string; average: boolean }[] = [];
    for (const day of readings) {
      const { date } = day;
      const label = source(day);
      const last = ranges.at(-1);
      if (last && last.label === label) last.end = date;
      else ranges.push({ start: date, end: date, label, average: day.historical.length > 0 });
    }
    return ranges;
  }
</script>

{#snippet period(night: boolean)}
  <span
    class="period"
    class:night
    title={night ? 'Night · 03:00 the following morning' : 'Day · 12:00'}
  >
    {#if night}<Moon size={20} />{:else}<Sun size={21} />{/if}
    {night ? '03:00' : '12:00'}
  </span>
{/snippet}

{#snippet reading(data: Reading & { y: number | null }, night: boolean)}
  <div
    class="reading"
    class:night
    role="group"
    aria-label="{night ? 'Night' : 'Day'} · {source(data)}"
    title="{night ? 'Feels like at 03:00 the following morning' : 'Feels like at 12:00'} · {source(
      data
    )}"
  >
    <WeatherIcon sky={data.sky} {night} />
    <strong>{data.temperature === null ? '–' : data.temperature + '°C'}</strong>
    <span class="precipitation">
      {#if data.chance === null}–
      {:else}
        {#if data.snow}<Snowflake size={17} aria-label="Chance of precipitation (snow)" />
        {:else}<Droplet size={16} aria-label="Chance of precipitation" />{/if}
        {data.chance}%
      {/if}
    </span>
    {#if data.y !== null}<span class="point" style:--y={data.y}></span>{/if}
  </div>
{/snippet}

{#if status === 'pending'}
  {#if expectWeather}
    <div class="weather-skeleton" aria-busy="true" aria-label="Loading weather">
      <div class="sk-key">
        <span class="sk-bar sk-key-pill"></span>
        <span class="sk-bar sk-key-pill"></span>
      </div>
      <div class="sk-grid" style:--days={skeletonCols.length}>
        {#each skeletonCols as _, i (i)}
          <div class="sk-col">
            <span class="sk-bar sk-date"></span>
            <div class="sk-reading">
              <span class="sk-circle"></span>
              <span class="sk-bar sk-precip"></span>
            </div>
            <div class="sk-chart">
              <span class="sk-bar sk-temp"></span>
              <span class="sk-bar sk-temp sk-temp-low"></span>
            </div>
            <div class="sk-reading">
              <span class="sk-circle"></span>
              <span class="sk-bar sk-precip"></span>
            </div>
          </div>
        {/each}
      </div>
    </div>
  {/if}
{:else if report === 'location'}
  <button class="location-link setup" onclick={onLocation}>
    <CloudSun size={20} /> Add a map pin for weather
  </button>
{:else if report}
  {@const readings = [...report.days, ...report.nights]}
  {#if readings.some((day) => day.temperature !== null || day.chance !== null)}
    {@const graph = weatherChart(report.days, report.nights)}
    {@const hasNights = report.nights.length > 0}
    {@const long = graph.columns.length > 14}
    <section aria-label="Trip weather" class:single={!hasNights} class:fade-in={settledFromPending}>
      <div popover="auto" id="{id}-info" role="region" aria-label="Weather sources">
        {#each [report.days, report.nights] as times, i}
          {#if times.length}
            {@render period(i === 1)}
            <dl aria-label={i === 1 ? 'Night' : 'Day'}>
              {#each sourceRanges(times) as range}
                <div class:average={range.average}>
                  <dt>{dateRange(range.start, range.end)}</dt>
                  <dd>{range.label}</dd>
                </div>
              {/each}
            </dl>
          {/if}
        {/each}
        <p>
          Temperatures show how it feels at 12:00 local time{hasNights
            ? ' and at 03:00 the following morning'
            : ''}. Rain or snow chances cover the preceding hour.
        </p>
        {#if readings.some((r) => r.historical.length)}
          <p>
            Dates marked <History size={15} /> use {report.lastYear - 9}–{report.lastYear} averages where
            forecasts are unavailable.
          </p>
        {/if}
        <p>
          <a href="https://open-meteo.com/" target="_blank" rel="noreferrer"
            >Open-Meteo<ArrowUpRight size={14} /></a
          >
          ·
          <a href="https://open-meteo.com/en/licence" target="_blank" rel="noreferrer">CC BY 4.0</a>
        </p>
      </div>
      <div class="weather">
        <div class="key">
          {@render period(false)}
          {#if hasNights}{@render period(true)}{/if}
          <button class="info" aria-label="Weather details" popovertarget="{id}-info"
            ><Info size={17} /></button
          >
        </div>
        <div class="scroll">
          <div class="plot" style:--days={graph.columns.length}>
            <svg
              class="curves"
              aria-hidden="true"
              viewBox="0 0 {graph.columns.length * 100} 80"
              preserveAspectRatio="none"
            >
              <defs>
                <linearGradient id="{id}-band" x2="0" y2="1">
                  <stop stop-color="var(--day)" stop-opacity=".21" />
                  <stop offset="1" stop-color="var(--night)" stop-opacity=".21" />
                </linearGradient>
              </defs>
              <path class="band" d={graph.band} fill="url(#{id}-band)" />
              <path d={graph.dayPath} stroke="var(--day)" />
              <path d={graph.nightPath} stroke="var(--night)" />
            </svg>
            <ol aria-label="Daily weather">
              {#each graph.columns as { date, day, night } (date)}
                {@const dy = day?.y ?? 0}
                {@const ny = night?.y ?? 80}
                {@const average = day?.historical.length || night?.historical.length}
                <li
                  class:equal={day?.y != null && day.y === night?.y}
                  class:warmer-night={dy > ny}
                  style:--upper={Math.min(dy, ny)}
                  style:--lower={Math.max(dy, ny)}
                >
                  <time datetime={date} class:average title={fullDate.format(Date.parse(date))}>
                    {(long ? fullDate : shortDate).format(Date.parse(date))}
                    {#if average}<History
                        size={14}
                        role="img"
                        aria-label="Includes 10-year averages"
                      />{/if}
                  </time>
                  {#if day}{@render reading(day, false)}{/if}
                  {#if night}
                    {@render reading(night, true)}
                  {:else if hasNights}
                    <span class="departure">Departure</span>
                  {/if}
                </li>
              {/each}
            </ol>
          </div>
        </div>
      </div>
    </section>
  {:else}
    <span class="setup"><CloudSun size={20} />Weather unavailable</span>
  {/if}
{/if}

<style>
  section.fade-in {
    animation: weather-reveal 0.2s ease-out backwards;
  }
  @keyframes weather-reveal {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
  .weather-skeleton {
    display: flex;
    flex-direction: column;
    animation: sk-breathe 1.8s ease-in-out infinite;
  }
  .sk-key {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 20px;
    height: 36px;
    margin-bottom: 6px;
  }
  .sk-key-pill {
    width: 68px;
    height: 16px;
  }
  .sk-grid {
    display: grid;
    grid-template-columns: repeat(var(--days), minmax(90px, 1fr));
    overflow: hidden;
  }
  .sk-col {
    display: grid;
    justify-items: center;
    align-items: center;
    grid-template-rows: 24px 68px 152px 68px;
  }
  .sk-bar {
    display: block;
    border-radius: 999px;
    background: var(--surface-sub);
  }
  .sk-date {
    width: 48px;
    height: 14px;
  }
  .sk-reading {
    display: grid;
    justify-items: center;
    gap: 6px;
  }
  .sk-circle {
    display: block;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    background: var(--surface-sub);
  }
  .sk-precip {
    width: 36px;
    height: 12px;
  }
  .sk-chart {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 26px;
  }
  .sk-temp {
    width: 34px;
    height: 14px;
  }
  .sk-temp-low {
    opacity: 0.7;
  }
  @keyframes sk-breathe {
    0%,
    100% {
      opacity: 0.52;
    }
    50% {
      opacity: 1;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .weather-skeleton {
      animation: none;
      opacity: 0.75;
    }
  }
  section,
  .setup {
    margin-bottom: 0;
  }
  section {
    container-type: inline-size;
    color: var(--ink-2);
    --day: var(--weather-day);
    --night: var(--weather-night);
  }
  .weather {
    --unit: 1px;
    --conditions: 68px;
    --axis: calc(60px + var(--conditions));
    --range: calc(80 * var(--unit));
  }
  .key {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 20px;
    margin-bottom: 6px;
  }
  .info {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    margin-inline: -8px;
    color: var(--ink-3);
    border-radius: 50%;
  }
  .info:hover {
    background: var(--surface-sub);
    color: var(--ink);
  }
  .period,
  .precipitation,
  .setup {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .period {
    color: var(--weather-day-fg);
    font-weight: 650;
    font-size: 0.9375rem;
  }
  .period.night {
    color: var(--weather-night-fg);
  }
  .setup {
    align-self: flex-start;
    padding: 0;
  }
  [popover] {
    max-width: min(390px, 90vw);
    border: 1px solid var(--line);
    border-radius: 18px;
    padding: 20px;
    background: var(--surface);
    color: var(--ink);
    box-shadow: var(--shadow-md);
    line-height: 1.5;
  }
  [popover]:popover-open {
    animation: weather-pop-in 0.18s cubic-bezier(0.22, 1, 0.36, 1) both;
  }
  @keyframes weather-pop-in {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.97);
    }
    to {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
  }
  dl {
    margin: 6px 0 12px;
    display: grid;
    gap: 6px;
    color: var(--ink-2);
  }
  dl div {
    display: flex;
    justify-content: space-between;
    gap: 12px;
  }
  dt {
    font-weight: 600;
    flex-shrink: 0;
  }
  dd {
    margin: 0;
    text-align: right;
    text-wrap: balance;
  }
  p {
    margin-top: 12px;
  }
  p :global(.lucide-history) {
    vertical-align: -2px;
    color: var(--night-ink);
  }
  p a {
    text-decoration: underline;
  }
  .scroll {
    overflow-x: auto;
    scroll-snap-type: x proximity;
    scrollbar-width: thin;
    scrollbar-color: #d6dae3 transparent;
  }
  .plot {
    position: relative;
    width: max-content;
    min-width: 100%;
  }
  ol {
    display: grid;
    grid-template-columns: repeat(var(--days), 1fr);
    list-style: none;
    padding: 0;
    margin: 0;
  }
  li {
    position: relative;
    min-width: 90px;
    display: grid;
    justify-items: center;
    grid-template-rows: 24px var(--conditions) calc(72px + var(--range)) var(--conditions);
    scroll-snap-align: start;
  }
  time {
    display: flex;
    align-items: center;
    gap: 3px;
    padding-inline: 5px;
    font-weight: 540;
    line-height: 24px;
    white-space: nowrap;
  }
  .average {
    color: var(--weather-night-fg);
  }
  .curves {
    position: absolute;
    top: var(--axis);
    width: 100%;
    height: var(--range);
    fill: none;
    overflow: visible;
    pointer-events: none;
  }
  .band {
    mask: linear-gradient(
        90deg,
        transparent,
        black min(25%, 80px),
        black max(75%, 100% - 80px),
        transparent
      )
      fill-box;
  }
  .curves path[stroke] {
    vector-effect: non-scaling-stroke;
    stroke-width: 2.5;
  }
  .reading {
    display: grid;
    justify-items: center;
    align-items: center;
    line-height: 20px;
    color: var(--ink);
  }
  .reading :global(svg[role='img']) {
    width: 50px;
    height: 46px;
  }
  .reading.night,
  .departure {
    grid-row: 4;
    color: var(--weather-night-fg);
  }
  .departure {
    align-self: center;
    color: var(--ink-3);
  }
  strong {
    position: absolute;
    top: calc(var(--axis) + var(--upper) * var(--unit) - 29px);
    font-weight: 700;
    letter-spacing: -0.025em;
    font-variant-numeric: tabular-nums;
  }
  .night strong {
    top: calc(var(--axis) + var(--lower) * var(--unit) + 9px);
  }
  .point {
    position: absolute;
    top: calc(var(--axis) + var(--y) * var(--unit) - 5px);
    width: 10px;
    height: 10px;
    background: var(--surface);
    border: 2.2px solid var(--day);
    border-radius: 50%;
  }
  .night .point {
    border-color: var(--night);
  }
  .equal .night .point {
    clip-path: inset(50% 0 0);
  }
  .equal .night strong {
    width: 0;
    height: 0;
    overflow: hidden;
  }
  .warmer-night .reading:not(.night) strong {
    color: var(--weather-day-fg);
  }
  .warmer-night .night strong {
    color: var(--weather-night-fg);
  }
  .precipitation {
    color: var(--weather-precip);
    gap: 3px;
    font-weight: 550;
  }
  .precipitation :global(.lucide-droplet) {
    fill: #67b4f2;
    stroke: #438dd3;
  }
  .single .curves,
  .single .point {
    display: none;
  }
  .single li,
  .single .reading {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
  }
  .single strong {
    position: static;
  }
  @container (max-width: 579px) {
    .weather {
      --unit: 0.6px;
      --conditions: 56px;
    }
    .key {
      margin-bottom: 2px;
    }
    .scroll {
      margin-inline: -16px;
      padding-inline: 16px;
      scroll-padding-inline: 16px;
      mask-image: linear-gradient(
        90deg,
        transparent,
        black 16px,
        black calc(100% - 16px),
        transparent
      );
    }
    li {
      min-width: 80px;
    }
    .reading :global(svg[role='img']) {
      width: 38px;
      height: 36px;
    }
  }
</style>
