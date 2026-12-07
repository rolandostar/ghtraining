<script>
  import { telemetry } from '../lib/store.svelte.js';
  const stats = $derived(telemetry.sessionStats);
</script>

<span class="stat-pill" style="font-size:10.5px;padding:3px 8px;" title="5-Song Block Progress">
  <span class="retro-pips">
    {#each stats.pips as lit}
      <i class="retro-pip" class:done={lit}></i>
    {/each}
  </span>
  <span>{stats.retroLabel}</span>
</span>
