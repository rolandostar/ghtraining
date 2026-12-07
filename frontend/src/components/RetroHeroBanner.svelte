<script>
  import { telemetry } from '../lib/store.svelte.js';

  let { retro, dismissible = false, deletable = false } = $props();
  let confirmDelete = $state(false);

  const stamp = $derived(retro?.logged_at || retro?.created_at || '');
  const blockSize = $derived(Math.max(1, Number(retro?.block_size || 5)));
  const endRun = $derived(Number(retro?.at_song_count || 0));
  const startRun = $derived(endRun > 0 ? Math.max(1, endRun - blockSize + 1) : 1);

  const titleText = $derived(
    retro?.title ||
      (endRun > 0 ? `5-Song Retro · Runs #${startRun}–#${endRun}` : '5-Song Retro')
  );

  const blockRuns = $derived.by(() => {
    if (!endRun || !telemetry.history.length) return [];
    const sIdx = Math.max(0, startRun - 1);
    const eIdx = Math.min(telemetry.history.length, endRun);
    return telemetry.history.slice(sIdx, eIdx).map((h, i) => ({
      num: sIdx + i + 1,
      title: h.title,
      diff: h.difficulty_played,
      isFail: h.outcome === 'Failed',
      acc: Number(h.exact_accuracy ?? h.accuracy ?? 0),
      weak: Array.isArray(h.weak_sections) ? h.weak_sections : []
    }));
  });

  const blockDeltaD = $derived.by(() => {
    const trend = telemetry.dLevel?.trend || [];
    if (!trend.length || !endRun) return null;
    const inBlock = trend.filter((p) => p.run >= startRun && p.run <= endRun);
    const prev = trend.filter((p) => p.run < startRun);
    if (!inBlock.length) return null;
    const endVal = Number(inBlock[inBlock.length - 1].value);
    const startVal = prev.length ? Number(prev[prev.length - 1].value) : Number(inBlock[0].value);
    if (!Number.isFinite(endVal) || !Number.isFinite(startVal)) return null;
    return endVal - startVal;
  });

  const weakRollup = $derived.by(() => {
    const buckets = new Map();
    const normSec = (name) => {
      const low = String(name || '').toLowerCase();
      if (low.includes('solo')) return 'Solos';
      if (low.includes('outro') || low.includes('ending')) return 'Outros';
      if (low.includes('intro')) return 'Intros';
      if (low.includes('chorus')) return 'Choruses';
      if (low.includes('verse')) return 'Verses';
      if (low.includes('bridge')) return 'Bridges';
      if (low.includes('riff')) return 'Riffs';
      return String(name || 'Other').trim();
    };
    for (const r of blockRuns) {
      for (const sec of r.weak) {
        if (sec?.pct == null) continue;
        const key = normSec(sec.name);
        const cur = buckets.get(key) || { sum: 0, n: 0 };
        cur.sum += Number(sec.pct);
        cur.n += 1;
        buckets.set(key, cur);
      }
    }
    return Array.from(buckets.entries())
      .map(([name, v]) => ({ name, avg: Math.round(v.sum / v.n), count: v.n }))
      .sort((a, b) => a.avg - b.avg || b.count - a.count)
      .slice(0, 3);
  });
</script>

