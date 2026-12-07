<script>
  import { telemetry } from '../lib/store.svelte.js';

  const s = $derived(telemetry.currentSessionStats);
  const all = $derived(telemetry.sessionStats);
  const durLabel = $derived(
    s.runs === 0 ? 'NO RUNS YET' : s.durationMin >= 60 ? `${Math.floor(s.durationMin / 60)}h ${s.durationMin % 60}m` : `${s.durationMin}m`
  );
  const deltaTxt = $derived(
    s.deltaD > 0.005 ? `▲ +${s.deltaD.toFixed(2)}` : s.deltaD < -0.005 ? `▼ ${s.deltaD.toFixed(2)}` : '±0.00'
  );
</script>

<article class="section-box session-card">
  <div class="section-head">
    <h2 class="section-title" title="Consecutive runs separated by 2 hours or less">Session Stats</h2>
    <span class="mono" style="font-size:12px;color:var(--ink-faint);">ACTIVE · {durLabel}</span>
  </div>

  <div class="session-grid">
    <div class="session-cell">
      <span class="session-k">Runs Played</span>
      <span class="session-v">{s.runs}</span>
    </div>
    <div class="session-cell">
      <span class="session-k">Avg Accuracy</span>
      <span class="session-v" class:good={s.avgAcc != null && s.avgAcc >= 95}>
        {s.avgAcc != null ? `${s.avgAcc.toFixed(1)}%` : '—'}
      </span>
    </div>
    <div class="session-cell">
      <span class="session-k">Best Streak</span>
      <span class="session-v">{s.bestStreak > 0 ? s.bestStreak : '—'}</span>
    </div>
    <div class="session-cell">
      <span class="session-k">Session +D</span>
      <span class="session-v" class:good={s.deltaD > 0.005} class:bad={s.deltaD < -0.005}>
        {deltaTxt}
      </span>
    </div>
  </div>

  <div class="session-foot">
    <span>
      {s.fiveStars}× 5★ · {s.fourStars}× 4★ · {s.fails} {s.fails === 1 ? 'Fail' : 'Fails'}
      {#if s.fcs > 0} · {s.fcs} FC{/if}
    </span>
    <span style="color:var(--ink-faint);">Career {all.played} runs</span>
  </div>
</article>
