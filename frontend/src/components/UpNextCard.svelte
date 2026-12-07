<script>
  import { SvelteSet } from 'svelte/reactivity';
  import { telemetry } from '../lib/store.svelte.js';
  import { DIFFICULTIES, FEEL_META, SKILL_TAG_PILLS, normTagItem, normSongName } from '../lib/glossary.js';
  import RetroPips from './RetroPips.svelte';

  let { song } = $props();

  // Isolated per-song manual logger form state (keyed by song title + level in App.svelte)
  let currentOutcome = $state(null);
  let currentStars = $state(0);
  let accVal = $state(90);
  let accTouched = $state(false);
  let currentFeel = $state(null);
  let failedSection = $state('');
  let streakInput = $state('');
  let notesInput = $state('');
  let diffOverrideOpen = $state(false);
  let diffOverrideVal = $state(null);
  const diffPlayed = $derived(diffOverrideVal ?? song.recommended_level ?? 'Hard');
  let manualUnlock = $state(false);
  let selectedMissTypes = new SvelteSet();

  // Flash feedback triggers
  let flashResult = $state(false);
  let flashAcc = $state(false);
  let flashFeel = $state(false);

  const circumference = 2 * Math.PI * 16;

  // Live GHWT:DE lock — ONLY true when client is actively playing THIS exact song!
  const isPlayingThis = $derived(
    Boolean(
      telemetry.client?.online &&
        telemetry.client?.status === 'playing' &&
        normSongName(telemetry.client?.title) === normSongName(song.title)
    )
  );
  // Hold the live state across playing -> idle ONLY if this target was actively playing,
  // releasing only when the new run telemetry arrives (or 15s safety fallback if player quit mid-song).
  let awaitingRunResult = $state(false);
  let activeTitleSnap = $state('');
  let runCountSnap = $state(0);
  let finishGuardTimer = null;

  $effect(() => {
    const curTitle = normSongName(song.title);
    const histLen = telemetry.history.length;
    const status = telemetry.client?.status;

    if (isPlayingThis) {
      if (!awaitingRunResult || activeTitleSnap !== curTitle) {
        awaitingRunResult = true;
        activeTitleSnap = curTitle;
        runCountSnap = histLen;
      }
      if (finishGuardTimer) {
        clearTimeout(finishGuardTimer);
        finishGuardTimer = null;
      }
      return;
    }

    if (awaitingRunResult) {
      const runArrived = histLen > runCountSnap;
      const targetSwitched = curTitle !== activeTitleSnap;
      const playingOtherSong =
        status === 'playing' && normSongName(telemetry.client?.title) !== activeTitleSnap;

      if (runArrived || targetSwitched || playingOtherSong) {
        awaitingRunResult = false;
        if (finishGuardTimer) {
          clearTimeout(finishGuardTimer);
          finishGuardTimer = null;
        }
      } else if (status !== 'playing' && !finishGuardTimer) {
        // Playing -> idle handoff: stay in live/receiving state until run data lands
        finishGuardTimer = setTimeout(() => {
          awaitingRunResult = false;
          finishGuardTimer = null;
        }, 15000);
      }
    }
  });

  const isPlayingAny = $derived(
    Boolean(telemetry.client?.online && telemetry.client?.status === 'playing' && telemetry.client?.title)
  );
  const isPlayingOther = $derived(isPlayingAny && !isPlayingThis);
  const isFinishingRun = $derived(!isPlayingThis && awaitingRunResult);
  const isLiveNow = $derived(isPlayingAny || awaitingRunResult);
  const showLiveLock = $derived(!manualUnlock);

  const liveCatalogMatch = $derived(isPlayingOther ? telemetry.findSong(telemetry.client.title) : null);
  const displayTitle = $derived(isPlayingOther ? telemetry.client.title : song.title);
  const displayArtist = $derived(
    isPlayingOther ? (telemetry.client.artist || liveCatalogMatch?.artist || '') : song.artist
  );
  const displayDiff = $derived(
    isPlayingOther ? (telemetry.client.difficulty || 'Hard') : song.recommended_level
  );
  const displayPackMeta = $derived(
    isPlayingOther
      ? telemetry.getPackMeta(liveCatalogMatch || { title: telemetry.client.title, pack: 'custom' })
      : packMeta
  );
  const displayChartD = $derived.by(() => {
    if (isPlayingOther) {
      const emhx = liveCatalogMatch?.emhx?.[displayDiff];
      if (emhx?.D != null) return Number(emhx.D).toFixed(2);
      if (liveCatalogMatch?.difficulty != null) return Number(liveCatalogMatch.difficulty).toFixed(2);
      return '—';
    }
    return Number(telemetry.dLevel?.up_next_expected?.chart_D ?? song.difficulty).toFixed(2);
  });

  const catalogMatch = $derived(telemetry.findSong(song.title));
  const mechanics = $derived(catalogMatch?.skills ?? []);
  const prevRecord = $derived(telemetry.personalBestMap[(song.title || '').toLowerCase()]);
  const packMeta = $derived(telemetry.getPackMeta(song));

  const songQuickTags = $derived.by(() => {
    let raw = Array.isArray(song.quick_tags) && song.quick_tags.length ? song.quick_tags.slice(0, 4) : [];
    if (!raw.length) {
      for (const sk of mechanics) {
        for (const p of SKILL_TAG_PILLS[sk] || []) {
          if (raw.length < 4 && !raw.includes(p)) raw.push(p);
        }
      }
      if (!raw.length) {
        raw = ['Rushed tempo', 'Lost hand position', 'Broke combo on transitions'];
      }
    }
    return raw.map(normTagItem);
  });

  const benchmark = $derived.by(() => {
    const hist = telemetry.history;
    const tierRuns = hist.filter(
      (h) => h.outcome !== 'Failed' && Number(h.accuracy) > 0 && Number(h.tier) === Number(song.tier)
    );
    const allGraded = hist.filter((h) => h.outcome !== 'Failed' && Number(h.accuracy) > 0);
    const val = tierRuns.length
      ? Math.round(tierRuns.reduce((s, h) => s + Number(h.accuracy), 0) / tierRuns.length)
      : allGraded.length
        ? Math.round(allGraded.reduce((s, h) => s + Number(h.accuracy), 0) / allGraded.length)
        : 88;
    const label = tierRuns.length ? `T${song.tier} AVG ${val}%` : `AVG ${val}%`;
    return { val, label };
  });

  const isFC = $derived(currentOutcome === 'FC (100%)');
  const isFail = $derived(currentOutcome === 'Failed');
  const outcomeMode = $derived(
    isFC ? 'fc' : isFail ? 'fail' : currentStars === 5 ? 'gold' : 'normal'
  );

  const accGauge = $derived.by(() => {
    if (!accTouched) {
      return {
        offset: circumference,
        stroke: '#475569',
        text: '--%',
        color: 'var(--muted)',
        deltaText: 'SET ACC',
        deltaColor: 'var(--amber)'
      };
    }
    const clamped = Math.max(0, Math.min(100, accVal));
    const offset = circumference * (1 - clamped / 100);
    const stroke = clamped >= 95 ? '#22d3ee' : clamped >= 85 ? '#10b981' : '#f59e0b';
    const diff = clamped - benchmark.val;
    return {
      offset,
      stroke,
      text: `${clamped}%`,
      color: stroke,
      deltaText: diff >= 0 ? `+${diff}% VS AVG` : `${diff}% VS AVG`,
      deltaColor: diff >= 0 ? '#6ee7b7' : '#fcd34d'
    };
  });

  const missingFields = $derived.by(() => {
    const m = [];
    if (!currentOutcome) m.push('RESULT');
    if (currentOutcome && !isFail && !isFC && !accTouched) m.push('ACCURACY');
    return m;
  });

  const tierBars = $derived.by(() => {
    const t = Math.max(0, Math.min(8, Number(song.tier || 0)));
    return Array.from({ length: 8 }, (_, idx) => {
      const i = idx + 1;
      return {
        h: 4 + i,
        on: i <= t,
        heat: i <= 3 ? 'low' : i <= 6 ? 'mid' : 'high'
      };
    });
  });

  function setStars(s) {
    currentStars = s;
    currentOutcome = `${s} Stars`;
  }

  function markAcc(nextVal) {
    accTouched = true;
    accVal = Math.max(50, Math.min(99, nextVal));
  }

  function onAccWheel(e) {
    e.preventDefault();
    const delta = e.deltaY < 0 ? 1 : e.deltaY > 0 ? -1 : 0;
    if (!delta) return;
    markAcc((accTouched ? accVal : 90) + delta);
  }

  function toggleMiss(lbl) {
    if (selectedMissTypes.has(lbl)) selectedMissTypes.delete(lbl);
    else selectedMissTypes.add(lbl);
  }

  function triggerFlash(which) {
    if (which === 'RESULT') {
      flashResult = false;
      requestAnimationFrame(() => (flashResult = true));
    } else if (which === 'ACCURACY') {
      flashAcc = false;
      requestAnimationFrame(() => (flashAcc = true));
    } else if (which === 'FEEL') {
      flashFeel = false;
      requestAnimationFrame(() => (flashFeel = true));
    }
  }

  function submitRun() {
    if (missingFields.length > 0) {
      missingFields.forEach(triggerFlash);
      return;
    }
    const finalAcc = isFC ? 100 : isFail ? 0 : accVal;
    const finalFeel = isFail ? 'Too Hard' : currentFeel;
    const streakNum = Number(streakInput || 0);
    const finalStreak = !isFail && streakNum > 0 ? streakNum : null;
    const rawNote = notesInput.trim();
    const combinedNote =
      isFail && failedSection
        ? rawNote
          ? `[Failed in ${failedSection}] ${rawNote}`
          : `Failed during ${failedSection}.`
        : rawNote;

    telemetry.apiPost(
      '/api/feedback',
      {
        song_id: song.id,
        difficulty_played: diffPlayed,
        outcome: currentOutcome,
        accuracy: finalAcc,
        note_streak: finalStreak,
        feel: finalFeel,
        struggles: isFC ? [] : Array.from(selectedMissTypes),
        objectives_completed: [],
        notes: combinedNote
      },
      `LOGGING "${song.title.toUpperCase()}"...`
    );
  }

  function onWindowKeydown(e) {
    if (telemetry.activeTab !== 'upnext' || showLiveLock || telemetry.settingsOpen) return;
    const tag = e.target?.tagName || '';
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      if (e.target?.closest?.('.upnext-stage-card')) {
        e.preventDefault();
        submitRun();
      }
      return;
    }
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === '3' || e.key === '4' || e.key === '5') {
      setStars(Number(e.key));
    } else if (e.key.toLowerCase() === 'f') {
      currentOutcome = 'FC (100%)';
      currentStars = 5;
    } else if (e.key.toLowerCase() === 'x') {
      currentOutcome = 'Failed';
      currentStars = 0;
    } else if (e.key === '[' || e.key === 'ArrowLeft') {
      markAcc((accTouched ? accVal : 90) - 1);
    } else if (e.key === ']' || e.key === 'ArrowRight') {
      markAcc((accTouched ? accVal : 90) + 1);
    }
  }

  // Reactive canvas draw whenever wavePeaks or waveProgress changes
  const FRET_COLORS = ['#22C55E', '#EF4444', '#EAB308', '#3B82F6', '#F97316'];
  let fretA = $state('#22C55E');
  let fretB = $state('#3B82F6');

  $effect(() => {
    if (telemetry.targetJustUpdated && !telemetry.targetUpdating) {
      const a = Math.floor(Math.random() * FRET_COLORS.length);
      let b = Math.floor(Math.random() * (FRET_COLORS.length - 1));
      if (b >= a) b += 1;
      fretA = FRET_COLORS[a];
      fretB = FRET_COLORS[b];
    }
  });
