<script>
  import { telemetry } from '../lib/store.svelte.js';

  const stats = $derived(telemetry.sessionStats);
  const showRetros = $derived(telemetry.hasApiKey);
</script>

<header class="board-nav">
  <nav class="nav-group" aria-label="Main views">
    <button
      type="button"
      class="nav-btn"
      class:active={telemetry.activeTab === 'upnext'}
      onclick={() => (telemetry.activeTab = 'upnext')}
    >
      Up Next
    </button>
    {#if showRetros}
      <button
        type="button"
        class="nav-btn"
        class:active={telemetry.activeTab === 'retros'}
        onclick={() => (telemetry.activeTab = 'retros')}
      >
        Retros ({telemetry.retrospectives.length})
      </button>
    {/if}
    <button
      type="button"
      class="nav-btn"
      class:active={telemetry.activeTab === 'history'}
      onclick={() => (telemetry.activeTab = 'history')}
    >
      History ({telemetry.history.length})
    </button>
    <button
      type="button"
      class="nav-btn"
      class:active={telemetry.activeTab === 'catalog'}
      onclick={() => (telemetry.activeTab = 'catalog')}
    >
      Catalog ({telemetry.songs.length})
    </button>
  </nav>

  <div class="nav-right">
    {#if telemetry.hasApiKey && stats.milestoneRetro}
      <button
        type="button"
        class="retro-pill"
        onclick={() => (telemetry.activeTab = 'retros')}
      >
        RETRO #{stats.milestoneRetro.at_song_count - 4}–#{stats.milestoneRetro.at_song_count} READY
      </button>
    {/if}
    <button
      type="button"
      role="switch"
      aria-checked={telemetry.autoLogEnabled}
      class="autolog-toggle"
      class:on={telemetry.autoLogEnabled}
      title={telemetry.autoLogEnabled
        ? 'Auto-Logging ON — finished GHWT:DE runs are logged automatically'
        : 'Auto-Logging PAUSED — finished runs will be ignored'}
      onclick={() => telemetry.toggleAutoLog()}
    >
      <span class="autolog-label">Auto-Log</span>
      <span class="autolog-track" aria-hidden="true">
        <span class="autolog-thumb"></span>
      </span>
    </button>
    <button
      type="button"
      class="gear-btn"
      title="Settings & Data Options (Import/Export JSON/CSV, Packs, Bridge)"
      aria-label="Open Settings"
      onclick={() => (telemetry.settingsOpen = true)}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    </button>
  </div>
</header>
