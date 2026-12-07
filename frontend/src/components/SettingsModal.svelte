<script>
  import { telemetry } from '../lib/store.svelte.js';
  import { PACK_STYLES } from '../lib/glossary.js';
  import { getStoredApiKey, setStoredApiKey, testGeminiApiKey } from '../lib/coachEngine.js';

  const enabledSet = $derived(new Set(telemetry.enabledPacks));
  let apiKeyInput = $state(getStoredApiKey());
  let keyStatus = $state('');
  let testingKey = $state(false);
  let updateStatusMsg = $state('');
  let calDiff = $state(telemetry.appState?.target_difficulty || 'Hard');
  let fileInput = $state(null);
  let savInput = $state(null);
  let savDragging = $state(false);
  let savStatus = $state('');
  let confirmResetState = $state(false);

  function onKeydown(e) {
    if (e.key === 'Escape' && telemetry.settingsOpen) {
      telemetry.settingsOpen = false;
    }
  }

  async function handleSavFile(f) {
    if (!f) return;
    savStatus = `Parsing ${f.name}...`;
    try {
      const res = await telemetry.importSavFile(f);
      if (!res.ok) {
        savStatus = `✕ ${res.error}`;
      } else {
        savStatus = `✓ Imported ${res.added} Guitar charts (${res.fcCount} FCs, ${res.skipped} already logged; ${res.matchedSongs}/${res.totalSongsInSave} matched).`;
      }
    } catch (err) {
      savStatus = `✕ Import failed: ${err.message}`;
    }
  }

  async function onSavInputChange(e) {
    const f = e.target?.files?.[0];
    if (f) await handleSavFile(f);
    if (e.target) e.target.value = '';
  }

  async function onSavDrop(e) {
    e.preventDefault();
    savDragging = false;
    const f = e.dataTransfer?.files?.[0];
    if (f) await handleSavFile(f);
  }

  async function onCheckUpdates() {
    updateStatusMsg = 'Checking manifest.json...';
    const res = await telemetry.checkForUpdatesNow();
    if (res) updateStatusMsg = (res.ok ? '✓ ' : '✕ ') + res.message;
  }

  function togglePack(packId) {
    const next = new Set(enabledSet);
    if (next.has(packId)) {
      if (next.size === 1) return;
      next.delete(packId);
    } else {
      next.add(packId);
    }
    telemetry.apiPost('/api/packs', { enabled_packs: Array.from(next) }, 'UPDATING SONG PACKS...');
  }

  function saveKey() {
    setStoredApiKey(apiKeyInput);
    telemetry.hasApiKey = Boolean(apiKeyInput.trim());
    keyStatus = apiKeyInput.trim()
      ? '✓ Saved locally in browser. AI coaching enabled.'
      : 'Cleared. Running in offline local-coach mode.';
  }

  async function runKeyTest() {
    testingKey = true;
    keyStatus = 'Testing Gemini connection...';
    const res = await testGeminiApiKey(apiKeyInput);
    testingKey = false;
    keyStatus = (res.ok ? '✓ ' : '✕ ') + res.message;
    if (res.ok) {
      setStoredApiKey(apiKeyInput);
      telemetry.hasApiKey = true;
    }
  }

  async function onImportFile(e) {
    const f = e.target?.files?.[0];
    if (!f) return;
    try {
      await telemetry.importStateJson(f);
      savStatus = `✓ Imported state.json (${telemetry.history.length} runs).`;
    } catch (err) {
      savStatus = `✕ Import failed: ${err.message}`;
    } finally {
      e.target.value = '';
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

{#if telemetry.settingsOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="drawer-backdrop"
    onclick={(e) => {
      if (e.target === e.currentTarget) telemetry.settingsOpen = false;
    }}
  >
    <div class="settings-drawer" role="dialog" aria-modal="true" aria-label="Settings">
      <header class="drawer-head">
        <div>
          <h2 class="drawer-title">Settings</h2>
          <p class="drawer-sub">Song packs, placement, data portability &amp; updates</p>
        </div>
        <button
          type="button"
          class="drawer-close"
          aria-label="Close settings"
          onclick={() => (telemetry.settingsOpen = false)}
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round">
            <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
          </svg>
        </button>
      </header>

      <div class="drawer-body">
        <!-- 1. Song Packs -->
        <section class="drawer-sec">
          <div class="drawer-sec-head">
            <h3 class="drawer-label">Recommendation Packs</h3>
            <span class="mono drawer-meta">{enabledSet.size} / {telemetry.packs.length} active</span>
          </div>
          <div class="drawer-pack-grid">
            {#each telemetry.packs as p (p.id)}
              {@const isOn = enabledSet.has(p.id)}
              {@const pm = PACK_STYLES[p.id] || PACK_STYLES.ghwt}
              {@const count = telemetry.packCounts[p.id] || 0}
              <button
                type="button"
                class="drawer-pack-btn"
                class:active={isOn}
                style:color={isOn ? pm.color : undefined}
                style:background={isOn ? pm.bg : undefined}
                style:border-color={isOn ? pm.border : undefined}
                onclick={() => togglePack(p.id)}
              >
                <span class="drawer-pack-name"><span>{pm.icon}</span><span>{pm.label}</span></span>
                <span class="mono drawer-pack-count">{count}</span>
              </button>
            {/each}
          </div>
        </section>

        <!-- 2. Custom Song D-Scores (Fretwork v3 via .asi) -->
        <section class="drawer-sec">
          <div class="drawer-sec-head">
            <h3 class="drawer-label">Custom Song D-Scores</h3>
            <span class="mono drawer-meta">
              {Object.keys(telemetry.appState?.custom_dscores || {}).length} scored
            </span>
          </div>
          <p class="drawer-desc">
            Computes Staycation44 Fretwork v3 D-Scores locally from your installed <code>DATA/MODS</code> charts so custom songs count toward D-Level and playlists.
          </p>
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
            <button
              type="button"
              class="drawer-ghost-btn"
              disabled={telemetry.customScan.running || !telemetry.client?.online}
              onclick={() => telemetry.scanCustomDScores()}
            >
              {telemetry.customScan.running
                ? `Scanning ${telemetry.customScan.done}/${telemetry.customScan.total}...`
                : 'Scan Custom Charts'}
            </button>
            {#if !telemetry.client?.online}
              <span class="mono" style="font-size:12px;color:var(--ink-faint);">Requires GHWT:DE running</span>
            {/if}
          </div>
          {#if telemetry.customScan.status}
            <p class="mono drawer-status">{telemetry.customScan.status}</p>
          {/if}
        </section>

        <!-- 3. 5-Song D-Level Calibration -->
        <section class="drawer-sec">
          <div class="drawer-sec-head">
            <h3 class="drawer-label">5-Song Placement Calibration</h3>
            {#if telemetry.appState?.calibration?.active}
              <span class="mono" style="font-size:12px;color:var(--lime);font-weight:600;">
                ACTIVE {telemetry.appState.calibration.step}/{telemetry.appState.calibration.total}
              </span>
            {/if}
          </div>
          <p class="drawer-desc">
            Brackets your true D-Level in 5 adaptive songs using binary search. Useful when stepping up a difficulty or returning after a break.
          </p>
          <div class="drawer-cal-row">
            <div class="seg-pills" role="radiogroup" aria-label="Calibration difficulty">
              {#each ['Easy', 'Medium', 'Hard', 'Expert'] as d}
                <button
                  type="button"
                  class="seg-pill"
                  class:active={calDiff === d}
                  onclick={() => (calDiff = d)}
                >
                  {d}
                </button>
              {/each}
            </div>
            <div style="display:flex;gap:6px;align-items:center;">
              <button
                type="button"
                class="drawer-primary-btn"
                onclick={() => telemetry.startCalibration(calDiff)}
              >
                {telemetry.appState?.calibration?.active ? 'Restart' : 'Start'}
              </button>
              {#if telemetry.appState?.calibration?.active}
                <button type="button" class="drawer-ghost-btn" onclick={() => telemetry.cancelCalibration()}>
                  Stop
                </button>
              {/if}
            </div>
          </div>
        </section>

        <!-- 3. Data Portability -->
        <section class="drawer-sec">
          <div class="drawer-sec-head">
            <h3 class="drawer-label">Data Portability</h3>
            <span class="mono drawer-meta">{telemetry.history.length} logged runs</span>
          </div>

          <div class="drawer-port-grid">
            <button type="button" class="drawer-action-btn" onclick={() => telemetry.exportRunsCsv()}>
              <span class="drawer-action-title">Export CSV</span>
              <span class="drawer-action-sub">Sheets / Excel</span>
            </button>
            <button type="button" class="drawer-action-btn" onclick={() => telemetry.exportStateJson()}>
              <span class="drawer-action-title">Backup JSON</span>
              <span class="drawer-action-sub">state.json</span>
            </button>
            <button type="button" class="drawer-action-btn" onclick={() => fileInput?.click()}>
              <span class="drawer-action-title">Import JSON</span>
              <span class="drawer-action-sub">Restore backup</span>
            </button>
          </div>

          <input
            bind:this={fileInput}
            type="file"
            accept=".json,application/json"
            style="display:none;"
            onchange={onImportFile}
          />
          <input
            bind:this={savInput}
            type="file"
            accept=".sav"
            style="display:none;"
            onchange={onSavInputChange}
          />

          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div
            class="drawer-dropzone"
            class:dragging={savDragging}
            ondragover={(e) => { e.preventDefault(); savDragging = true; }}
            ondragleave={() => (savDragging = false)}
            ondrop={onSavDrop}
            onclick={() => savInput?.click()}
          >
            Drop a GHWT:DE <strong>.sav</strong> file here (or click) for a one-time baseline import
          </div>

          {#if savStatus}
            <p class="mono drawer-status">{savStatus}</p>
          {/if}

          <div class="drawer-danger-row">
            <div>
              <div class="drawer-danger-title">Reset Progress</div>
              <div class="drawer-danger-sub">Clears history, D-Level &amp; retrospectives. Packs stay intact.</div>
            </div>
            {#if !confirmResetState}
              <button
                type="button"
                class="drawer-danger-btn"
                onclick={() => (confirmResetState = true)}
              >
                Delete State
              </button>
            {:else}
              <div class="drawer-confirm-group">
                <button
                  type="button"
                  class="drawer-danger-btn solid"
                  onclick={async () => {
                    confirmResetState = false;
                    await telemetry.resetState();
                    savStatus = '✓ State deleted. Exported backups can be re-imported anytime.';
                  }}
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  class="drawer-ghost-btn"
                  onclick={() => (confirmResetState = false)}
                >
                  Cancel
                </button>
              </div>
            {/if}
          </div>
        </section>

        <!-- 4. Optional BYOK Gemini Key -->
        <section class="drawer-sec">
          <div class="drawer-sec-head">
            <h3 class="drawer-label">Gemini AI Coach (Optional BYOK)</h3>
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noopener"
              class="mono drawer-link"
            >
              Get key ↗
            </a>
          </div>
          <p class="drawer-desc">
            Works 100% offline without a key. Add a Google AI Studio key to enable AI-assisted song picking and 5-song retrospectives.
          </p>
          <div class="drawer-key-row">
            <input
              type="password"
              bind:value={apiKeyInput}
              placeholder="AIza... or AQ..."
              class="drawer-input"
              aria-label="Gemini API key"
            />
            <button type="button" class="drawer-primary-btn" onclick={saveKey}>Save</button>
            <button type="button" class="drawer-ghost-btn" onclick={runKeyTest} disabled={testingKey}>
              {testingKey ? '...' : 'Test'}
            </button>
          </div>
          {#if keyStatus}
            <p class="mono drawer-status">{keyStatus}</p>
          {/if}
        </section>
      </div>

      <!-- Sticky Footer: Version & Updates -->
      <footer class="drawer-foot">
        <div style="min-width:0;">
          <div class="mono" style="font-size:12px;color:var(--ink);font-weight:600;">
            GHTraining v{telemetry.appVersion}
            {#if telemetry.client?.online}
              <span style="color:var(--ink-muted);font-weight:400;">
                · ASI {telemetry.client.asi_version ? `v${telemetry.client.asi_version}` : '<3.3'}
              </span>
            {/if}
          </div>
          {#if updateStatusMsg}
            <div class="mono" style="font-size:12px;color:var(--ink-muted);margin-top:2px;">
              {updateStatusMsg}
            </div>
          {/if}
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-shrink:0;">
          <button
            type="button"
            class="drawer-ghost-btn"
            disabled={telemetry.checkingUpdates}
            onclick={onCheckUpdates}
          >
            {telemetry.checkingUpdates ? 'Checking...' : 'Check for Updates'}
          </button>
          {#if telemetry.updateInfo?.available}
            {#if telemetry.updateInfo.asi_update_required}
              <a
                href={telemetry.updateInfo.mod_download_url || '#'}
                target="_blank"
                rel="noopener"
                class="drawer-primary-btn"
                style="text-decoration:none;display:inline-flex;align-items:center;"
                title={`Requires GHTrainingSubmitter.asi v${telemetry.updateInfo.min_asi_version}`}
              >
                Download Full Mod v{telemetry.updateInfo.latest_version} ↗
              </a>
            {:else}
              <button
                type="button"
                class="drawer-primary-btn"
                disabled={telemetry.updatingAssets}
                onclick={() => telemetry.applyLocalUpdate()}
              >
                {telemetry.updatingAssets ? 'Updating...' : `Update v${telemetry.updateInfo.latest_version}`}
              </button>
            {/if}
          {/if}
        </div>
      </footer>
    </div>
  </div>
{/if}
