<script>
  import { telemetry } from '../lib/store.svelte.js';

  const dl = $derived(telemetry.dLevel);
  const curTitle = $derived((telemetry.upNextSong?.title || '').toLowerCase());
  const curLevel = $derived(telemetry.upNextSong?.recommended_level || '');

  let activeBucket = $state('next_up');

  function isCoachPick(it) {
    return it.title.toLowerCase() === curTitle && (!curLevel || it.level === curLevel);
  }

  async function queueItem(it, bucketId) {
    const ok = await telemetry.apiPost(
      '/api/queue',
      { title: it.title, level: it.level, source_bucket: bucketId },
      `QUEUING "${it.title.toUpperCase()}" (${it.level})...`
    );
    if (ok) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  const rows = $derived.by(() => {
    if (!dl) return [];
    if (activeBucket === 'below_expected') return (dl.below_expected || []).slice(0, 10);
    if (activeBucket === 'stretch') return (dl.stretch || []).slice(0, 10);
    if (activeBucket === 'step_up') return (dl.step_up?.picks || []).slice(0, 10);
    return (dl.next_up || []).slice(0, 10);
  });
</script>

{#if dl && dl.value != null}
  <section class="section-box" aria-label="D-Level Playlists">
    <div class="section-head">
      <h2
        class="section-title"
        style="display:inline-flex;align-items:center;gap:6px;cursor:help;"
        title="Staycation44 D-Level Tracker: logistic miss-rate model anchored at 98% accuracy (70%–50% fade window). Your D-Level is the chart difficulty where you're expected to hit 98% about half the time."
      >
        D-Level Playlists
        <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">
          <circle cx="8" cy="8" r="6.5" />
          <line x1="8" y1="7.2" x2="8" y2="11.2" stroke-linecap="round" />
          <circle cx="8" cy="4.8" r="0.6" fill="currentColor" stroke="none" />
        </svg>
      </h2>

      <div class="bucket-tabs" role="group" aria-label="Playlist buckets">
        <button
          type="button"
          class="bucket-tab"
          aria-pressed={activeBucket === 'below_expected'}
          title="Played charts where your best accuracy sits below what your D-Level predicts (relative to the 98% anchor). Fastest guaranteed +D gains."
          onclick={() => (activeBucket = 'below_expected')}
        >
          Below Expected
        </button>
        <button
          type="button"
          class="bucket-tab"
          aria-pressed={activeBucket === 'next_up'}
          title="Unplayed charts in your active packs near your current D-Level (92–97% expected sweet spot)."
          onclick={() => (activeBucket = 'next_up')}
        >
          Next Up
        </button>
        <button
          type="button"
          class="bucket-tab"
          aria-pressed={activeBucket === 'stretch'}
          title="Harder unplayed charts predicted around 87–92% — pushes your upper speed & endurance ceiling once you're on Expert or breaking a plateau."
          onclick={() => (activeBucket = 'stretch')}
        >
          Stretch
        </button>
        <button
          type="button"
          class="bucket-tab"
          aria-pressed={activeBucket === 'step_up'}
          title="Easier end of the next difficulty (~95% expected). Ready once your D-Level minus margin of error crosses the median D of your current difficulty."
          onclick={() => (activeBucket = 'step_up')}
        >
          Step Up{dl.step_up ? ` → ${dl.step_up.next_level}` : ''}
        </button>
      </div>
    </div>

    {#if activeBucket === 'step_up' && dl.step_up}
      <div class="stepup-inline">
        <div class="mono" style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--ink-muted);gap:10px;flex-wrap:wrap;">
          <span>
            Readiness for <strong style="color:var(--ink);">{dl.step_up.next_level}</strong>
            {#if dl.step_up.covers} · {dl.step_up.covers} charts already ≥95% expected{/if}
          </span>
          <span style="color:var(--lime);font-weight:600;">
            {dl.step_up.ready
              ? 'READY'
              : `${dl.step_up.basis != null ? dl.step_up.basis.toFixed(2) : '—'} / ${dl.step_up.threshold.toFixed(2)} D (${dl.step_up.progress_pct}%)`}
          </span>
        </div>
        <div class="stepup-bar" style="margin-top:6px;">
          <div class="stepup-fill" style:width="{dl.step_up.progress_pct}%"></div>
        </div>
      </div>
    {/if}

    {#if rows.length}
      <div style="overflow-x:auto;">
        <table class="playlist-table">
          <thead>
            <tr>
              <th>Song</th>
              <th>Pack</th>
              <th>Diff</th>
              <th title="Fretwork D score and model-expected accuracy at your current D-Level (98% anchor)" style="cursor:help;">
                Model Target
              </th>
              <th title="Estimated D-Level rating gain if you hit or beat the model's expected accuracy" style="cursor:help;">
                +D Upside
              </th>
              <th style="text-align:right;">Queue</th>
            </tr>
          </thead>
          <tbody>
            {#each rows as it (`${activeBucket}:${it.title}:${it.level}`)}
              {@const picked = isCoachPick(it)}
              {@const pm = telemetry.getPackMeta(it)}
              <tr class:is-next={picked}>
                <td>
                  <strong>{it.title}</strong>
                  <span style="color:var(--ink-faint);"> · {it.artist}</span>
                </td>
                <td>
                  <span
                    class="pack-chip"
                    style:color={pm.color}
                    style:background={pm.bg}
                    style:border-color={pm.border}
                  >
                    <span>{pm.icon}</span><span>{pm.label}</span>
                  </span>
                </td>
                <td class="mono">{it.level}</td>
                <td class="mono" style="color:var(--ink-muted);">
                  {#if activeBucket === 'below_expected'}
                    {it.actual_pct}% → <strong style="color:var(--ink);">{it.expected_text}</strong>
                  {:else}
                    D {Number(it.D).toFixed(1)} · <strong style="color:var(--ink);">Exp {it.expected_text}</strong>
                  {/if}
                </td>
                <td class="gain-txt" style="cursor:help;">
                  {#if activeBucket === 'below_expected' && it.adds > 0}
                    <span title={`D-Level gain if you hit expected (${it.expected_text})`}>+{it.adds.toFixed(2)} D</span>
                  {:else if activeBucket !== 'below_expected' && it.upside_adds > 0}
                    <span title={`Estimated D-Level gain if you beat expected and hit ${it.upside_label || '98%'}`}>
                      +{it.upside_adds.toFixed(2)} D
                    </span>
                  {:else}
                    <span style="color:var(--ink-faint);">—</span>
                  {/if}
                </td>
                <td style="text-align:right;">
                  {#if picked}
                    <span class="next-chip">UP NEXT</span>
                  {:else}
                    <button type="button" class="queue-btn" onclick={() => queueItem(it, activeBucket)}>
                      Queue
                    </button>
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {:else if activeBucket === 'step_up' && !dl.step_up}
      <div class="mono" style="font-size:12px;color:var(--ink-faint);padding:12px 0;">
        Already on Expert — use Stretch to push your upper ceiling.
      </div>
    {:else}
      <div class="mono" style="font-size:12px;color:var(--ink-faint);padding:12px 0;">
        No charts in this bucket right now.
      </div>
    {/if}
  </section>
{/if}
