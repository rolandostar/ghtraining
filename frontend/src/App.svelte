<script>
  import { onMount } from 'svelte';
  import { telemetry } from './lib/store.svelte.js';
  import TopBar from './components/TopBar.svelte';
  import RetroHeroBanner from './components/RetroHeroBanner.svelte';
  import JustPlayedCard from './components/JustPlayedCard.svelte';
  import UpNextCard from './components/UpNextCard.svelte';
  import DLevelProgressionCard from './components/DLevelProgressionCard.svelte';
  import SessionStatsCard from './components/SessionStatsCard.svelte';
  import DLevelPlaylists from './components/DLevelPlaylists.svelte';
  import RetrosTab from './components/RetrosTab.svelte';
  import HistoryTab from './components/HistoryTab.svelte';
  import CatalogTab from './components/CatalogTab.svelte';
  import SettingsModal from './components/SettingsModal.svelte';

  let playlistsAnchor = $state(null);
  let dismissedDebriefKey = $state(
    typeof localStorage !== 'undefined' ? localStorage.getItem('gh_dismissed_debrief') || '' : ''
  );
  let blankCalDiff = $state('Hard');

  onMount(() => {
    telemetry.init();
  });

  const dl = $derived(telemetry.dLevel);
  const cs = $derived(telemetry.client);
  const curSess = $derived(telemetry.currentSessionStats);
  const showJustPlayed = $derived(Boolean(telemetry.lastDebrief));
  const bannerMsg = $derived(telemetry.loadingMsg || telemetry.toastMsg);

  const clientPill = $derived.by(() => {
    if (cs?.online) {
      if (cs.status === 'playing' && cs.title) {
        return { text: 'GHWT:DE Live', live: true, title: `Logging live run: ${cs.title}` };
      }
      if (cs.status === 'booting') {
        return { text: 'GHWT:DE Booting', live: false, title: 'Press Start on your guitar to reach Main Menu' };
      }
      return { text: 'GHWT:DE Ready', live: true, title: 'GHWT:DE connected' };
    }
    return { text: 'GHWT:DE Offline', live: false, title: 'GHWT:DE Auto-Sync not connected' };
  });
</script>

