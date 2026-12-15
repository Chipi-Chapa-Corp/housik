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
  import type { PageData } from '../routes/trip/[id]/$types';

  type Weather = Extract<PageData, { access: 'member' }>['weather'];
  let { weather, onLocation }: { weather: Weather; onLocation: () => void } = $props();
  const id = $props.id();
  let showNight = $state(false);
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

  function curve(days: { temperature: number | null }[]) {
    const temperatures = days.map((day) => day.temperature).filter((t) => t !== null);
    if (temperatures.length !== days.length) return null;
    const high = Math.max(...temperatures),
      low = Math.min(...temperatures);
    const scale = 22 / Math.max(6, high - low);
    const heights = temperatures.map((t) => 16 + ((high + low) / 2 - t) * scale);
    let path = `M0 ${heights[0]} H50`;
    for (let i = 1; i < heights.length; i++) {
      const x = i * 100;
      path += ` C${x} ${heights[i - 1]} ${x} ${heights[i]} ${x + 50} ${heights[i]}`;
    }
    return { heights, path: path + ` H${days.length * 100}` };
  }
</script>

{#await weather then report}
  {#if report === 'location'}
    <button class="location-link setup" onclick={onLocation}>
      <CloudSun size={20} /> Add a map pin for weather
    </button>
  {:else if report}
    {@const night = showNight && report.nights.length > 0}
    {@const readings = night ? report.nights : report.days}
    {@const historical = readings.some((day) => day.historical.length)}
    {@const graph = curve(readings)}
    {@const dateLabel = readings.length > 14 ? fullDate : shortDate}
    {#if [...report.days, ...report.nights].some((day) => day.temperature !== null || day.chance !== null)}
      <section aria-label="Trip weather" class:night>
        {#if report.nights.length}
          <div class="period" role="group" aria-label="Time of day">
            <button
              aria-label="Day"
              title="Day · 12:00"
              aria-pressed={!night}
              onclick={() => (showNight = false)}><Sun size={20} /></button
            >
            <button
              aria-label="Night"
              title="Night · 03:00"
              aria-pressed={night}
              onclick={() => (showNight = true)}><Moon size={19} /></button
            >
          </div>
        {/if}
        <div popover="auto" id="{id}-info">
          <p>
            Temperature is how it feels at {night
              ? '03:00 the following morning'
              : '12:00 local time'}. The percentage is the chance of precipitation in the preceding
            hour.
          </p>
          {#if historical}
            <p>
              <History size={16} /> <b>10-year average</b> · {report.lastYear - 9}–{report.lastYear}
            </p>
            <p>
              Marked values use the same local hour within seven days of each date. Snowflakes
              indicate that snow is the more likely form of precipitation.
            </p>
          {/if}
          <p>
            Rounded from <a href="https://open-meteo.com/" target="_blank" rel="noreferrer"
              >Open-Meteo<ArrowUpRight size={14} /></a
            >
            ·
            <a href="https://open-meteo.com/en/licence" target="_blank" rel="noreferrer"
              >CC BY 4.0</a
            >
          </p>
        </div>
        <div class="scroll">
          <ol
            aria-label={night ? 'Nightly weather' : 'Daily weather'}
            class:long={dateLabel === fullDate}
            style:--days={readings.length}
          >
            {#if graph}
              <li class="curve" aria-hidden="true" role="presentation">
                <svg
                  width="100%"
                  height="44"
                  viewBox="0 0 {readings.length * 100} 44"
                  preserveAspectRatio="none"
                >
                  <defs>
                    <linearGradient id="{id}-area" x2="0" y2="1">
                      <stop stop-color="var(--curve)" stop-opacity=".28" />
                      <stop offset="1" stop-color="var(--curve)" stop-opacity="0" />
                    </linearGradient>
                  </defs>
                  <path d="{graph.path} V44 H0Z" fill="url(#{id}-area)" />
                  <path
                    d={graph.path}
                    fill="none"
                    stroke="var(--curve)"
                    vector-effect="non-scaling-stroke"
                    stroke-width="2.5"
                  />
                </svg>
              </li>
            {/if}
            {#each readings as day, i (day.date)}
              {@const average = day.historical.length === 3}
              <li class="day">
                <time
                  class:average
                  datetime={day.date}
                  title={fullDate.format(Date.parse(day.date))}
                >
                  {dateLabel.format(Date.parse(day.date))}
                  {#if average}<History size={14} aria-label="10-year average" />{/if}
                </time>
                <button
                  class="conditions"
                  popovertarget="{id}-info"
                  aria-label="Weather details for {day.date}"
                >
                  <WeatherIcon sky={day.sky} {night} />
                  {#if !average && day.historical.includes('sky')}
                    <History size={14} aria-label="10-year average" />
                  {:else if i === 0}<Info size={14} />{/if}
                </button>
                <strong
                  class:point={graph}
                  style:--y="{graph ? graph.heights[i] : 16}px"
                  title={night
                    ? 'Feels like at 03:00 the following morning'
                    : 'Feels like at 12:00'}
                >
                  {day.temperature === null ? '–' : day.temperature + '°C'}
                  {#if !average && day.historical.includes('temperature')}<History
                      size={14}
                      aria-label="10-year average"
                    />{/if}
                </strong>
                <span class="precipitation">
                  {#if day.chance === null}–
                  {:else}
                    {#if day.snow}<Snowflake
                        size={17}
                        aria-label="Chance of precipitation (snow)"
                      />
                    {:else}<Droplet size={16} aria-label="Chance of precipitation" />{/if}
                    {day.chance}%
                    {#if !average && day.historical.includes('chance')}<History
                        size={14}
                        aria-label="10-year average"
                      />{/if}
                  {/if}
                </span>
              </li>
            {/each}
          </ol>
        </div>
      </section>
    {:else}
      <span class="setup"><CloudSun size={20} />Weather unavailable</span>
    {/if}
  {/if}
{/await}

<style>
  section,
  .setup {
    margin-bottom: 28px;
  }
  section {
    display: flex;
    align-items: center;
    --curve: #eda143;
    color: #384b61;
  }
  .night {
    --curve: #8988d1;
  }
  .period {
    display: grid;
    padding: 3px;
    border-radius: 24px;
    background: #e9ebef;
  }
  .period button {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    color: #637082;
  }
  .period button[aria-pressed='true'] {
    background: white;
    box-shadow: 0 1px 5px #25394c1c;
    color: #c97b17;
  }
  .night .period button[aria-pressed='true'] {
    color: #6157ab;
  }
  span,
  time,
  .setup {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .setup {
    align-self: flex-start;
    padding: 0;
  }
  [popover] {
    max-width: min(390px, 90vw);
    border: 0;
    border-radius: 16px;
    padding: 20px;
    color: var(--ink);
    box-shadow: 0 8px 40px #22314526;
    line-height: 1.5;
  }
  p + p {
    margin-top: 12px;
  }
  p a {
    text-decoration: underline;
  }
  .conditions {
    display: flex;
    position: relative;
    padding: 0;
    border-radius: 50%;
  }
  .conditions :global(svg + svg) {
    position: absolute;
    top: 0;
    right: -6px;
    color: #596777;
  }
  .scroll {
    flex: 1;
    overflow-x: auto;
    scroll-snap-type: x proximity;
    scrollbar-width: thin;
  }
  ol {
    display: grid;
    grid-template-columns: repeat(var(--days), minmax(0, 1fr));
    min-width: calc(var(--days) * 73px);
    list-style: none;
    padding: 0;
    margin: 0;
    position: relative;
  }
  ol.long {
    min-width: calc(var(--days) * 130px);
  }
  .day {
    display: grid;
    justify-items: center;
    align-items: center;
    grid-template-rows: 22px 64px 67px 20px;
    scroll-snap-align: start;
  }
  time {
    font-weight: 500;
    gap: 3px;
    white-space: nowrap;
  }
  .average {
    color: #594979;
  }
  .curve {
    position: absolute;
    inset: auto 0 20px;
    height: 44px;
    pointer-events: none;
    mask-image: linear-gradient(to right, transparent, black 7%, black 93%, transparent);
  }
  strong {
    position: relative;
    align-self: start;
    line-height: 20px;
    top: calc(var(--y) - 7px);
    font-weight: 700;
    color: var(--ink);
  }
  .point::after {
    content: '';
    position: absolute;
    top: 25px;
    left: calc(50% - 5px);
    width: 6px;
    height: 6px;
    background: white;
    border: 2px solid var(--curve);
    border-radius: 50%;
  }
  .precipitation {
    color: #315d8a;
    gap: 3px;
    font-weight: 500;
  }
  .precipitation :global(.lucide-droplet) {
    fill: #67b4f2;
    stroke: #438dd3;
  }
</style>
