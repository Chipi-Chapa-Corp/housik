<script lang="ts">
  import { ArrowUpRight, CloudSun, Droplet, History, Info } from '@lucide/svelte';
  import WeatherIcon from './WeatherIcon.svelte';
  import type { PageData } from '../routes/trip/[id]/$types';

  type Weather = Extract<PageData, { access: 'member' }>['weather'];
  let { weather, onLocation }: { weather: Weather; onLocation: () => void } = $props();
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
    {@const historical = report.days.some((day) => day.historical)}
    {@const graph = curve(report.days)}
    {@const dateLabel = report.days.length > 14 ? fullDate : shortDate}
    {#if report.days.some((day) => day.temperature !== null)}
      <section aria-label="Trip weather">
        <div popover="auto" id="{id}-info">
          <p>
            Temperature is how it feels outside at 12:00 local time. The drop shows the chance of
            more than 0.1 mm of precipitation in the hour before noon.
          </p>
          {#if historical}
            <p>
              <History size={16} /> <b>10-year average</b> · {report.lastYear - 9}–{report.lastYear}
            </p>
            <p>
              Marked days show typical conditions, averaged over the week either side of each date.
              The icon shows the most common weather.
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
            aria-label="Daily weather"
            class:long={dateLabel === fullDate}
            style:--days={report.days.length}
          >
            {#if graph}
              <li class="curve" aria-hidden="true" role="presentation">
                <svg
                  width="100%"
                  height="44"
                  viewBox="0 0 {report.days.length * 100} 44"
                  preserveAspectRatio="none"
                >
                  <defs>
                    <linearGradient id="{id}-area" x2="0" y2="1">
                      <stop stop-color="#ffbf65" stop-opacity=".36" />
                      <stop offset="1" stop-color="#ffcf82" stop-opacity="0" />
                    </linearGradient>
                  </defs>
                  <path d="{graph.path} V44 H0Z" fill="url(#{id}-area)" />
                  <path
                    d={graph.path}
                    fill="none"
                    stroke="#eda143"
                    vector-effect="non-scaling-stroke"
                    stroke-width="2.5"
                  />
                </svg>
              </li>
            {/if}
            {#each report.days as day, i (day.date)}
              <li class="day">
                <time
                  class:average={day.historical}
                  datetime={day.date}
                  title={fullDate.format(Date.parse(day.date))}
                >
                  {dateLabel.format(Date.parse(day.date))}
                  {#if day.historical}<History size={14} aria-label="10-year average" />{/if}
                </time>
                <button
                  class="conditions"
                  popovertarget="{id}-info"
                  aria-label="Weather details for {day.date}"
                >
                  <WeatherIcon sky={day.sky} />
                  {#if i === 0}<Info size={14} />{/if}
                </button>
                {#if day.temperature !== null}
                  <strong
                    class:point={graph}
                    style:--y="{graph ? graph.heights[i] : 16}px"
                    title="Feels like at 12:00">{day.temperature}°C</strong
                  >
                  <span class="rain"
                    ><Droplet size={16} aria-label="Chance of precipitation" />{day.chance}%</span
                  >
                {:else}
                  <span aria-label="Unavailable">–</span>
                {/if}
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
    color: #384b61;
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
  .conditions :global(.lucide-info) {
    position: absolute;
    top: 0;
    right: -9px;
    color: #596777;
  }
  .scroll {
    overflow-x: auto;
    scroll-snap-type: x proximity;
    scrollbar-width: thin;
  }
  ol {
    display: grid;
    grid-template-columns: repeat(var(--days), minmax(0, 1fr));
    min-width: calc(var(--days) * 82px);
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
    border: 2px solid #e7922d;
    border-radius: 50%;
  }
  .rain {
    color: #315d8a;
    gap: 3px;
    font-weight: 500;
  }
  .rain :global(svg) {
    fill: #67b4f2;
    stroke: #438dd3;
  }
</style>
