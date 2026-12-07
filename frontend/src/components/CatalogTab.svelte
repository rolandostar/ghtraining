<script>
  import { SvelteSet } from 'svelte/reactivity';
  import { telemetry } from '../lib/store.svelte.js';
  import { PACK_LABELS, PACK_STYLES, DIFFICULTIES, normSongName } from '../lib/glossary.js';

  const LS_CAT_KEY = 'gh_catalog_filters_v1';
  const savedCat = (() => {
    try {
      return typeof localStorage !== 'undefined' ? JSON.parse(localStorage.getItem(LS_CAT_KEY) || '{}') : {};
    } catch {
      return {};
    }
  })();

  let searchQuery = $state(typeof savedCat.q === 'string' ? savedCat.q : '');
  let selectedPacks = new SvelteSet(Array.isArray(savedCat.packs) ? savedCat.packs : []);
  let selectedTiers = new SvelteSet(Array.isArray(savedCat.tiers) ? savedCat.tiers.map(Number) : []);
  let playedFilter = $state(savedCat.played || 'all');
  let playDifficulty = $state(savedCat.diff || telemetry.appState?.target_difficulty || 'Hard');
  let sortBy = $state(savedCat.sort || 'title');

  $effect(() => {
    try {
      localStorage.setItem(
        LS_CAT_KEY,
        JSON.stringify({
          q: searchQuery,
          packs: Array.from(selectedPacks),
          tiers: Array.from(selectedTiers),
          played: playedFilter,
          diff: playDifficulty,
          sort: sortBy
        })
      );
    } catch {}
  });

  const hasActiveFilters = $derived(
    Boolean(
      searchQuery.trim() ||
        selectedPacks.size > 0 ||
        selectedTiers.size > 0 ||
        playedFilter !== 'all'
    )
  );

  function togglePack(id) {
    if (selectedPacks.has(id)) selectedPacks.delete(id);
    else selectedPacks.add(id);
  }

  function toggleTier(t) {
    if (selectedTiers.has(t)) selectedTiers.delete(t);
    else selectedTiers.add(t);
  }

  function clearFilters() {
    searchQuery = '';
    selectedPacks.clear();
    selectedTiers.clear();
    playedFilter = 'all';
  }

  const customSongs = $derived.by(() => {
    const known = new Set(telemetry.songs.map((s) => normSongName(s.title)));
    const seen = new Set();
    const out = [];
    for (const item of telemetry.client?.catalog || []) {
      const title = String(item?.title || item?.key || '').trim();
      if (!title) continue;
      const nk = normSongName(title);
      if (!nk || known.has(nk) || seen.has(nk)) continue;
      seen.add(nk);
      out.push({
        title,
        artist: item.artist || '',
        pack: 'custom',
        tier: null,
        difficulty: null,
        skills: [],
        key: item.key || '',
        isCustom: true
      });
    }
    return out.sort((a, b) => a.title.localeCompare(b.title));
  });

  const allCatalogSongs = $derived([...telemetry.songs, ...customSongs]);

  const availableTiers = $derived.by(() => {
    const s = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    for (const song of allCatalogSongs) {
      if (song.tier != null && Number.isFinite(Number(song.tier))) {
        s.add(Number(song.tier));
      }
    }
    return Array.from(s).sort((a, b) => a - b);
  });

  const filteredSongs = $derived.by(() => {
    const tokens = searchQuery.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const pbMap = telemetry.personalBestMap;

    const list = allCatalogSongs.filter((s) => {
      const sPack = s.pack || 'ghwt';
      if (selectedPacks.size > 0 && !selectedPacks.has(sPack)) return false;
      if (selectedTiers.size > 0 && (s.tier == null || !selectedTiers.has(Number(s.tier)))) return false;
      const pb = pbMap[s.title.toLowerCase()];
      if (playedFilter === 'unplayed' && pb) return false;
      if (playedFilter === 'played' && !pb) return false;
      if (!tokens.length) return true;
      const haystack = [
        s.title,
        s.artist,
        PACK_LABELS[sPack] || '',
        ...(s.skills || [])
      ]
        .join(' ')
        .toLowerCase();
      return tokens.every((tok) => haystack.includes(tok));
    });

    const getDiffVal = (s) => {
      const emhx = s.emhx?.[playDifficulty];
      if (emhx?.D != null) return Number(emhx.D);
      return s.difficulty != null ? Number(s.difficulty) : -1;
    };

    return list.slice().sort((a, b) => {
      if (sortBy === 'diff_asc') {
        const da = getDiffVal(a);
        const db = getDiffVal(b);
        if (da < 0 && db < 0) return a.title.localeCompare(b.title);
        if (da < 0) return 1;
        if (db < 0) return -1;
        return da - db || a.title.localeCompare(b.title);
      }
      if (sortBy === 'diff_desc') {
        return getDiffVal(b) - getDiffVal(a) || a.title.localeCompare(b.title);
      }
      if (sortBy === 'tier') {
        const ta = a.tier ?? 999;
        const tb = b.tier ?? 999;
        return ta - tb || getDiffVal(a) - getDiffVal(b);
      }
      return a.title.localeCompare(b.title);
    });
  });

  async function queueSong(s) {
    const ok = await telemetry.apiPost(
      '/api/queue',
      { title: s.title, level: playDifficulty },
      `QUEUING "${s.title.toUpperCase()}"...`
    );
    if (ok) {
      telemetry.activeTab = 'upnext';
    }
  }
