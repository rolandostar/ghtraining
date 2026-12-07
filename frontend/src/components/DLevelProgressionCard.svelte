<script>
  import { telemetry } from '../lib/store.svelte.js';

  const dl = $derived(telemetry.dLevel);
  const fullTrend = $derived(dl?.trend || []);

  // TradingView-style dual-handle range state (0..1 fractions over fullTrend)
  let startFrac = $state(0);
  let endFrac = $state(1);
  let activePreset = $state('all');
  let initializedLen = $state(0);

  $effect(() => {
    const n = fullTrend.length;
    if (n > 0 && initializedLen === 0) {
      initializedLen = n;
      if (n > 30) {
        startFrac = (n - 30) / (n - 1);
        endFrac = 1;
        activePreset = '30';
      } else {
        startFrac = 0;
        endFrac = 1;
        activePreset = 'all';
      }
    }
  });

  function setPreset(sp) {
    const n = fullTrend.length;
    activePreset = sp;
    if (sp === 'all' || n <= 2) {
      startFrac = 0;
      endFrac = 1;
    } else {
      const count = Number(sp);
      startFrac = Math.max(0, (n - count) / Math.max(1, n - 1));
      endFrac = 1;
    }
  }

  let brushEl = $state(null);
  let dragMode = $state(null);
  let dragStartX = 0;
  let initS = 0;
  let initE = 1;

  function beginDrag(mode, e) {
    dragMode = mode;
    dragStartX = e.clientX;
    initS = startFrac;
    initE = endFrac;
    activePreset = 'custom';
    e.preventDefault();
    e.stopPropagation();
  }

  function onWindowMove(e) {
    if (!dragMode || !brushEl) return;
    const rect = brushEl.getBoundingClientRect();
    if (!rect.width) return;
    const df = (e.clientX - dragStartX) / rect.width;
    const minGap = Math.max(0.06, 2 / Math.max(2, fullTrend.length - 1));
    if (dragMode === 'left') {
      startFrac = Math.max(0, Math.min(initE - minGap, initS + df));
    } else if (dragMode === 'right') {
      endFrac = Math.min(1, Math.max(initS + minGap, initE + df));
    } else {
      const w = initE - initS;
      const ns = Math.max(0, Math.min(1 - w, initS + df));
      startFrac = ns;
      endFrac = ns + w;
    }
  }

  function onWindowUp() {
    dragMode = null;
  }

  const miniBrushPts = $derived.by(() => {
    if (fullTrend.length < 2) return '';
    const vals = fullTrend.map((p) => Number(p.value));
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = Math.max(maxV - minV, 0.1);
    return fullTrend
      .map((p, i) => {
        const x = (i / (fullTrend.length - 1)) * 460;
        const y = 26 - ((Number(p.value) - minV) / span) * 22;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  });

  const chart = $derived.by(() => {
    if (fullTrend.length < 2) return null;
    const n = fullTrend.length;
    const sIdx = Math.max(0, Math.min(n - 2, Math.round(startFrac * (n - 1))));
    const eIdx = Math.max(sIdx + 1, Math.min(n - 1, Math.round(endFrac * (n - 1))));
    const slice = fullTrend.slice(sIdx, eIdx + 1);

    const w = 460;
    const h = 128;
    const padL = 40;
    const padR = 12;
    const padT = 14;
    const padB = 14;

    const vals = slice.map((p) => Number(p.value));
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = Math.max(maxV - minV, 0.22);
    const lo = Math.max(0, minV - span * 0.14);
    const hi = maxV + span * 0.14;

    const xOf = (i) => padL + (i / Math.max(1, slice.length - 1)) * (w - padL - padR);
    const yOf = (v) => padT + (1 - (v - lo) / (hi - lo)) * (h - padT - padB);

    const pts = slice.map((p, i) => `${xOf(i).toFixed(1)},${yOf(Number(p.value)).toFixed(1)}`).join(' ');
    const areaPts = `${xOf(0).toFixed(1)},${(h - padB).toFixed(1)} ${pts} ${xOf(slice.length - 1).toFixed(1)},${(h - padB).toFixed(1)}`;
    const ticks = [hi, (lo + hi) / 2, lo].map((v) => ({ val: v.toFixed(1), y: yOf(v) }));
    const dots = slice.map((p, i) => ({
      cx: xOf(i),
      cy: yOf(Number(p.value)),
      isLast: i === slice.length - 1,
      tip: `Run #${p.run}: ${p.title} (${p.level}) → ${Number(p.value).toFixed(2)} D`
    }));
    const delta = Number(slice[slice.length - 1].value) - Number(slice[0].value);

    return {
      w,
      h,
      padL,
      padR,
      pts,
      areaPts,
      ticks,
      dots,
      delta,
      first: slice[0],
      last: slice[slice.length - 1]
    };
  });
</script>

<svelte:window onpointermove={onWindowMove} onpointerup={onWindowUp} />

{#if dl && dl.value != null}
  <article class="section-box">
    <div class="section-head">
      <h2 class="section-title">
        {#if chart}
          D-Level Climb · Runs #{chart.first.run}–#{chart.last.run}
        {:else}
          D-Level Climb
        {/if}
      </h2>
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        {#if chart}
          <span
            class="mono"
            style="font-size:12px;font-weight:600;"
            style:color={chart.delta >= 0 ? 'var(--green)' : 'var(--red)'}
          >
            {chart.delta >= 0 ? `+${chart.delta.toFixed(2)} D` : `${chart.delta.toFixed(2)} D`}
          </span>
        {/if}
        {#if fullTrend.length >= 6}
          <div class="range-presets" role="group" aria-label="Run window presets">
            <button type="button" class="preset-btn" aria-pressed={activePreset === '15'} onclick={() => setPreset('15')}>15R</button>
            <button type="button" class="preset-btn" aria-pressed={activePreset === '30'} onclick={() => setPreset('30')}>30R</button>
            <button type="button" class="preset-btn" aria-pressed={activePreset === 'all'} onclick={() => setPreset('all')}>All</button>
          </div>
        {/if}
      </div>
    </div>

    {#if chart}
      <svg viewBox="0 0 {chart.w} {chart.h}" width="100%" height="128" style="display:block;" aria-label="D-Level progression chart">
        <defs>
          <linearGradient id="dlAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#DAFA9C" stop-opacity="0.22" />
            <stop offset="100%" stop-color="#DAFA9C" stop-opacity="0.0" />
          </linearGradient>
        </defs>
        {#each chart.ticks as tk}
          <line x1={chart.padL} y1={tk.y} x2={chart.w - chart.padR} y2={tk.y} stroke="#262B34" stroke-width="1" />
          <text x={chart.padL - 6} y={tk.y + 4} text-anchor="end" fill="#8F98A8" font-size="11" font-family="IBM Plex Mono, monospace">
            {tk.val}
          </text>
        {/each}
        <polygon points={chart.areaPts} fill="url(#dlAreaGrad)" />
        <polyline points={chart.pts} fill="none" stroke="#DAFA9C" stroke-width="2.2" stroke-linejoin="round" />
        {#each chart.dots as dot}
          <circle cx={dot.cx} cy={dot.cy} r={dot.isLast ? 4 : 2.3} fill={dot.isLast ? '#DAFA9C' : '#9DC26B'}>
            <title>{dot.tip}</title>
          </circle>
        {/each}
      </svg>

      {#if fullTrend.length >= 3}
        <div class="brush-wrap" bind:this={brushEl} aria-label="Drag handles to filter run range">
          <svg class="brush-svg" viewBox="0 0 460 30" preserveAspectRatio="none" aria-hidden="true">
            <polygon points={`0,30 ${miniBrushPts} 460,30`} fill="rgba(218, 250, 156, 0.14)" />
            <polyline fill="none" stroke="#9DC26B" stroke-width="1.5" points={miniBrushPts} />
          </svg>
          <div class="brush-shade" style="left:0;width:{startFrac * 100}%;"></div>
          <div class="brush-shade" style="right:0;width:{(1 - endFrac) * 100}%;"></div>
          <div
            class="brush-window"
            role="slider"
            tabindex="0"
            aria-label="Pan selected run window"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(startFrac * 100)}
            style="left:{startFrac * 100}%;width:{Math.max(4, (endFrac - startFrac) * 100)}%;"
            onpointerdown={(e) => beginDrag('pan', e)}
          >
            <div
              class="brush-handle left"
              role="slider"
              tabindex="0"
              aria-label="Drag start run"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(startFrac * 100)}
              title="Drag start run"
              onpointerdown={(e) => beginDrag('left', e)}
            ></div>
            <div
              class="brush-handle right"
              role="slider"
              tabindex="0"
              aria-label="Drag end run"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(endFrac * 100)}
              title="Drag end run"
              onpointerdown={(e) => beginDrag('right', e)}
            ></div>
          </div>
        </div>
      {/if}

      <div class="chart-meta">
        <span>Run #{chart.first.run} ({Number(chart.first.value).toFixed(2)} D)</span>
        <span>Run #{chart.last.run} ({Number(chart.last.value).toFixed(2)} D)</span>
      </div>
    {:else}
      <div class="mono" style="font-size:12px;color:var(--ink-faint);padding:16px 0;">
        Log a few more runs to plot your D-Level climb.
      </div>
    {/if}
  </article>
{/if}
