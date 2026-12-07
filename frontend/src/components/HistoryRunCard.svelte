<script>
  import { telemetry } from '../lib/store.svelte.js';
  import { FEEL_META } from '../lib/glossary.js';

  let { item, num, chartD = null, highlighted = false } = $props();

  let open = $state(false);
  let confirmDelete = $state(false);
  let feelOverride = $state(null);
  let notesOverride = $state(null);
  const selFeel = $derived(feelOverride ?? item.feel ?? 'Just Right');
  const notes = $derived(notesOverride ?? item.notes ?? '');

  const isFail = $derived(item.outcome === 'Failed');
  const accNum = $derived(Number(item.exact_accuracy ?? item.accuracy ?? 0));
  const isFC = $derived(!isFail && (accNum >= 99.95 || String(item.outcome || '').includes('FC')));
  const accColor = $derived(
    isFail ? 'var(--red)' : isFC ? 'var(--lime)' : accNum >= 95 ? 'var(--green)' : accNum >= 88 ? 'var(--amber)' : 'var(--red)'
  );
  const packMeta = $derived(telemetry.getPackMeta(item));

  async function saveFeedback() {
    const ok = await telemetry.apiPost(
      `/api/history/${num}/feedback`,
      {
        feel: selFeel,
        wins: item.wins || [],
        struggles: item.struggles || [],
        notes: notes.trim()
      },
      `SAVING FEEDBACK FOR #${num}...`
    );
    if (ok) open = false;
  }
</script>

<article
  id={`run-card-${num}`}
  class="section-box"
  class:hist-card-highlight={highlighted}
  style="padding:14px 18px;transition:border-color 220ms ease, box-shadow 220ms ease;"
>
  <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap;">
    <div style="min-width:0;flex:1;">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <span class="mono" style="font-size:12px;color:var(--ink-faint);">#{num}</span>
        <strong style="font-size:15px;color:var(--ink);">{item.title}</strong>
        {#if item.artist}
          <span style="font-size:13px;color:var(--ink-muted);">{item.artist}</span>
        {/if}
        <span
          class="pack-chip"
          style:color={packMeta.color}
          style:background={packMeta.bg}
          style:border-color={packMeta.border}
        >
          <span>{packMeta.icon}</span><span>{packMeta.label}</span>
        </span>
      </div>

      <div class="debrief-stats" style="margin-top:7px;">
        <span style:color={accColor} style="font-weight:700;">
          {isFail ? 'FAILED' : `${accNum.toFixed(1)}%`}
        </span>
        <span><strong>{item.difficulty_played}</strong></span>
        {#if chartD != null}
          <span style="color:#38BDF8;">{Number(chartD).toFixed(2)} D</span>
        {/if}
        <span>{item.outcome}</span>
        {#if !isFail && item.notes_hit != null && item.total_notes > 0}
          <span>Notes <strong>{item.notes_hit}/{item.total_notes}</strong></span>
        {/if}
        {#if item.note_streak}
          <span>Streak <strong>{item.note_streak}</strong></span>
        {/if}
        {#if item.avg_multiplier}
          <span>Avg <strong>{Number(item.avg_multiplier).toFixed(2)}×</strong></span>
        {/if}
        {#if item.sp_tot}
          <span>SP <strong>{item.sp_hit}/{item.sp_tot}</strong></span>
        {/if}
        {#if item.weak_sections?.length}
          {@const w0 = item.weak_sections[0]}
          <span title={item.weak_sections.map((s) => `${s.name}: ${s.pct}%`).join(' · ')} style="cursor:help;">
            Weakest <strong style:color={w0.pct < 85 ? 'var(--red)' : 'var(--ink)'}>{w0.name} {w0.pct}%</strong>
          </span>
        {/if}
        {#if item.logged_at}
          <span style="color:var(--ink-faint);">{item.logged_at}</span>
        {/if}
      </div>
    </div>

    <div style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0;">
      {#if isFail || accNum <= 91}
        <button
          type="button"
          class="queue-btn rematch-btn"
          disabled={!telemetry.client?.online || telemetry.client?.status === 'booting' || telemetry.client?.status === 'playing' || telemetry.remotePlay.status === 'sending' || telemetry.remotePlay.status === 'queued' || telemetry.remotePlay.status === 'launching'}
          title={!telemetry.client?.online
            ? 'Launch GHWT:DE to rematch remotely'
            : `Rematch "${item.title}" on ${item.difficulty_played || 'Hard'} in GHWT:DE`}
          onclick={() => telemetry.playOnClient({ title: item.title, artist: item.artist, key: item.song_key }, item.difficulty_played || 'Hard', 'guitar')}
        >
          🔥 Rematch
        </button>
      {/if}
      <button type="button" class="queue-btn" onclick={() => (open = !open)}>
        {open ? 'Close' : item.has_feedback || item.notes ? 'Edit Note' : 'Feedback'}
      </button>

      {#if !confirmDelete}
        <button
          type="button"
          class="trash-btn"
          style="margin-left:4px;"
          title="Delete this run"
          aria-label={`Delete run #${num}`}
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
              telemetry.deleteHistoryRun(num);
            }}
          >
            Yes
          </button>
          <button type="button" class="queue-btn" style="padding:2px 7px;" onclick={() => (confirmDelete = false)}>
            No
          </button>
        </div>
      {/if}
    </div>
  </div>

  {#if item.notes}
    <p style="margin:8px 0 0;font-size:13px;color:var(--ink-muted);">"{item.notes}"</p>
  {/if}

  {#if item.debrief}
    <p style="margin:8px 0 0;padding:8px 12px;border-radius:6px;background:var(--surface-alt);border:1px solid var(--line);font-size:13px;color:var(--ink-muted);line-height:1.45;">
      {item.debrief}
    </p>
  {/if}

  {#if open}
    <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line);">
      <div class="seg-pills" style="margin-bottom:10px;" role="radiogroup" aria-label="Run feel">
        {#each FEEL_META as f (f.id)}
          <button
            type="button"
            class="seg-pill"
            class:active={selFeel === f.id}
            onclick={() => (feelOverride = f.id)}
          >
            {f.id}
          </button>
        {/each}
      </div>
      <div style="display:flex;gap:8px;align-items:center;">
        <input
          type="text"
          class="drawer-input"
          value={notes}
          oninput={(e) => (notesOverride = e.currentTarget.value)}
          placeholder="Add notes on what felt tricky or clicked..."
        />
        <button type="button" class="drawer-primary-btn" onclick={saveFeedback}>Save</button>
      </div>
    </div>
  {/if}
</article>