{#if retro}
  <article class="section-box" style="position:relative;border-color:rgba(218,250,156,0.28);">
    <div class="section-head" style="margin-bottom:8px;">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <h3 class="section-title" style="color:var(--lime);">{titleText}</h3>
        {#if blockDeltaD != null && Math.abs(blockDeltaD) >= 0.005}
          <span
            class="mono"
            style="font-size:12px;font-weight:700;"
            style:color={blockDeltaD > 0 ? 'var(--green)' : 'var(--red)'}
          >
            {blockDeltaD > 0 ? `▲ +${blockDeltaD.toFixed(2)} D` : `▼ ${blockDeltaD.toFixed(2)} D`}
          </span>
        {/if}
      </div>
      <div style="display:inline-flex;align-items:center;gap:10px;">
        {#if stamp}
          <span class="mono" style="font-size:12px;color:var(--ink-faint);">{stamp}</span>
        {/if}
        {#if dismissible}
          <button
            type="button"
            class="drawer-close"
            style="width:26px;height:26px;"
            title="Dismiss retrospective banner (always saved in Retros tab)"
            aria-label="Dismiss retrospective banner"
            onclick={() => telemetry.dismissRetro(retro.at_song_count)}
          >
            ✕
          </button>
        {/if}
        {#if deletable}
          {#if !confirmDelete}
            <button
              type="button"
              class="trash-btn"
              title="Delete this retrospective"
              aria-label="Delete this retrospective"
              onclick={() => (confirmDelete = true)}
            >
              <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M2.5 4.5h11M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M4.5 4.5l.6 8.5a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.5" />
              </svg>
            </button>
          {:else}
            <div class="mono" style="display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:4px;border:1px solid rgba(248,113,113,0.45);background:rgba(239,68,68,0.12);font-size:12px;">
              <span style="color:#fca5a5;">Delete?</span>
              <button
                type="button"
                class="queue-btn"
                style="padding:2px 7px;border-color:rgba(248,113,113,0.6);color:#fca5a5;"
                onclick={() => {
                  confirmDelete = false;
                  telemetry.deleteRetro(retro);
                }}
              >
                Yes
              </button>
              <button type="button" class="queue-btn" style="padding:2px 7px;" onclick={() => (confirmDelete = false)}>
                No
              </button>
            </div>
          {/if}
        {/if}
      </div>
    </div>

    {#if blockRuns.length}
      <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
        {#each blockRuns as r}
          <button
            type="button"
            class="cat-pill"
            style="height:24px;padding:0 8px;font-size:11.5px;"
            title={`Jump to History — #${r.num} ${r.title} (${r.diff})`}
            onclick={() => telemetry.jumpToHistoryRun(r.num)}
          >
            <span style="color:var(--ink-faint);">#{r.num}</span>
            <span style="color:var(--ink);">{r.title}</span>
            <span style:color={r.isFail ? 'var(--red)' : r.acc >= 95 ? 'var(--green)' : 'var(--amber)'}>
              {r.isFail ? 'FAIL' : `${r.acc.toFixed(0)}%`}
            </span>
          </button>
        {/each}
      </div>
    {/if}

    {#if retro.summary}
      <p style="margin:0;font-size:13.5px;color:var(--ink);line-height:1.5;">{retro.summary}</p>
    {/if}

    {#if retro.user_note}
      <p class="mono" style="margin:8px 0 0;font-size:12px;color:var(--ink-muted);">
        Note: "{retro.user_note}"
      </p>
    {/if}

    {#if retro.biggest_win || retro.wins?.length}
      <p class="mono" style="margin:10px 0 0;font-size:12px;color:var(--green);line-height:1.45;">
        <strong>Highlight:</strong> {retro.biggest_win || retro.wins.join(' · ')}
      </p>
    {/if}

    {#if retro.next_block_focus}
      <p class="mono" style="margin:6px 0 0;font-size:12px;color:var(--ink-muted);line-height:1.45;">
        <strong style="color:var(--ink);">Next Focus:</strong> {retro.next_block_focus}
      </p>
    {/if}

    {#if weakRollup.length}
      <div class="mono" style="margin-top:10px;padding-top:10px;border-top:1px solid var(--line);font-size:12px;color:var(--ink-muted);display:flex;gap:12px;flex-wrap:wrap;align-items:center;">
        <span style="color:var(--ink-faint);text-transform:uppercase;font-size:11px;letter-spacing:0.06em;">Weak Patterns</span>
        {#each weakRollup as w}
          <span>
            <strong style:color={w.avg < 85 ? 'var(--red)' : 'var(--ink)'}>{w.name}</strong> {w.avg}% avg ({w.count}×)
          </span>
        {/each}
      </div>
    {/if}
  </article>
{/if}