<div class="zen-workspace">
  <!-- LEFT PINNED PASS RAIL -->
  <aside class="pass-rail" aria-label="Up Next Target Pass">
    <div style="display:flex;flex-direction:column;gap:18px;">
      <div class="rail-brand">
        <div style="display:flex;align-items:baseline;gap:8px;">
          <h1 class="brand-word">GHTraining</h1>
          <span class="mono" style="font-size:11px;color:var(--ink-faint);">v{telemetry.appVersion}</span>
        </div>
        <span class="live-badge" class:offline={!clientPill.live} title={clientPill.title}>
          <span class="live-dot"></span>{clientPill.text}
        </span>
      </div>

      {#if !telemetry.appState}
        <div class="section-box" style="padding:20px;">
          <div class="section-title">Loading target...</div>
          <div class="skeleton-line" style="width:70%;margin-top:10px;"></div>
          <div class="skeleton-line" style="width:45%;"></div>
        </div>
      {:else if telemetry.upNextSong}
        {#key `${telemetry.upNextSong.title}::${telemetry.upNextSong.recommended_level}`}
          <UpNextCard song={telemetry.upNextSong} />
        {/key}
      {:else}
        <div class="section-box">No song queued.</div>
      {/if}
    </div>

    {#if dl && dl.value != null}
      <div class="rail-summary">
        <div class="rail-stat-row">
          <span>Current D-Level ({dl.n} charts)</span>
          <strong>{dl.floor || dl.bound ? '≥' : ''}{dl.value.toFixed(2)} D</strong>
        </div>
        <div class="rail-stat-row">
          <span>Session Progress</span>
          <span
            class="mono"
            style="font-weight:600;"
            style:color={curSess.deltaD > 0.005 ? 'var(--green)' : curSess.deltaD < -0.005 ? 'var(--red)' : 'var(--ink-muted)'}
          >
            {curSess.deltaD > 0.005
              ? `▲ +${curSess.deltaD.toFixed(2)} D`
              : curSess.deltaD < -0.005
                ? `▼ ${curSess.deltaD.toFixed(2)} D`
                : '±0.00 D'}
          </span>
        </div>
      </div>
    {/if}
  </aside>

  <!-- RIGHT FULL-HEIGHT LIVE BOARD -->
  <main class="board-col">
    <TopBar />

    {#if telemetry.updateInfo?.available && telemetry.updateInfo.latest_version !== telemetry.dismissedUpdateVer}
      <div class="section-box" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;padding:12px 16px;border-color:var(--lime);">
        <div class="mono" style="font-size:12px;color:var(--ink);">
          <strong>Update available:</strong> v{telemetry.updateInfo.latest_version}
          <span style="color:var(--ink-faint);">(current v{telemetry.updateInfo.current_version})</span>
          {#if telemetry.updateInfo.notes}
            <span style="color:var(--ink-muted);"> · {telemetry.updateInfo.notes}</span>
          {/if}
        </div>
        <div style="display:flex;gap:8px;align-items:center;">
          <button type="button" class="queue-btn" disabled={telemetry.updatingAssets} onclick={() => telemetry.applyLocalUpdate()}>
            {telemetry.updatingAssets ? 'Downloading...' : 'Download & Apply'}
          </button>
          <button type="button" class="queue-btn" onclick={() => telemetry.dismissUpdate()}>Later</button>
        </div>
      </div>
    {/if}

    {#if !telemetry.appState}
      <div class="section-box" style="padding:24px;">
        <div class="section-title">Loading session...</div>
        <div class="skeleton-line" style="width:65%;margin-top:10px;"></div>
        <div class="skeleton-line" style="width:45%;"></div>
      </div>
    {:else if telemetry.activeTab === 'upnext'}
      {#if telemetry.hasApiKey && telemetry.sessionStats.milestoneRetro}
        <RetroHeroBanner retro={telemetry.sessionStats.milestoneRetro} dismissible={true} />
      {/if}

      {#if showJustPlayed && telemetry.lastDebrief}
        {#key telemetry.lastDebrief.song_number || telemetry.lastDebrief.logged_at || telemetry.lastDebrief.title}
          <JustPlayedCard
            d={telemetry.lastDebrief}
            onDismiss={(k) => (dismissedDebriefKey = k)}
          />
        {/key}
      {:else}
        <section class="section-box" aria-label="Just Played placeholder">
          <div class="section-head">
            <h2 class="section-title">Just Played · Waiting for First Run</h2>
            <span class="mono" style="font-size:12px;color:var(--ink-faint);">AUTO-LOG READY</span>
          </div>
          <div class="debrief-grid">
            <div style="position:relative;width:114px;height:86px;flex-shrink:0;" aria-hidden="true">
              <svg viewBox="0 0 80 62" width="114" height="86">
                <path d="M 14 50 A 30 30 0 1 1 66 50" fill="none" stroke="#282E38" stroke-width="5.2" stroke-dasharray="4 5" stroke-linecap="round" />
              </svg>
              <div class="mono" style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;padding-top:10px;">
                <span style="font-size:18px;font-weight:700;color:var(--ink-faint);line-height:1;">--%</span>
                <span style="font-size:11px;color:var(--ink-faint);margin-top:4px;">☆☆☆☆☆</span>
              </div>
            </div>
            <div style="min-width:0;">
              <h3 class="debrief-song">Play a song in GHWT:DE and your telemetry appears here</h3>
              <p class="debrief-sub" style="margin-top:6px;line-height:1.5;">
                Accuracy, note streak, weakest section, and D-Level impact log automatically after each run — or seed your baseline from an existing save file.
              </p>
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:12px;">
                <div class="seg-pills" role="radiogroup" aria-label="Calibration difficulty">
                  {#each ['Easy', 'Medium', 'Hard', 'Expert'] as d}
                    <button
                      type="button"
                      class="seg-pill"
                      class:active={blankCalDiff === d}
                      onclick={() => (blankCalDiff = d)}
                    >
                      {d}
                    </button>
                  {/each}
                </div>
                <button
                  type="button"
                  class="drawer-primary-btn"
                  onclick={() => telemetry.startCalibration(blankCalDiff)}
                >
                  Start 5-Song Calibration
                </button>
                <button
                  type="button"
                  class="drawer-ghost-btn"
                  onclick={() => (telemetry.settingsOpen = true)}
                >
                  Import GHWT:DE .sav
                </button>
              </div>
            </div>
            <div class="impact-badge" style="border-style:dashed;opacity:0.65;">
              <span class="mono" style="font-size:11px;color:var(--ink-faint);display:block;">D-Level Impact</span>
              <span class="impact-delta" style="color:var(--ink-faint);">-- D</span>
            </div>
          </div>
        </section>
      {/if}

      <div class="mid-grid">
        {#if dl && dl.trend?.length >= 2}
          <DLevelProgressionCard />
        {:else}
          <article class="section-box" aria-label="D-Level Climb placeholder">
            <div class="section-head">
              <h2 class="section-title">D-Level Climb</h2>
              <span class="mono" style="font-size:12px;color:var(--ink-faint);">{telemetry.history.length} runs</span>
            </div>
            <svg viewBox="0 0 360 110" width="100%" height="110" style="display:block;" aria-hidden="true">
              <line x1="16" y1="88" x2="344" y2="88" stroke="#282E38" stroke-width="1" />
              <line x1="16" y1="54" x2="344" y2="54" stroke="#282E38" stroke-width="1" stroke-dasharray="3 4" />
              <path d="M 24 82 Q 110 74, 180 62 T 336 30" fill="none" stroke="#363E4B" stroke-width="2" stroke-dasharray="5 5" />
            </svg>
            <p class="mono" style="margin:8px 0 0;font-size:12px;color:var(--ink-faint);">
              Log 2+ runs to plot your Fretwork D-Level progression over time.
            </p>
          </article>
        {/if}

        {#if telemetry.history.length > 0}
          <SessionStatsCard />
        {:else}
          <article class="section-box" aria-label="Session Stats placeholder">
            <div class="section-head">
              <h2 class="section-title">Session Stats</h2>
              <span class="mono" style="font-size:12px;color:var(--ink-faint);">IDLE</span>
            </div>
            <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;">
              <div style="padding:12px;border-radius:6px;background:var(--surface-alt);border:1px solid var(--line);">
                <div class="mono" style="font-size:11px;color:var(--ink-faint);text-transform:uppercase;">Runs Played</div>
                <div class="mono" style="font-size:22px;font-weight:600;color:var(--ink-faint);margin-top:4px;">0</div>
              </div>
              <div style="padding:12px;border-radius:6px;background:var(--surface-alt);border:1px solid var(--line);">
                <div class="mono" style="font-size:11px;color:var(--ink-faint);text-transform:uppercase;">Avg Accuracy</div>
                <div class="mono" style="font-size:22px;font-weight:600;color:var(--ink-faint);margin-top:4px;">—</div>
              </div>
              <div style="padding:12px;border-radius:6px;background:var(--surface-alt);border:1px solid var(--line);">
                <div class="mono" style="font-size:11px;color:var(--ink-faint);text-transform:uppercase;">5★ Clears</div>
                <div class="mono" style="font-size:22px;font-weight:600;color:var(--ink-faint);margin-top:4px;">0</div>
              </div>
              <div style="padding:12px;border-radius:6px;background:var(--surface-alt);border:1px solid var(--line);">
                <div class="mono" style="font-size:11px;color:var(--ink-faint);text-transform:uppercase;">Career</div>
                <div class="mono" style="font-size:22px;font-weight:600;color:var(--ink-faint);margin-top:4px;">0</div>
              </div>
            </div>
          </article>
        {/if}
      </div>

      <div bind:this={playlistsAnchor}>
        {#if dl && dl.value != null}
          <DLevelPlaylists />
        {:else}
          <section class="section-box" aria-label="D-Level Playlists placeholder">
            <div class="section-head">
              <h2 class="section-title">D-Level Playlists</h2>
              <div class="seg-pills" style="opacity:0.5;pointer-events:none;" aria-hidden="true">
                <span class="seg-pill">Below Expected</span>
                <span class="seg-pill active">Next Up</span>
                <span class="seg-pill">Stretch</span>
                <span class="seg-pill">Step Up</span>
              </div>
            </div>
            <p class="mono" style="margin:6px 0 0;font-size:12px;color:var(--ink-faint);line-height:1.5;">
              Once your D-Level is established, your songs automatically sort into Below Expected, Next Up, Stretch, and Step Up targets here.
            </p>
          </section>
        {/if}
      </div>
    {:else if telemetry.activeTab === 'retros'}
      <RetrosTab />
    {:else if telemetry.activeTab === 'history'}
      <HistoryTab />
    {:else if telemetry.activeTab === 'catalog'}
      <CatalogTab />
    {/if}
  </main>
</div>

<SettingsModal />

{#if bannerMsg}
  <div class="loading-bar">{bannerMsg}</div>
{/if}
