<script>
  import { telemetry } from '../lib/store.svelte.js';
  import RetroHeroBanner from './RetroHeroBanner.svelte';

  let noteInput = $state('');
  let blockSize = $state(5);

  const retros = $derived(telemetry.retrospectives.slice().reverse());
  const leftToUnlock = $derived(5 - (telemetry.history.length % 5));
  const canGenerate = $derived(telemetry.hasApiKey && telemetry.history.length > 0 && !telemetry.generatingRetro);

  async function onGenerate() {
    const ok = await telemetry.generateRetro(blockSize, noteInput);
    if (ok) noteInput = '';
  }
</script>

<section class="section-box" aria-label="Generate retrospective">
  <div class="section-head" style="margin-bottom:10px;">
    <h2 class="section-title">Session Retrospectives</h2>
    <span class="mono" style="font-size:12px;color:var(--ink-muted);">
      {telemetry.history.length > 0
        ? `${leftToUnlock} run${leftToUnlock === 1 ? '' : 's'} until next auto-retro`
        : 'Log runs to generate retros'}
    </span>
  </div>

  <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
    <input
      type="text"
      class="drawer-input"
      style="flex:1;min-width:220px;"
      bind:value={noteInput}
      placeholder="Optional session reflection note for Gemini (e.g. wrist felt tight on alt-strums)..."
    />
    <div class="seg-pills" role="radiogroup" aria-label="Runs to analyze">
      {#each [3, 5, 7] as n}
        <button
          type="button"
          class="seg-pill"
          class:active={blockSize === n}
          onclick={() => (blockSize = n)}
        >
          Last {n}
        </button>
      {/each}
    </div>
    <button
      type="button"
      class="drawer-primary-btn"
      disabled={!canGenerate}
      onclick={onGenerate}
    >
      {telemetry.generatingRetro ? 'Analyzing...' : 'Generate Retro Now'}
    </button>
  </div>
</section>

{#if !retros.length}
  <section class="section-box" style="padding:28px 20px;text-align:center;">
    <p style="margin:0;font-size:14px;color:var(--ink);font-weight:600;">No retrospectives recorded yet</p>
    <p class="mono" style="margin:6px 0 0;font-size:12px;color:var(--ink-muted);">
      Retros auto-generate every 5 runs with Gemini, or click <strong>Generate Retro Now</strong> above anytime.
    </p>
  </section>
{:else}
  <div style="display:flex;flex-direction:column;gap:12px;">
    {#each retros as r, idx (`${r.logged_at || r.created_at || idx}_${r.at_song_count || idx}`)}
      <RetroHeroBanner retro={r} deletable={true} />
    {/each}
  </div>
{/if}