</script>

<section class="section-box cat-toolbar" aria-label="Catalog filters">
  <!-- Row 1: Search + Status + Launch Difficulty + Count -->
  <div class="cat-top-row">
    <div class="cat-search-wrap">
      <svg class="cat-search-ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="11" cy="11" r="8" />
        <path d="m21 21-4.3-4.3" />
      </svg>
      <input
        type="text"
        class="cat-search-input"
        bind:value={searchQuery}
        placeholder="Search title, artist, pack, or skill..."
        aria-label="Search catalog"
      />
      {#if searchQuery}
        <button
          type="button"
          class="cat-search-clear"
          aria-label="Clear search"
          onclick={() => (searchQuery = '')}
        >
          ✕
        </button>
      {/if}
    </div>

    <div class="seg-pills" role="radiogroup" aria-label="Play status filter">
      {#each [['all', 'All'], ['unplayed', 'Unplayed'], ['played', 'Played']] as [id, lbl]}
        <button
          type="button"
          class="seg-pill"
          class:active={playedFilter === id}
          onclick={() => (playedFilter = id)}
        >
          {lbl}
        </button>
      {/each}
    </div>

    <label class="cat-select-wrap" title="Difficulty used for Chart D display and Play/Queue actions">
      <span class="mono" style="font-size:12px;color:var(--ink-faint);">Diff</span>
      <select bind:value={playDifficulty} class="cat-select">
        {#each DIFFICULTIES as d}
          <option value={d}>{d}</option>
        {/each}
      </select>
    </label>

    <div class="cat-count-wrap">
      <span class="mono" style="font-size:12px;color:var(--ink-muted);">
        <strong style="color:var(--ink);">{filteredSongs.length}</strong> / {allCatalogSongs.length}
      </span>
      {#if hasActiveFilters}
        <button type="button" class="cat-reset-btn" onclick={clearFilters}>
          Reset
        </button>
      {/if}
    </div>
  </div>

  <!-- Row 2: Packs -->
  <div class="cat-filter-row">
    <span class="cat-row-label">Packs</span>
    <div class="cat-pill-wrap">
      {#each telemetry.packs as p (p.id)}
        {#if p.id !== 'custom' || customSongs.length > 0 || (telemetry.packCounts.custom || 0) > 0}
          {@const pm = PACK_STYLES[p.id] || PACK_STYLES.ghwt}
          {@const active = selectedPacks.has(p.id)}
          <button
            type="button"
            class="cat-pill"
            class:active={active}
            style:color={active ? pm.color : undefined}
            style:background={active ? pm.bg : undefined}
            style:border-color={active ? pm.border : undefined}
            onclick={() => togglePack(p.id)}
          >
            <span>{pm.icon}</span><span>{pm.label}</span>
          </button>
        {/if}
      {/each}
    </div>
  </div>

  <!-- Row 3: Tiers + Sort -->
  <div class="cat-filter-row cat-tier-sort-row">
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0;flex:1;">
      <span class="cat-row-label">Tiers</span>
      <div class="cat-pill-wrap">
        {#each availableTiers as t}
          <button
            type="button"
            class="cat-tier-pill"
            class:active={selectedTiers.has(t)}
            onclick={() => toggleTier(t)}
          >
            T{t}
          </button>
        {/each}
      </div>
    </div>

    <div class="seg-pills" role="radiogroup" aria-label="Sort order">
      {#each [['title', 'A–Z'], ['diff_asc', 'D ↑'], ['diff_desc', 'D ↓'], ['tier', 'Tier']] as [id, lbl]}
        <button
          type="button"
          class="seg-pill"
          class:active={sortBy === id}
          onclick={() => (sortBy = id)}
        >
          {lbl}
        </button>
      {/each}
    </div>
  </div>
</section>

<section class="section-box" style="padding:0;overflow:hidden;" aria-label="Song catalog results">
  {#if filteredSongs.length === 0}
    <div style="padding:36px 20px;text-align:center;">
      <p style="margin:0;font-size:14px;color:var(--ink);font-weight:600;">No songs match your current filters</p>
      <p class="mono" style="margin:6px 0 14px;font-size:12px;color:var(--ink-muted);">
        Try clearing a pack, tier, or search term.
      </p>
      {#if hasActiveFilters}
        <button type="button" class="drawer-primary-btn" onclick={clearFilters}>
          Clear All Filters
        </button>
      {/if}
    </div>
  {:else}
    <div style="overflow-x:auto;">
      <table class="pl-table cat-table">
        <thead>
          <tr>
            <th>Song</th>
            <th>Pack</th>
            <th>Tier</th>
            <th>Chart D ({playDifficulty})</th>
            <th>Personal Best</th>
            <th style="text-align:right;">Actions</th>
          </tr>
        </thead>
        <tbody>
          {#each filteredSongs as s (`${s.pack || 'ghwt'}:${s.key || s.title}`)}
            {@const pm = telemetry.getPackMeta(s)}
            {@const pb = telemetry.personalBestMap[s.title.toLowerCase()]}
            {@const dVal = s.emhx?.[playDifficulty]?.D ?? s.difficulty}
            {@const isPlayingRow = telemetry.client?.status === 'playing' && normSongName(telemetry.client?.title) === normSongName(s.title)}
            <tr>
              <td>
                <div class="cat-song-title">{s.title}</div>
                {#if s.artist}
                  <div class="cat-song-artist">{s.artist}</div>
                {/if}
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
              <td class="mono" style="font-size:12px;color:var(--ink-muted);">
                {s.tier != null ? `T${s.tier}` : '—'}
              </td>
              <td class="mono" style="font-size:12px;color:var(--ink);font-weight:600;">
                {dVal != null ? Number(dVal).toFixed(2) : '—'}
              </td>
              <td>
                {#if pb}
                  <span class="mono" style="font-size:12px;color:var(--green);">
                    {pb.diff} · {pb.outcome}{pb.acc ? ` · ${pb.acc}%` : ''}
                  </span>
                {:else}
                  <span class="mono" style="font-size:12px;color:var(--ink-faint);">—</span>
                {/if}
              </td>
              <td style="white-space:nowrap;text-align:right;">
                <div style="display:inline-flex;gap:6px;align-items:center;">
                  <button
                    type="button"
                    class="queue-btn cat-play-btn"
                    disabled={!telemetry.client?.online || telemetry.client?.status === 'booting' || telemetry.client?.status === 'playing' || telemetry.remotePlay.status === 'sending' || telemetry.remotePlay.status === 'queued' || telemetry.remotePlay.status === 'launching'}
                    title={!telemetry.client?.online
                      ? 'Launch GHWT:DE to play remotely'
                      : telemetry.client?.status === 'booting'
                        ? 'Press Start on your guitar to reach Main Menu first'
                        : telemetry.client?.status === 'playing'
                          ? 'Finish or exit current song first'
                          : `Launch "${s.title}" on ${playDifficulty} in GHWT:DE`}
                    onclick={() => telemetry.playOnClient(s, playDifficulty, 'guitar')}
                  >
                    {#if isPlayingRow}
                      Playing...
                    {:else if telemetry.remotePlay.status === 'launching' && normSongName(telemetry.remotePlay.title) === normSongName(s.title)}
                      Launching...
                    {:else if (telemetry.remotePlay.status === 'sending' || telemetry.remotePlay.status === 'queued') && normSongName(telemetry.remotePlay.title) === normSongName(s.title)}
                      Sending...
                    {:else}
                      Play
                    {/if}
                  </button>
                  <button
                    type="button"
                    class="queue-btn"
                    title="Set as Up Next target"
                    onclick={() => queueSong(s)}
                  >
                    Queue
                  </button>
                </div>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>
