<script>
  import { SvelteSet } from 'svelte/reactivity';
  import { telemetry } from '../lib/store.svelte.js';
  import { FEEL_META, normTagItem } from '../lib/glossary.js';
  import RetroPips from './RetroPips.svelte';

  let { d, onDismiss } = $props();

  // Isolated per-song local state (component is keyed by `d.song_number` in App.svelte!)
  // Updating `d.quick_tags` or `d.reflection_question` via SSE updates ONLY the pills/prompt
  // without ever resetting `feel`, `selectedWins`, `selectedIssues`, or `notes`!
  let feelOverride = $state(null);
  const feel = $derived(feelOverride ?? d.feel ?? 'Just Right');
  let notes = $state('');
  let selectedWins = new SvelteSet();
  let selectedIssues = new SvelteSet();
  let editingFeedback = $state(false);
  let feedbackOpen = $state(false);
  let confirmDelete = $state(false);
  const packMeta = $derived(telemetry.getPackMeta(d));

  const showFeedbackForm = $derived(!d.has_feedback || editingFeedback);
  const isFail = $derived(d.outcome === 'Failed');
  const isFC = $derived(String(d.outcome || '').includes('FC') || Number(d.exact_accuracy) >= 100);
  const stars = $derived(
    String(d.outcome || '').includes('5') ? 5 : String(d.outcome || '').includes('4') ? 4 : 3
  );

  const exactTxt = $derived(
    d.exact_accuracy != null ? `${Number(d.exact_accuracy).toFixed(1)}%` : `${d.accuracy}%`
  );
  const notesTxt = $derived(
    d.notes_hit != null && d.total_notes > 0 ? ` (${d.notes_hit}/${d.total_notes})` : ''
  );
  const accNum = $derived(
    d.exact_accuracy != null ? Number(d.exact_accuracy) : Number(d.accuracy || 0)
  );
  const ringTxt = $derived(
    isFC ? '100%' : accNum % 1 === 0 ? `${accNum.toFixed(0)}%` : `${accNum.toFixed(1)}%`
  );
  const hasPills = $derived(
    Boolean((d.notes_hit != null && d.total_notes > 0) || d.note_streak || d.avg_multiplier || d.sp_tot)
  );
  const circ = 2 * Math.PI * 19.5;
  const dash = $derived(isFail ? circ : circ * (1 - Math.max(0, Math.min(100, accNum)) / 100));

  const isLeak = $derived(
    Boolean(
      d.streak_signal &&
        (d.streak_signal.startsWith('STREAK LEAK') || d.streak_signal.startsWith('MULTIPLIER DROP'))
    )
  );

  const dLevelDelta = $derived.by(() => {
    const dl = telemetry.dLevel;
    if (!dl || dl.value == null) return null;
    const dv = Number(dl.delta_last ?? 0);
    const dirTxt =
      dv > 0
        ? `Raised your D-Level by +${dv.toFixed(2)} D (now ${dl.value.toFixed(2)} D across ${dl.n} charts) because you beat what the model expected on this chart's difficulty.`
        : dv < 0
          ? `Lowered your D-Level by ${dv.toFixed(2)} D (now ${dl.value.toFixed(2)} D across ${dl.n} charts) because this result came in below what the model expected for this chart.`
          : `No net D-Level change (${dl.value.toFixed(2)} D across ${dl.n} charts) — either this run matched your existing best, was below your fade window (<50% of D-Level), or isn't in the official EMHX dataset.`;
    return {
      text: dv > 0 ? `▲+${dv.toFixed(2)} D` : dv < 0 ? `▼${dv.toFixed(2)} D` : '±0.00 D',
      tip: dirTxt,
      color: dv > 0 ? '#4ade80' : dv < 0 ? '#f87171' : '#94a3b8',
      bg: dv > 0 ? 'rgba(34,197,94,0.10)' : dv < 0 ? 'rgba(239,68,68,0.10)' : 'rgba(255,255,255,0.03)',
      border: dv > 0 ? 'rgba(34,197,94,0.4)' : dv < 0 ? 'rgba(239,68,68,0.4)' : 'rgba(148,163,184,0.2)'
    };
  });

  const pillColumns = $derived.by(() => {
    const rawTags =
      d.quick_tags && d.quick_tags.length
        ? d.quick_tags
        : [
            'Panicked and strummed everything',
            'Reaching Orange threw my hand off',
            'Added an extra strum by mistake',
            'Little misses kept resetting my streak'
          ];
    const normalized = rawTags.map(normTagItem);
    let wins = normalized.filter((x) => x.kind === 'win');
    const issues = normalized.filter((x) => x.kind !== 'win');
    if (!wins.length) {
      wins = [
        {
          label: 'Main groove felt natural',
          kind: 'win',
          hint: 'Your strumming hand felt locked in with the beat without overthinking it.'
        },
        {
          label: 'Hand stayed nice and loose',
          kind: 'win',
          hint: 'Switching buttons felt relaxed instead of squeezing the guitar neck.'
        }
      ];
    }
    return { wins, issues };
  });

  function toggleWin(lbl) {
    if (selectedWins.has(lbl)) selectedWins.delete(lbl);
    else selectedWins.add(lbl);
  }

  function toggleIssue(lbl) {
    if (selectedIssues.has(lbl)) selectedIssues.delete(lbl);
    else selectedIssues.add(lbl);
  }

  async function submitFeedback() {
    const runNum = d.song_number || telemetry.history.length;
    if (!runNum) return;
    const ok = await telemetry.apiPost(
      `/api/history/${runNum}/feedback`,
      {
        feel,
        wins: Array.from(selectedWins),
        struggles: Array.from(selectedIssues),
        notes: notes.trim()
      },
      ''
    );
    if (ok) {
      editingFeedback = false;
      feedbackOpen = false;
      const rem = 5 - (runNum % 5);
      const alreadyHasRetro = telemetry.retrospectives.some((r) => r.at_song_count === runNum);
      telemetry.showToast(
        runNum % 5 === 0 && !alreadyHasRetro
          ? '✓ Saved — generating your 5-Song Retrospective!'
          : runNum % 5 === 0
            ? '✓ Feedback updated'
            : `✓ Feedback saved for 5-Song Retro (${rem} more ${rem === 1 ? 'song' : 'songs'} to Retro)`
      );
    }
  }

  function startEdit() {
    feelOverride = d.feel || 'Just Right';
    notes = d.notes || '';
    selectedWins.clear();
    for (const w of d.wins || []) selectedWins.add(w);
    selectedIssues.clear();
    for (const st of d.struggles || []) selectedIssues.add(st);
    editingFeedback = true;
    feedbackOpen = true;
  }
