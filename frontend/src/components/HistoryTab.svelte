<script>
  import { telemetry } from '../lib/store.svelte.js';
  import HistoryRunCard from './HistoryRunCard.svelte';

  const LS_HIST_KEY = 'gh_history_filters_v1';
  const savedHist = (() => {
    try {
      return typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(LS_HIST_KEY) || '{}') : {};
    } catch {
      return {};
    }
  })();

  let startFrac = $state(0);
  let endFrac = $state(1);
  let activePreset = $state(savedHist.preset || 'all');
  let initializedLen = $state(0);
  let hoverIdx = $state(-1);
  let brushEl = $state(null);
  let dragMode = null;
  let dragOriginX = 0;
  let dragOriginStart = 0;
  let dragOriginEnd = 1;

  // Quick history filters (persisted across reloads)
  let searchQuery = $state(typeof savedHist.q === 'string' ? savedHist.q : '');
  let diffFilter = $state(savedHist.diff || 'all');
  let outcomeFilter = $state(savedHist.outcome || 'all');
  let highlightedRunNum = $state(null);
  let highlightTimer = null;

  $effect(() => {
    try {
      localStorage.setItem(
        LS_HIST_KEY,
        JSON.stringify({
          q: searchQuery,
          diff: diffFilter,
          outcome: outcomeFilter,
          preset: activePreset === 'custom' ? 'all' : activePreset
        })
      );
    } catch {}
  });

  function jumpToRun(num) {
    highlightedRunNum = num;
    if (highlightTimer) clearTimeout(highlightTimer);
    highlightTimer = setTimeout(() => (highlightedRunNum = null), 2600);
    requestAnimationFrame(() => {
      const el = document.getElementById(`run-card-${num}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  }

  $effect(() => {
    const target = telemetry.pendingHistoryJump;
    if (target != null) {
      // Clear filters if needed so the target run card is visible
      if (searchQuery || diffFilter !== 'all' || outcomeFilter !== 'all') {
        searchQuery = '';
        diffFilter = 'all';
        outcomeFilter = 'all';
      }
      telemetry.pendingHistoryJump = null;
      setTimeout(() => jumpToRun(target), 60);
    }
  });

  const runs = $derived(telemetry.history);

  // Enrich each run with its Chart D for the Y2 overlay
  const enrichedRuns = $derived.by(() => {
    return runs.map((r, i) => {
      const s = telemetry.findSong(r.title);
      const diff = r.difficulty_played || 'Hard';
      const emhxD = s?.emhx?.[diff]?.D;
      const chartD =
        emhxD != null
          ? Number(emhxD)
          : r.difficulty != null && Number(r.difficulty) > 0
            ? Number(r.difficulty)
            : s?.difficulty != null
              ? Number(s.difficulty)
              : null;
      const isFail = r.outcome === 'Failed';
      const acc = isFail ? 0 : Number(r.exact_accuracy ?? r.accuracy ?? 0);
      return {
        item: r,
        num: r.song_number || i + 1,
        idx: i,
        acc: Number.isFinite(acc) ? Math.max(0, Math.min(100, acc)) : 0,
        isFail,
        isFC: !isFail && (acc >= 99.95 || String(r.outcome || '').includes('FC')),
        chartD
      };
    });
  });

  $effect(() => {
    const n = enrichedRuns.length;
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
    const n = enrichedRuns.length;
    activePreset = sp;
    if (sp === 'all' || n <= 2) {
      startFrac = 0;
      endFrac = 1;
      return;
    }
    const count = Math.min(n, Number(sp));
    startFrac = Math.max(0, (n - count) / Math.max(1, n - 1));
    endFrac = 1;
  }

  function startBrushDrag(mode, e) {
    if (!brushEl) return;
    e.preventDefault();
    dragMode = mode;
    dragOriginX = e.clientX;
    dragOriginStart = startFrac;
    dragOriginEnd = endFrac;
    activePreset = 'custom';
    window.addEventListener('pointermove', onBrushMove);
    window.addEventListener('pointerup', onBrushUp);
  }

  function onBrushMove(e) {
    if (!dragMode || !brushEl) return;
    const rect = brushEl.getBoundingClientRect();
    const dx = (e.clientX - dragOriginX) / Math.max(1, rect.width);
    const minSpan = Math.min(0.4, 2 / Math.max(2, enrichedRuns.length - 1));
    if (dragMode === 'left') {
      startFrac = Math.max(0, Math.min(dragOriginEnd - minSpan, dragOriginStart + dx));
    } else if (dragMode === 'right') {
      endFrac = Math.min(1, Math.max(dragOriginStart + minSpan, dragOriginEnd + dx));
    } else if (dragMode === 'pan') {
      const span = dragOriginEnd - dragOriginStart;
      let ns = dragOriginStart + dx;
      if (ns < 0) ns = 0;
      if (ns + span > 1) ns = 1 - span;
      startFrac = ns;
      endFrac = ns + span;
    }
  }

  function onBrushUp() {
    dragMode = null;
    window.removeEventListener('pointermove', onBrushMove);
    window.removeEventListener('pointerup', onBrushUp);
  }

  const chart = $derived.by(() => {
    const n = enrichedRuns.length;
    if (!n) return null;
    const i0 = Math.max(0, Math.min(n - 1, Math.round(startFrac * (n - 1))));
    const i1 = Math.max(i0, Math.min(n - 1, Math.round(endFrac * (n - 1))));
    const slice = enrichedRuns.slice(i0, i1 + 1);
    if (!slice.length) return null;

    const w = 860;
    const h = 190;
    const padL = 42;
    const padR = 46;
    const padT = 16;
    const padB = 26;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    // Y1: Accuracy % (50..100 for readable contrast, clamping lower/failed)
    const accMin = 50;
    const accMax = 100;
    const yAcc = (v) => padT + (1 - (Math.max(accMin, Math.min(accMax, v)) - accMin) / (accMax - accMin)) * plotH;

    // Y2: Song Chart D (auto-scaled to visible slice)
    const dVals = slice.map((s) => s.chartD).filter((v) => v != null && Number.isFinite(v));
    const dLo = dVals.length ? Math.max(0, Math.floor((Math.min(...dVals) - 1) * 2) / 2) : 0;
    const dHi = dVals.length ? Math.max(dLo + 2, Math.ceil((Math.max(...dVals) + 1) * 2) / 2) : 15;
    const yD = (v) => padT + (1 - (v - dLo) / (dHi - dLo)) * plotH;

    const slotW = plotW / Math.max(1, slice.length);
    const barW = Math.min(24, Math.max(4, slotW * 0.56));
    const xOf = (i) => padL + slotW * (i + 0.5);

    const bars = slice.map((r, i) => {
      const cx = xOf(i);
      const dTop = r.chartD != null ? yD(r.chartD) : padT + plotH - 4;
      const barH = Math.max(4, padT + plotH - dTop);
      const accY = r.isFail ? null : yAcc(r.acc);
      const dotColor = r.isFail
        ? '#F87171'
        : r.isFC
          ? '#DAFA9C'
          : r.acc >= 95
            ? '#4ADE80'
            : r.acc >= 88
              ? '#F5B841'
              : '#F87171';
      return {
        ...r,
        cx,
        x: cx - barW / 2,
        y: dTop,
        w: barW,
        h: barH,
        accY,
        dotColor
      };
    });

    const accLinePts = bars
      .filter((b) => b.accY != null)
      .map((b) => `${b.cx.toFixed(1)},${b.accY.toFixed(1)}`)
      .join(' ');

    const accTicks = [100, 88, 75, 50].map((v) => ({ label: `${v}%`, y: yAcc(v) }));
    const dTicks = [dHi, (dLo + dHi) / 2, dLo].map((v) => ({ label: `${v.toFixed(1)} D`, y: yD(v) }));

    return {
      w,
      h,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      bars,
      accLinePts,
      accTicks,
      dTicks,
      firstNum: slice[0].num,
      lastNum: slice[slice.length - 1].num
    };
  });

  // Minimap preview across ALL runs inside the brush scrubber
  const miniMap = $derived.by(() => {
    const n = enrichedRuns.length;
    if (!n) return { bars: [], accPts: '' };
    const mw = 460;
    const mh = 30;
    const dVals = enrichedRuns.map((r) => r.chartD).filter((v) => v != null && Number.isFinite(v));
    const dLo = dVals.length ? Math.max(0, Math.min(...dVals) - 1) : 0;
    const dHi = dVals.length ? Math.max(dLo + 2, Math.max(...dVals) + 1) : 15;
    const slot = mw / Math.max(1, n);
    const bw = Math.max(1.5, Math.min(8, slot * 0.6));
    const bars = enrichedRuns.map((r, i) => {
      const cx = slot * (i + 0.5);
      const frac = r.chartD != null ? (r.chartD - dLo) / (dHi - dLo) : 0.15;
      const bh = Math.max(2, frac * (mh - 4));
      return { x: cx - bw / 2, y: mh - bh, w: bw, h: bh };
    });
    const accPts = enrichedRuns
      .map((r, i) => {
        if (r.isFail) return null;
        const cx = slot * (i + 0.5);
        const af = (Math.max(50, Math.min(100, r.acc)) - 50) / 50;
        const cy = 3 + (1 - af) * (mh - 6);
        return `${cx.toFixed(1)},${cy.toFixed(1)}`;
      })
      .filter(Boolean)
      .join(' ');
    return { bars, accPts };
  });

  const hoveredBar = $derived(
    chart && hoverIdx >= 0 && hoverIdx < chart.bars.length ? chart.bars[hoverIdx] : null
  );

  const filteredList = $derived.by(() => {
    const q = searchQuery.trim().toLowerCase();
    return enrichedRuns
      .filter((e) => {
        if (diffFilter !== 'all' && e.item.difficulty_played !== diffFilter) return false;
        if (outcomeFilter === 'fc' && !e.isFC) return false;
        if (outcomeFilter === '5star' && (e.isFail || Number(e.item.stars || 0) < 5)) return false;
        if (outcomeFilter === 'failed' && !e.isFail) return false;
        if (!q) return true;
        return `${e.item.title || ''} ${e.item.artist || ''}`.toLowerCase().includes(q);
      })
      .reverse();
  });

  // Group runs into practice sessions by date / >45 min gap
  const sessionGroups = $derived.by(() => {
    const groups = [];
    const todayStr = new Date().toISOString().slice(0, 10);
    const parseTs = (s) => {
      if (!s) return null;
      const d = new Date(String(s).replace(' ', 'T'));
      return Number.isFinite(d.getTime()) ? d : null;
    };
    for (const entry of filteredList) {
      const ts = parseTs(entry.item.logged_at);
      const dayKey = entry.item.logged_at ? String(entry.item.logged_at).slice(0, 10) : 'Earlier';
      const lastG = groups[groups.length - 1];
      let sameSession = false;
      if (lastG) {
        if (ts && lastG.lastTs) {
          sameSession = Math.abs(lastG.lastTs.getTime() - ts.getTime()) <= 45 * 60 * 1000;
        } else {
          sameSession = lastG.dayKey === dayKey;
        }
      }
      if (!sameSession) {
        groups.push({
          id: `${dayKey}_${entry.num}`,
          dayKey,
          label: dayKey === todayStr ? 'Today' : dayKey,
          lastTs: ts,
          entries: [entry]
        });
      } else {
        lastG.entries.push(entry);
        if (ts) lastG.lastTs = ts;
      }
    }
    return groups.map((g) => {
      const graded = g.entries.filter((e) => !e.isFail && e.acc > 0);
      const avgAcc = graded.length
        ? (graded.reduce((s, e) => s + e.acc, 0) / graded.length).toFixed(1)
        : null;
      return { ...g, avgAcc };
    });
  });
</script>

{#if !runs.length}
  <section class="section-box" style="padding:32px 24px;text-align:center;">
    <h2 class="section-title" style="margin-bottom:8px;">No Runs Logged Yet</h2>
    <p class="mono" style="margin:0;font-size:12px;color:var(--ink-muted);">
      Play a song in GHWT:DE or import a GHWT:DE .sav file from Settings to populate your history.
    </p>
  </section>
{:else}
  <!-- Overlapped Dual-Axis Chart: Accuracy % (Bars, Y1) + Song Chart D (Line, Y2) -->
  <section class="section-box" aria-label="Accuracy vs Difficulty chart">
    <div class="section-head" style="margin-bottom:10px;">
      <div>
        <h2 class="section-title">
          Accuracy % vs. Song Chart D
          {#if chart} · Runs #{chart.firstNum}–#{chart.lastNum}{/if}
        </h2>
        <div class="mono" style="font-size:12px;color:var(--ink-muted);margin-top:4px;display:flex;gap:14px;flex-wrap:wrap;">
          <span><span style="display:inline-block;width:12px;height:2px;background:#DAFA9C;margin-right:5px;vertical-align:3px;"></span>Y1: Accuracy % (Line)</span>
          <span><span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:rgba(56,189,248,0.42);margin-right:5px;vertical-align:-1px;"></span>Y2: Song Chart D (Bars)</span>
        </div>
      </div>

      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <div class="seg-pills" role="radiogroup" aria-label="Chart range presets">
          {#each [['15', '15R'], ['30', '30R'], ['all', 'All']] as [id, lbl]}
            <button
              type="button"
              class="seg-pill"
              class:active={activePreset === id}
              onclick={() => setPreset(id)}
            >
              {lbl}
            </button>
          {/each}
        </div>
        <button
          type="button"
          class="drawer-ghost-btn"
          style="padding:6px 11px;"
          onclick={() => telemetry.exportRunsCsv()}
        >
          Export CSV
        </button>
      </div>
    </div>

    <!-- Hover Telemetry Readout Bar -->
    <div class="mono" style="font-size:12px;color:var(--ink-muted);margin-bottom:8px;min-height:18px;">
      {#if hoveredBar}
        <strong style="color:var(--ink);">#{hoveredBar.num} {hoveredBar.item.title}</strong>
        <span> · {hoveredBar.item.difficulty_played}</span>
        <span> · {hoveredBar.isFail ? 'FAILED' : `${hoveredBar.acc.toFixed(1)}%`}</span>
        {#if hoveredBar.chartD != null}
          <span style="color:#38BDF8;"> · {hoveredBar.chartD.toFixed(2)} D</span>
        {/if}
        <span> · {hoveredBar.item.outcome}</span>
      {:else}
        Hover any bar or point to inspect run accuracy vs. song difficulty
      {/if}
    </div>

    {#if chart}
      <svg
        viewBox={`0 0 ${chart.w} ${chart.h}`}
        width="100%"
        height="190"
        role="img"
        aria-label="Accuracy vs Song Chart D"
        style="display:block;overflow:visible;"
        onmouseleave={() => (hoverIdx = -1)}
      >
        <!-- Horizontal grid lines + Y1 (Accuracy %) labels -->
        {#each chart.accTicks as t}
          <line x1={chart.padL} y1={t.y} x2={chart.w - chart.padR} y2={t.y} stroke="#282E38" stroke-width="1" stroke-dasharray={t.label === '50%' ? '' : '3 4'} />
          <text x={chart.padL - 6} y={t.y + 4} text-anchor="end" fill="#8C95A6" font-size="10.5" font-family="IBM Plex Mono, monospace">{t.label}</text>
        {/each}

        <!-- Y2 (Song Chart D) labels on right axis -->
        {#each chart.dTicks as t}
          <text x={chart.w - chart.padR + 6} y={t.y + 4} text-anchor="start" fill="#38BDF8" font-size="10.5" font-family="IBM Plex Mono, monospace">{t.label}</text>
        {/each}

        <!-- Song Chart D Bars (Y2 background) -->
        {#each chart.bars as b, i}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <rect
            x={b.x}
            y={b.y}
            width={b.w}
            height={b.h}
            rx="2"
            fill={hoverIdx === i ? 'rgba(56, 189, 248, 0.55)' : 'rgba(56, 189, 248, 0.24)'}
            stroke={hoverIdx === i ? '#38BDF8' : 'none'}
            stroke-width={hoverIdx === i ? '1.2' : '0'}
            style="cursor:pointer;"
            onmouseenter={() => (hoverIdx = i)}
            onclick={() => jumpToRun(b.num)}
          />
          {#if chart.bars.length <= 24 || i % Math.ceil(chart.bars.length / 12) === 0 || i === chart.bars.length - 1}
            <text x={b.cx} y={chart.h - 6} text-anchor="middle" fill="#6F7888" font-size="10" font-family="IBM Plex Mono, monospace">#{b.num}</text>
          {/if}
        {/each}

        <!-- Overlapped Accuracy % Line (Y1 foreground) -->
        {#if chart.accLinePts}
          <polyline
            fill="none"
            stroke="#DAFA9C"
            stroke-width="2.2"
            stroke-linejoin="round"
            stroke-linecap="round"
            points={chart.accLinePts}
            style="pointer-events:none;"
          />
        {/if}

        <!-- Accuracy Points / Fail Markers -->
        {#each chart.bars as b, i}
          {#if b.isFail}
            <text
              x={b.cx}
              y={chart.padT + chart.plotH - 4}
              text-anchor="middle"
              fill="#F87171"
              font-size="11"
              font-weight="700"
              font-family="IBM Plex Mono, monospace"
              style="pointer-events:none;"
            >✕</text>
          {:else if b.accY != null}
            <circle
              cx={b.cx}
              cy={b.accY}
              r={hoverIdx === i ? 5 : 3.4}
              fill={hoverIdx === i ? '#F8FAFC' : b.dotColor}
              stroke="#101216"
              stroke-width="1.2"
              style="pointer-events:none;"
            />
          {/if}
        {/each}
      </svg>

      <!-- TradingView-style dual-handle range scrubber with miniature minimap -->
      {#if enrichedRuns.length > 2}
        <div
          class="brush-wrap"
          bind:this={brushEl}
          style="margin-top:10px;"
          aria-label="History chart range scrubber"
        >
          <svg class="brush-svg" viewBox="0 0 460 30" preserveAspectRatio="none" aria-hidden="true">
            {#each miniMap.bars as mb}
              <rect x={mb.x} y={mb.y} width={mb.w} height={mb.h} fill="rgba(56, 189, 248, 0.35)" />
            {/each}
            {#if miniMap.accPts}
              <polyline fill="none" stroke="#DAFA9C" stroke-width="1.3" points={miniMap.accPts} />
            {/if}
          </svg>
          <div class="brush-shade" style="left:0;width:{startFrac * 100}%;"></div>
          <div class="brush-shade" style="right:0;width:{(1 - endFrac) * 100}%;"></div>
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="brush-window"
            style:left={`${(startFrac * 100).toFixed(2)}%`}
            style:width={`${Math.max(4, (endFrac - startFrac) * 100).toFixed(2)}%`}
            onpointerdown={(e) => startBrushDrag('pan', e)}
          >
            <div
              class="brush-handle left"
              onpointerdown={(e) => { e.stopPropagation(); startBrushDrag('left', e); }}
            ></div>
            <div
              class="brush-handle right"
              onpointerdown={(e) => { e.stopPropagation(); startBrushDrag('right', e); }}
            ></div>
          </div>
        </div>
      {/if}
    {/if}
  </section>

  <!-- History Search & Quick Filters -->
  <section class="section-box" style="padding:14px 18px;" aria-label="History filters">
    <div class="cat-top-row">
      <div class="cat-search-wrap">
        <svg class="cat-search-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.3-4.3" />
        </svg>
        <input
          type="text"
          class="cat-search-input"
          bind:value={searchQuery}
          placeholder="Filter history by song or artist..."
          aria-label="Filter history"
        />
        {#if searchQuery}
          <button type="button" class="cat-search-clear" aria-label="Clear search" onclick={() => (searchQuery = '')}>
            ✕
          </button>
        {/if}
      </div>

      <div class="seg-pills" role="radiogroup" aria-label="Difficulty filter">
        {#each [['all', 'All'], ['Easy', 'Easy'], ['Medium', 'Med'], ['Hard', 'Hard'], ['Expert', 'Expert']] as [id, lbl]}
          <button type="button" class="seg-pill" class:active={diffFilter === id} onclick={() => (diffFilter = id)}>
            {lbl}
          </button>
        {/each}
      </div>

      <div class="seg-pills" role="radiogroup" aria-label="Outcome filter">
        {#each [['all', 'All'], ['fc', 'FC'], ['5star', '5★'], ['failed', 'Failed']] as [id, lbl]}
          <button type="button" class="seg-pill" class:active={outcomeFilter === id} onclick={() => (outcomeFilter = id)}>
            {lbl}
          </button>
        {/each}
      </div>

      <span class="mono" style="font-size:12px;color:var(--ink-muted);margin-left:auto;">
        <strong style="color:var(--ink);">{filteredList.length}</strong> / {runs.length} runs
      </span>
    </div>
  </section>

  <!-- Run Log Cards grouped by session -->
  <div style="display:flex;flex-direction:column;gap:14px;">
    {#each sessionGroups as grp (grp.id)}
      <div style="display:flex;flex-direction:column;gap:8px;">
        <div class="hist-session-div">
          <span class="mono" style="font-size:12px;font-weight:600;color:var(--ink-muted);text-transform:uppercase;letter-spacing:0.06em;">
            {grp.label}
          </span>
          <span class="mono" style="font-size:12px;color:var(--ink-faint);">
            {grp.entries.length} {grp.entries.length === 1 ? 'run' : 'runs'}{grp.avgAcc ? ` · ${grp.avgAcc}% avg` : ''}
          </span>
        </div>
        {#each grp.entries as entry (`${entry.num}:${entry.item.title}`)}
          <HistoryRunCard
            item={entry.item}
            num={entry.num}
            chartD={entry.chartD}
            highlighted={highlightedRunNum === entry.num}
          />
        {/each}
      </div>
    {/each}
  </div>
{/if}