</script>

<svelte:window onkeydown={onWindowKeydown} />

<article
  class="target-pass upnext-stage-card"
  class:target-updated={telemetry.targetJustUpdated && !telemetry.targetUpdating}
  class:target-loading={telemetry.targetUpdating}
  class:is-playing={isLiveNow}
  data-outcome-mode={outcomeMode}
  style="--fret-a:{fretA};--fret-b:{fretB};"
>
  {#if telemetry.targetUpdating}
    <div class="pass-seg" aria-busy="true">
      <div class="pass-top-row">
        <span class="pass-tag">UP NEXT · UPDATING</span>
      </div>
      <div class="skeleton-line" style="height:26px;width:78%;margin-top:8px;background:#DDD8CC;"></div>
      <div class="skeleton-line" style="height:14px;width:52%;margin-top:8px;background:#E5E0D5;"></div>
    </div>
    <div class="pass-seg">
      <div class="skeleton-line" style="height:36px;width:100%;background:#E5E0D5;"></div>
    </div>
  {:else}
    <!-- Segment 1: Target Song + Pack Badge -->
    <div class="pass-seg">
      <div class="pass-top-row">
        <span class="pass-tag" class:pass-tag-live={isLiveNow}>
          {#if isPlayingAny}
            <span class="eq-bars" aria-hidden="true"><span></span><span></span><span></span></span>
            {telemetry.autoLogEnabled ? 'NOW PLAYING · LOGGING' : 'NOW PLAYING · LOG PAUSED'}
          {:else if isFinishingRun}
            <span class="eq-bars" aria-hidden="true"><span></span><span></span><span></span></span>
            RECEIVING RUN...
          {:else if telemetry.appState?.calibration?.active}
            PLACEMENT {telemetry.appState.calibration.step}/{telemetry.appState.calibration.total}
          {:else if prevRecord}
            REMATCH ({prevRecord.count}× · {prevRecord.acc || 0}%)
          {:else}
            UP NEXT · FIRST PLAY
          {/if}
        </span>
        <span
          class="pass-pack"
          style:background={displayPackMeta.bg}
          style:border-color={displayPackMeta.border}
        >
          <span>{displayPackMeta.icon}</span><span>{displayPackMeta.label}</span>
        </span>
      </div>
      <h2 class="pass-song">{displayTitle}</h2>
      <p class="pass-artist">{displayArtist}</p>
      {#if isPlayingOther}
        <p class="mono" style="margin:6px 0 0;font-size:11.5px;color:#464B56;">
          Up Next resumes after: <strong>{song.title}</strong>
        </p>
      {/if}
    </div>

    <!-- Segment 2: Difficulty · Chart D · Model Upside -->
    <div class="pass-seg">
      <div class="pass-kv">
        <div>
          <span class="pass-k">Difficulty</span>
          <span class="pass-v">{displayDiff}</span>
        </div>
        <div>
          <span class="pass-k">Chart D</span>
          <span class="pass-v">{displayChartD}</span>
        </div>
        <div>
          <span class="pass-k">{isPlayingOther ? 'Status' : 'Expected'}</span>
          <span class="pass-v gain">
            {#if isPlayingOther}
              Live
            {:else if telemetry.dLevel?.up_next_expected}
              {telemetry.dLevel.up_next_expected.text}
            {:else}
              T{song.tier}
            {/if}
          </span>
        </div>
      </div>

      {#if telemetry.dLevel?.up_next_expected && (telemetry.dLevel.up_next_expected.beat_delta != null || telemetry.dLevel.up_next_expected.miss_delta != null)}
        {@const exp = telemetry.dLevel.up_next_expected}
        <div
          class="mono"
          style="margin-top:10px;font-size:12px;color:#464B56;display:flex;justify-content:space-between;gap:8px;cursor:help;"
          title={`Fretwork D-Level model predicts ${exp.text} on ${exp.level}.`}
        >
          {#if exp.beat_delta != null}
            <span style="color:#166534;font-weight:600;">
              {exp.beat_label} {exp.beat_delta >= 0 ? `+${exp.beat_delta.toFixed(2)}` : exp.beat_delta.toFixed(2)} D
            </span>
          {/if}
          {#if exp.miss_delta != null}
            <span style="color:#991B1B;font-weight:600;">
              {exp.miss_label} {exp.miss_delta > 0 ? `+${exp.miss_delta.toFixed(2)}` : exp.miss_delta.toFixed(2)} D
            </span>
          {/if}
        </div>
      {/if}
    </div>

    <!-- Segment 3: Factual Skills Tags / Optional AI Rationale + Play / Skip / Manual -->
    <div class="pass-seg">
      {#if mechanics.length}
        <div class="pass-skills" aria-label="Chart mechanics">
          {#each mechanics as sk}
            <span class="pass-skill-tag">{sk}</span>
          {/each}
        </div>
      {/if}

      <button
        type="button"
        class="pass-play-btn"
        disabled={!telemetry.client?.online || telemetry.client?.status === 'booting' || isLiveNow || telemetry.remotePlay.status === 'sending' || telemetry.remotePlay.status === 'queued' || telemetry.remotePlay.status === 'launching'}
        title={!telemetry.client?.online
          ? 'Launch GHWT:DE to start songs directly from the browser'
          : telemetry.client?.status === 'booting'
            ? 'Press Start on your guitar to reach the Main Menu first'
            : isFinishingRun
              ? 'Waiting for run telemetry from GHWT:DE'
              : isPlayingThis
                ? 'Currently playing on GHWT:DE'
                : `Launch "${song.title}" on ${diffPlayed} directly in GHWT:DE`}
        onclick={() => telemetry.playOnClient(song, diffPlayed, 'guitar')}
      >
        <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2.5v11l9.5-5.5L4 2.5z"/></svg>
        {#if isPlayingAny}
          Playing in GHWT:DE...
        {:else if isFinishingRun}
          Receiving run data...
        {:else if telemetry.remotePlay.status === 'launching' && normSongName(telemetry.remotePlay.title) === normSongName(song.title)}
          Launching...
        {:else if (telemetry.remotePlay.status === 'sending' || telemetry.remotePlay.status === 'queued') && normSongName(telemetry.remotePlay.title) === normSongName(song.title)}
          Sending...
        {:else}
          Play in GHWT:DE
        {/if}
      </button>

      <div class="pass-sub-actions">
        <button
          type="button"
          class="pass-sub-btn"
          title="Skip to another target song"
          onclick={async () => {
            telemetry.startTargetUpdating();
            await telemetry.apiPost('/api/new-session', {}, '');
            telemetry.stopTargetUpdating();
          }}
        >
          Skip
        </button>
        <button
          type="button"
          class="pass-sub-btn"
          onclick={() => (manualUnlock = !manualUnlock)}
        >
          {manualUnlock ? 'Hide Logger' : 'Log Manually'}
        </button>
      </div>
    </div>

    {#if manualUnlock}
      <div class="pass-seg pass-manual-clean">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <span class="pass-k" style="margin:0;">Manual Run Log</span>
          <button
            type="button"
            class="pass-manual-close"
            onclick={() => (manualUnlock = false)}
          >
            Hide
          </button>
        </div>

        <!-- 1. Outcome Pills (3★ / 4★ / 5★ / FC / Fail) -->
        <div class="pass-outcome-row" class:needs-input-flash={flashResult}>
          {#each [3, 4, 5] as s}
            <button
              type="button"
              class="pass-m-pill"
              class:active={!isFC && !isFail && currentStars === s}
              onclick={() => setStars(s)}
            >
              {s}★
            </button>
          {/each}
          <button
            type="button"
            class="pass-m-pill"
            class:active={isFC}
            onclick={() => {
              currentOutcome = 'FC (100%)';
              currentStars = 5;
            }}
          >
            FC
          </button>
          <button
            type="button"
            class="pass-m-pill fail"
            class:active={isFail}
            onclick={() => {
              currentOutcome = 'Failed';
              currentStars = 0;
            }}
          >
            Fail
          </button>
        </div>

        <!-- 2. Accuracy Slider (only when not Fail/FC) -->
        {#if !isFail && !isFC}
          <div class="pass-acc-row" class:needs-input-flash={flashAcc} onwheel={onAccWheel}>
            <div style="display:flex;justify-content:space-between;align-items:baseline;">
              <span class="pass-k" style="margin:0;">Accuracy</span>
              <span class="mono" style="font-size:15px;font-weight:700;color:#101216;">
                {accTouched ? `${accVal}%` : '--%'}
              </span>
            </div>
            <input
              type="range"
              class="pass-range"
              min="50"
              max="99"
              value={accVal}
              oninput={(e) => markAcc(Number(e.currentTarget.value))}
              onclick={(e) => markAcc(Number(e.currentTarget.value))}
            />
          </div>
        {/if}

        <!-- 3. Compact Meta Row: Difficulty + Optional Streak -->
        <div class="pass-meta-inputs">
          <label class="pass-mini-field">
            <span>Diff</span>
            <select value={diffPlayed} onchange={(e) => (diffOverrideVal = e.currentTarget.value)}>
              {#each DIFFICULTIES as dOpt}
                <option value={dOpt}>{dOpt}</option>
              {/each}
            </select>
          </label>
          {#if !isFail}
            <label class="pass-mini-field">
              <span>Streak</span>
              <input type="number" min="1" max="5000" placeholder="opt" bind:value={streakInput} />
            </label>
          {/if}
        </div>

        <!-- 4. Fail Section (only when Failed) -->
        {#if isFail}
          <div class="pass-outcome-row" style="margin-top:8px;">
            {#each ['Intro', 'Chorus', 'Bridge', 'Solo'] as sec}
              <button
                type="button"
                class="pass-m-pill"
                class:active={failedSection === sec}
                onclick={() => (failedSection = failedSection === sec ? '' : sec)}
              >
                {sec}
              </button>
            {/each}
          </div>
        {/if}

        <!-- 5. Optional Note + Primary Log Button -->
        <input
          type="text"
          class="pass-note-input"
          bind:value={notesInput}
          placeholder="Optional note..."
        />

        <button
          type="button"
          class="pass-play-btn"
          style="margin-top:10px;"
          disabled={missingFields.length > 0}
          onclick={submitRun}
        >
          {missingFields.length > 0 ? `Set ${missingFields.join(' & ')}` : 'Log Run'}
        </button>
      </div>
    {/if}
  {/if}
</article>