</script>

<section class="section-box" aria-label="Just Played debrief">
  <div class="section-head">
    <h2 class="section-title">
      Just Played{d.song_number ? ` · Run #${d.song_number}` : ''}{d.auto_logged ? ' · Auto-Logged' : ''}
    </h2>
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
      <span class="mono" style="font-size:12px;color:var(--ink-muted);">{d.difficulty_played}</span>
      <span
        class="pack-chip"
        style:color={packMeta.color}
        style:background={packMeta.bg}
        style:border-color={packMeta.border}
      >
        <span>{packMeta.icon}</span><span>{packMeta.label}</span>
      </span>

      {#if showFeedbackForm}
        <span aria-hidden="true" style="width:1px;height:16px;background:var(--line-strong);margin:0 2px;"></span>
        {#if !confirmDelete}
          <button
            type="button"
            class="trash-btn"
            title="Delete this logged run"
            aria-label="Delete this logged run"
            onclick={() => (confirmDelete = true)}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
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
                telemetry.deleteHistoryRun(d.song_number || telemetry.history.length);
              }}
            >
              Yes
            </button>
            <button type="button" class="queue-btn" style="padding:2px 7px;" onclick={() => (confirmDelete = false)}>
              No
            </button>
          </div>
        {/if}

        <button
          type="button"
          class="queue-btn"
          onclick={() => (feedbackOpen = !feedbackOpen)}
        >
          {feedbackOpen ? 'Close Feedback' : 'Capture Feedback'}
        </button>
      {/if}
    </div>
  </div>

  <div class="debrief-grid">
    <!-- Open-bottom Accuracy / Star Arc -->
    {#if isFail}
      <div style="position:relative;width:114px;height:86px;flex-shrink:0;" title="Run failed">
        <svg viewBox="0 0 80 62" width="114" height="86">
          <path d="M 14 50 A 30 30 0 1 1 66 50" fill="none" stroke="rgba(248,113,113,0.28)" stroke-width="5.2" stroke-linecap="round" />
        </svg>
        <div class="mono" style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding-top:10px;">
          <span style="font-size:14px;font-weight:700;color:var(--red);">FAILED</span>
        </div>
      </div>
    {:else}
      {@const arcLen = 142}
      {@const arcDash = (arcLen * (1 - Math.max(0, Math.min(100, accNum)) / 100)).toFixed(1)}
      {@const arcColor = isFC ? '#DAFA9C' : accNum >= 95 ? '#4ADE80' : accNum >= 88 ? '#22C55E' : '#F5B841'}
      <div
        style="position:relative;width:114px;height:86px;flex-shrink:0;"
        title={d.notes_hit != null && d.total_notes > 0 ? `${exactTxt} (${d.notes_hit}/${d.total_notes} notes)` : exactTxt}
      >
        <svg viewBox="0 0 80 62" width="114" height="86">
          <path d="M 14 50 A 30 30 0 1 1 66 50" fill="none" stroke="#282E38" stroke-width="5.2" stroke-linecap="round" />
          <path
            d="M 14 50 A 30 30 0 1 1 66 50"
            fill="none"
            stroke={arcColor}
            stroke-width="5.2"
            stroke-linecap="round"
            stroke-dasharray={arcLen}
            stroke-dashoffset={arcDash}
          />
        </svg>
        <div class="mono" style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding-top:10px;">
          <span style="font-size:20px;font-weight:700;color:var(--ink);letter-spacing:-0.03em;line-height:1;">
            {ringTxt}
          </span>
          <span style="font-size:12px;letter-spacing:1.5px;margin-top:4px;line-height:1;" style:color={isFC ? 'var(--lime)' : 'var(--amber)'}>
            {isFC ? 'FC' : '★'.repeat(stars)}
          </span>
        </div>
      </div>
    {/if}

    <!-- Song + Clean Flat Inline Telemetry -->
    <div style="min-width:0;">
      <h3 class="debrief-song">{d.title}</h3>
      <p class="debrief-sub">{d.artist || ''}</p>
      <div class="debrief-stats">
        {#if !isFail && d.notes_hit != null && d.total_notes > 0}
          <span>Notes <strong>{d.notes_hit}/{d.total_notes}</strong></span>
        {/if}
        {#if d.note_streak}
          <span>Streak <strong>{d.note_streak}</strong></span>
        {/if}
        {#if d.avg_multiplier}
          <span>Avg <strong>{Number(d.avg_multiplier).toFixed(2)}×</strong></span>
        {/if}
        {#if d.sp_tot}
          <span>SP <strong>{d.sp_hit}/{d.sp_tot}</strong></span>
        {/if}
        {#if d.weak_sections?.length}
          {@const w0 = d.weak_sections[0]}
          <span
            title={d.weak_sections.map((s) => `${s.name}: ${s.pct}% (${s.hit}/${s.total})`).join(' · ')}
            style="cursor:help;"
          >
            Weakest <strong style:color={w0.pct < 85 ? 'var(--red)' : 'var(--ink)'}>{w0.name} {w0.pct}%</strong>
          </span>
        {/if}
      </div>
      {#if isLeak}
        <div class="mono" style="font-size:12px;color:var(--amber);margin-top:6px;">
          {d.streak_signal}
        </div>
      {/if}
    </div>

    <!-- D-Level Impact Badge -->
    {#if dLevelDelta}
      <div
        class="impact-badge"
        title={dLevelDelta.tip}
        style="cursor:help;"
        style:background={dLevelDelta.bg}
        style:border-color={dLevelDelta.border}
      >
        <span class="mono" style="font-size:11px;color:var(--ink-muted);display:block;">D-Level Impact</span>
        <span class="impact-delta" style:color={dLevelDelta.color}>{dLevelDelta.text}</span>
      </div>
    {/if}
  </div>

  {#if showFeedbackForm}
    {#if feedbackOpen}
      <div class="logger-zone" style="margin-top:14px;padding-top:14px;border-top:1px solid var(--line);">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span style="font-family:var(--font-mono);font-size:10.5px;color:#7dd3fc;text-transform:uppercase;letter-spacing:0.05em;">
            💬 Capture feedback
          </span>
          <button
            type="button"
            style="background:transparent;border:none;color:var(--muted);font-family:var(--font-mono);font-size:11px;cursor:pointer;padding:2px 6px;"
            onclick={() => (feedbackOpen = false)}
          >
            Collapse ▴
          </button>
        </div>
        <div class="feel-grid" style="border-radius:5px;">
          {#each FEEL_META as f (f.id)}
            <button
              type="button"
              class="feel-btn"
              class:active={feel === f.id}
              data-feel={f.id}
              onclick={() => (feelOverride = f.id)}
            >
              <span>{f.icon}</span>
              <span>{f.id}</span>
            </button>
          {/each}
        </div>

        <div class="notes-card">
          {#if d.reflection_question}
            <div class="prompt-line">💬 {d.reflection_question}</div>
          {/if}

          <div class="pill-split-grid">
            <div>
              <div class="pill-col-head" style="color:#4ade80;">Felt Good (Tap to Confirm)</div>
              <div class="chip-group">
                {#each pillColumns.wins as t (t.label)}
                  <button
                    type="button"
                    class="chip win-pill"
                    class:selected={selectedWins.has(t.label)}
                    title={t.hint}
                    onclick={() => toggleWin(t.label)}
                  >
                    {t.label}
                  </button>
                {/each}
              </div>
            </div>

            <div>
              <div class="pill-col-head" style="color:#fca5a5;">Coach's Guesses — What Happened?</div>
              <div class="chip-group">
                {#each pillColumns.issues as t (t.label)}
                  <button
                    type="button"
                    class="chip"
                    class:selected={selectedIssues.has(t.label)}
                    title={t.hint}
                    onclick={() => toggleIssue(t.label)}
                  >
                    {t.label}
                  </button>
                {/each}
              </div>
            </div>
          </div>

          <div class="notes-row">
            <input
              type="text"
              class="notes-input"
              bind:value={notes}
              placeholder="Optional note — saved instantly for your 5-Song Retro..."
              onkeydown={(e) => {
                if ((e.metaKey || e.ctrlKey || e.key === 'Enter') && e.key === 'Enter') {
                  e.preventDefault();
                  submitFeedback();
                }
              }}
            />
            <RetroPips />
            {#if editingFeedback}
              <button type="button" class="btn secondary small" onclick={() => { editingFeedback = false; feedbackOpen = false; }}>
                Cancel
              </button>
            {/if}
            <button type="button" class="btn small" onclick={submitFeedback}>
              ✓ Save for Retro
            </button>
          </div>
        </div>
      </div>
    {/if}
  {:else if d.has_feedback}
    <div
      style="margin-top:12px;display:flex;flex-direction:column;gap:8px;padding:11px 14px;border-radius:6px;background:rgba(74,222,128,0.06);border:1px solid rgba(74,222,128,0.28);"
    >
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <span class="mono" style="font-size:11px;font-weight:700;color:var(--green);">
            ✓ SAVED FOR RETRO
          </span>
          <span class="mono" style="font-size:12px;color:var(--ink-muted);">
            Feel: {d.feel || 'Just Right'}
          </span>
        </div>
        <button type="button" class="queue-btn" onclick={startEdit}>
          Edit Note
        </button>
      </div>

      {#if d.wins?.length || d.struggles?.length}
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          {#each d.wins || [] as w}
            <span class="pack-chip" style="border-color:rgba(74,222,128,0.4);color:var(--green);">
              ✓ {w}
            </span>
          {/each}
          {#each d.struggles || [] as st}
            <span class="pack-chip" style="border-color:rgba(248,113,113,0.35);color:var(--red);">
              {st}
            </span>
          {/each}
        </div>
      {/if}

      {#if d.notes}
        <div style="font-size:12.5px;color:var(--ink-muted);">"{d.notes}"</div>
      {/if}
    </div>
  {/if}
</section>
