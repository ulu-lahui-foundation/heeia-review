(function () {
  "use strict";

  const CFG = window.HEEIA_REVIEW_CONFIG || {};
  const DATA = window.HEEIA_DATA;
  const STORAGE_KEY = "heeia_review_ballot_v1";
  const ROLLUP_KEY = "heeia_review_rollup_v1";
  const WEBHOOK_OVERRIDE_KEY = "heeia_webhook_override_v1";

  const STYLES_BY_ID = Object.fromEntries(DATA.styles.map((s) => [s.id, s]));

  function defaultBallot() {
    return {
      ballotId: "b-" + Math.random().toString(36).slice(2, 10),
      reviewerName: "",
      reviewerRole: "Community Member",
      affiliation: "",
      rank1: "",
      rank2: "",
      rank3: "",
      scopePreference: "Render the entire 2:47 film in my #1 style",
      overallReflection: "",
      styleNotes: {},
      notes: []
    };
  }

  let ownBallot = loadStoredBallot();
  let viewingShared = null; // non-null when inspecting a #review=... URL
  let activeBallot = ownBallot;
  let importedRollup = loadStoredRollup();
  let remoteAggregate = null;

  // Comparison Lab State
  let curTab = "styles";
  let curShot = "01"; // '01' | '12b'
  let curMediaMode = "video"; // 'video' | 'kfA' | 'kfB'
  let curPreset = "featured9";
  let soloStyleId = null;
  let abLeftId = "papercut";
  let abRightId = "sand";
  let audioStyleId = "papercut";
  let globalPaused = false;
  let curEditionId = "en";
  let curMatrixFrame = "kf01a";
  let dialogTargetFrame = null;

  const videoEls = {};
  const imgEls = {};

  function loadStoredBallot() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return Object.assign(defaultBallot(), JSON.parse(raw));
    } catch (_) {}
    return defaultBallot();
  }

  function saveOwnBallot() {
    if (viewingShared) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(ownBallot));
    } catch (_) {}
    refreshBallotUI();
  }

  function loadStoredRollup() {
    try {
      const raw = localStorage.getItem(ROLLUP_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return [];
  }

  function saveRollup() {
    try {
      localStorage.setItem(ROLLUP_KEY, JSON.stringify(importedRollup));
    } catch (_) {}
    renderLeaderboard();
  }

  function getActiveWebhookUrl() {
    try {
      const ov = localStorage.getItem(WEBHOOK_OVERRIDE_KEY);
      if (ov && ov.trim()) return ov.trim();
    } catch (_) {}
    return (CFG.webhookUrl || "").trim();
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3400);
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return m + ":" + (rem < 10 ? "0" + rem : rem);
  }

  function encodeBallotToHash(b) {
    const compact = {
      i: b.ballotId,
      n: b.reviewerName,
      r: b.reviewerRole,
      a: b.affiliation,
      r1: b.rank1,
      r2: b.rank2,
      r3: b.rank3,
      sp: b.scopePreference,
      o: b.overallReflection,
      sn: b.styleNotes,
      nt: b.notes
    };
    const json = JSON.stringify(compact);
    const bytes = new TextEncoder().encode(json);
    let bin = "";
    bytes.forEach((byte) => { bin += String.fromCharCode(byte); });
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function decodeBallotFromHash(str) {
    const b64 = str.replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64 + "===".slice((b64.length + 3) % 4);
    const bin = atob(pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const c = JSON.parse(new TextDecoder().decode(bytes));
    return {
      ballotId: c.i || ("shared-" + Date.now()),
      reviewerName: c.n || "Shared Reviewer",
      reviewerRole: c.r || "Community Member",
      affiliation: c.a || "",
      rank1: c.r1 || "",
      rank2: c.r2 || "",
      rank3: c.r3 || "",
      scopePreference: c.sp || "",
      overallReflection: c.o || "",
      styleNotes: c.sn || {},
      notes: Array.isArray(c.nt) ? c.nt : []
    };
  }

  // --- TAB NAVIGATION ---
  function switchTab(tabId) {
    curTab = tabId;
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      const active = btn.dataset.tab === tabId;
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      panel.hidden = panel.id !== "panel-" + tabId;
    });

    // Pause inactive media so audio/CPU never collide
    const mainFilm = document.getElementById("mainFilmPlayer");
    if (tabId !== "styles") {
      Object.values(videoEls).forEach((v) => v.pause());
    } else {
      if (mainFilm) mainFilm.pause();
      refreshStyleGridVisibility();
    }
    if (tabId === "ballot") {
      renderLeaderboard();
    }
  }

  // --- TAB 1: 13-STYLE COMPARISON STUDIO ---
  function visibleStyleIds() {
    if (soloStyleId) return [soloStyleId];
    if (curPreset === "ab") return [abLeftId, abRightId];
    if (curPreset === "top3") return DATA.styles.filter((s) => s.cohort === "top3").map((s) => s.id);
    if (curPreset === "new6") return DATA.styles.filter((s) => s.cohort === "new6").map((s) => s.id);
    if (curPreset === "featured9") return DATA.styles.filter((s) => s.cohort === "top3" || s.cohort === "new6").map((s) => s.id);
    if (curPreset === "physical") return DATA.styles.filter((s) => s.family === "physical").map((s) => s.id);
    if (curPreset === "graphic") return DATA.styles.filter((s) => s.family === "graphic").map((s) => s.id);
    return DATA.styles.map((s) => s.id);
  }

  function currentKeyframeForStyle(s) {
    if (curShot === "12b") return s.kf12b;
    return curMediaMode === "kfB" ? s.kf01b : s.kf01a;
  }

  function buildStyleTiles() {
    const grid = document.getElementById("styleGrid");
    grid.innerHTML = "";

    const selLeft = document.getElementById("selAbLeft");
    const selRight = document.getElementById("selAbRight");
    selLeft.innerHTML = "";
    selRight.innerHTML = "";

    DATA.styles.forEach((s) => {
      const optL = new Option(s.title, s.id, false, s.id === abLeftId);
      const optR = new Option(s.title, s.id, false, s.id === abRightId);
      selLeft.add(optL);
      selRight.add(optR);

      const art = document.createElement("article");
      art.className = "style-tile";
      art.id = "tile-" + s.id;

      let pillClass = "tag-pill";
      let pillText = "Preserved Reference";
      if (s.authorSeedRank) {
        pillClass = "tag-pill seed";
        pillText = "Baseline #" + s.authorSeedRank;
      } else if (s.cohort === "new6") {
        pillClass = "tag-pill new6";
        pillText = "New Craft Study";
      }

      art.innerHTML = `
        <div class="tile-header">
          <div>
            <h3 class="tile-title">${s.title}</h3>
            <div class="tile-sub">${s.medium}</div>
          </div>
          <span class="${pillClass}">${pillText}</span>
        </div>
        <div class="tile-media">
          <video id="vid-${s.id}" src="${s.s01}" loop muted playsinline preload="metadata" controls></video>
          <img id="img-${s.id}" src="${s.kf01a}" alt="${s.title} keyframe" loading="lazy" hidden />
        </div>
        <div class="tile-body">
          <p class="tile-strength">${s.strength}</p>
          <div class="vote-strip">
            <div class="rank-btns" role="group" aria-label="Rank ${s.shortName}">
              <button type="button" class="rank-btn" data-rank="1" data-style="${s.id}">1st Choice</button>
              <button type="button" class="rank-btn" data-rank="2" data-style="${s.id}">2nd</button>
              <button type="button" class="rank-btn" data-rank="3" data-style="${s.id}">3rd</button>
            </div>
            <div class="btn-cluster">
              <button type="button" class="btn btn-sm" data-audio="${s.id}" title="Listen to audio on this tile">Audio</button>
              <button type="button" class="btn btn-sm" data-note-toggle="${s.id}">Note</button>
              <button type="button" class="btn btn-sm" data-solo="${s.id}">Solo</button>
            </div>
          </div>
          <div class="tile-note-box" id="notebox-${s.id}" hidden>
            <input type="text" id="noteinp-${s.id}" placeholder="Note on ${s.shortName} (saved automatically)..." />
          </div>
        </div>
      `;

      grid.appendChild(art);
      videoEls[s.id] = art.querySelector("video");
      imgEls[s.id] = art.querySelector("img");

      const noteInp = art.querySelector("#noteinp-" + s.id);
      noteInp.value = activeBallot.styleNotes[s.id] || "";
      if (noteInp.value) art.querySelector("#notebox-" + s.id).hidden = false;
      noteInp.addEventListener("input", () => {
        activeBallot.styleNotes[s.id] = noteInp.value;
        saveOwnBallot();
      });
    });

    grid.addEventListener("click", (e) => {
      const rankBtn = e.target.closest("[data-rank]");
      if (rankBtn) {
        assignStyleRank(rankBtn.dataset.style, Number(rankBtn.dataset.rank));
        return;
      }
      const soloBtn = e.target.closest("[data-solo]");
      if (soloBtn) {
        const sid = soloBtn.dataset.solo;
        soloStyleId = soloStyleId === sid ? null : sid;
        refreshStyleGridVisibility();
        return;
      }
      const audioBtn = e.target.closest("[data-audio]");
      if (audioBtn) {
        audioStyleId = audioBtn.dataset.audio;
        refreshStyleGridVisibility();
        showToast("Audio active on " + STYLES_BY_ID[audioStyleId].shortName);
        return;
      }
      const noteToggle = e.target.closest("[data-note-toggle]");
      if (noteToggle) {
        const sid = noteToggle.dataset.noteToggle;
        const box = document.getElementById("notebox-" + sid);
        box.hidden = !box.hidden;
        if (!box.hidden) document.getElementById("noteinp-" + sid).focus();
      }
    });

    selLeft.addEventListener("change", () => {
      abLeftId = selLeft.value;
      refreshStyleGridVisibility();
      restartSync();
    });
    selRight.addEventListener("change", () => {
      abRightId = selRight.value;
      refreshStyleGridVisibility();
      restartSync();
    });
  }

  function assignStyleRank(styleId, slot) {
    const key = "rank" + slot;
    if (activeBallot[key] === styleId) {
      activeBallot[key] = "";
    } else {
      ["rank1", "rank2", "rank3"].forEach((k) => {
        if (activeBallot[k] === styleId) activeBallot[k] = "";
      });
      activeBallot[key] = styleId;
    }
    saveOwnBallot();
  }

  function refreshStyleGridVisibility() {
    const grid = document.getElementById("styleGrid");
    const vis = new Set(visibleStyleIds());
    grid.classList.toggle("solo-mode", Boolean(soloStyleId));
    grid.classList.toggle("ab-mode", !soloStyleId && curPreset === "ab");
    document.getElementById("abPickerRow").hidden = Boolean(soloStyleId) || curPreset !== "ab";

    if (!vis.has(audioStyleId)) {
      audioStyleId = [...vis][0] || "papercut";
    }

    const refVid = videoEls[[...vis][0]];
    const refTime = refVid ? refVid.currentTime : 0;

    DATA.styles.forEach((s) => {
      const tile = document.getElementById("tile-" + s.id);
      const on = vis.has(s.id);
      tile.hidden = !on;

      const v = videoEls[s.id];
      const im = imgEls[s.id];
      const soloBtn = tile.querySelector("[data-solo]");
      const audioBtn = tile.querySelector("[data-audio]");
      soloBtn.classList.toggle("btn-active", soloStyleId === s.id);
      soloBtn.textContent = soloStyleId === s.id ? "Exit Solo" : "Solo";

      if (curMediaMode === "video") {
        v.hidden = false;
        im.hidden = true;
        if (on && curTab === "styles") {
          const isAudio = s.id === audioStyleId;
          v.muted = !isAudio;
          audioBtn.classList.toggle("btn-active", isAudio);
          if (v.paused && !globalPaused) {
            v.currentTime = refTime;
            v.play().catch(() => {});
          }
        } else {
          v.muted = true;
          v.pause();
          audioBtn.classList.remove("btn-active");
        }
      } else {
        v.pause();
        v.hidden = true;
        im.hidden = false;
        im.src = currentKeyframeForStyle(s);
      }
    });

    document.getElementById("btnModeKfB").hidden = curShot === "12b";
  }

  function setComparisonShot(shotKey) {
    curShot = shotKey;
    if (curShot === "12b" && curMediaMode === "kfB") {
      curMediaMode = "kfA";
      updateMediaModeButtons();
    }
    document.getElementById("btnShot01").classList.toggle("btn-active", shotKey === "01");
    document.getElementById("btnShot12").classList.toggle("btn-active", shotKey === "12b");

    const vis = new Set(visibleStyleIds());
    DATA.styles.forEach((s) => {
      const v = videoEls[s.id];
      v.src = shotKey === "01" ? s.s01 : s.s12;
      v.currentTime = 0;
      if (curMediaMode === "video" && vis.has(s.id) && !globalPaused && curTab === "styles") {
        v.play().catch(() => {});
      }
      imgEls[s.id].src = currentKeyframeForStyle(s);
    });
    refreshStyleGridVisibility();
  }

  function updateMediaModeButtons() {
    document.getElementById("btnModeVideo").classList.toggle("btn-active", curMediaMode === "video");
    document.getElementById("btnModeKfA").classList.toggle("btn-active", curMediaMode === "kfA");
    document.getElementById("btnModeKfB").classList.toggle("btn-active", curMediaMode === "kfB");
    document.getElementById("btnModeKfA").textContent = curShot === "12b" ? "Still Keyframe (12B)" : "Still Keyframe (01A)";
  }

  function restartSync() {
    globalPaused = false;
    document.getElementById("lblPlayPauseAll").textContent = "Pause All";
    const vis = new Set(visibleStyleIds());
    DATA.styles.forEach((s) => {
      const v = videoEls[s.id];
      v.currentTime = 0;
      if (curMediaMode === "video" && vis.has(s.id) && curTab === "styles") {
        v.play().catch(() => {});
      }
    });
  }

  function togglePlayPauseAll() {
    if (curMediaMode !== "video") return;
    const vis = visibleStyleIds();
    const ref = videoEls[vis[0]];
    const willPlay = ref ? ref.paused : true;
    globalPaused = !willPlay;
    document.getElementById("lblPlayPauseAll").textContent = willPlay ? "Pause All" : "Play All";
    const t = ref ? ref.currentTime : 0;
    vis.forEach((id) => {
      videoEls[id].currentTime = t;
      if (willPlay) videoEls[id].play().catch(() => {});
      else videoEls[id].pause();
    });
  }

  // --- TAB 2: FULL 2:47 BILINGUAL FILM & TIMECODED REVIEW ---
  function chapterAtTime(sec) {
    let found = DATA.chapters[0];
    for (const ch of DATA.chapters) {
      if (sec >= ch.startSec) found = ch;
    }
    return found;
  }

  function initFilmSection() {
    const edBar = document.getElementById("filmEditionBtns");
    const player = document.getElementById("mainFilmPlayer");
    const descEl = document.getElementById("filmEditionDesc");
    const vttWrap = document.getElementById("vttControls");
    const selVtt = document.getElementById("selVttTrack");

    function applyVttMode() {
      const tracks = player.textTracks;
      for (let i = 0; i < tracks.length; i++) {
        if (curEditionId !== "clean") {
          tracks[i].mode = "disabled";
        } else {
          const want = selVtt.value;
          tracks[i].mode = (want !== "off" && tracks[i].language === want) ? "showing" : "disabled";
        }
      }
    }

    DATA.filmEditions.forEach((ed) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn" + (ed.id === curEditionId ? " btn-active" : "");
      btn.textContent = ed.shortLabel;
      btn.addEventListener("click", () => {
        const t = player.currentTime || 0;
        const wasPaused = player.paused;
        curEditionId = ed.id;
        edBar.querySelectorAll("button").forEach((b) => b.classList.remove("btn-active"));
        btn.classList.add("btn-active");
        descEl.textContent = ed.note;
        vttWrap.hidden = ed.id !== "clean";
        player.src = ed.src;
        player.currentTime = t;
        applyVttMode();
        if (!wasPaused) player.play().catch(() => {});
      });
      edBar.appendChild(btn);
    });

    descEl.textContent = DATA.filmEditions[0].note;
    selVtt.addEventListener("change", applyVttMode);
    player.addEventListener("loadedmetadata", applyVttMode);

    let lockedTimeSec = 0;
    function updateLiveReadout() {
      const t = player.currentTime || 0;
      lockedTimeSec = Math.round(t * 10) / 10;
      const ch = chapterAtTime(t);
      document.getElementById("liveTimeBadge").textContent =
        formatTime(t) + " · Chapter " + ch.num + " · " + ch.zone;
      document.getElementById("activeCapEn").textContent = ch.titleEn + " — " + ch.captionEn;
      document.getElementById("activeCapHaw").textContent = ch.titleHaw + " — " + ch.captionHaw;
    }

    player.addEventListener("timeupdate", updateLiveReadout);

    document.getElementById("btnLockCurrentTime").addEventListener("click", () => {
      player.pause();
      updateLiveReadout();
      document.getElementById("txtNoteBody").focus();
      showToast("Paused at " + formatTime(player.currentTime) + " — ready for your note");
    });

    document.getElementById("timecodeNoteForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const txt = document.getElementById("txtNoteBody").value.trim();
      if (!txt) {
        showToast("Write an observation before saving the note.");
        return;
      }
      const sec = Math.round((player.currentTime || lockedTimeSec || 0) * 10) / 10;
      const ch = chapterAtTime(sec);
      const ed = DATA.filmEditions.find((x) => x.id === curEditionId);
      activeBallot.notes.push({
        id: "n-" + Date.now(),
        targetType: "film",
        editionOrStyle: ed ? ed.shortLabel : "Film",
        chapterOrFrame: "Ch " + ch.num + " · " + ch.zone,
        timecodeSeconds: sec,
        timecodeFormatted: formatTime(sec),
        category: document.getElementById("selNoteCategory").value,
        comment: txt
      });
      document.getElementById("txtNoteBody").value = "";
      saveOwnBallot();
      showToast("Saved note at " + formatTime(sec));
    });

    // Build 12-Chapter Watershed Scrubber Ledger
    const ledger = document.getElementById("chapterLedger");
    ledger.innerHTML = "";
    DATA.chapters.forEach((ch) => {
      const li = document.createElement("li");
      li.innerHTML = `
        <div class="chapter-row-main">
          <div class="chapter-title"><span class="num">${ch.num} · ${ch.timecode} (${ch.duration})</span> — ${ch.titleEn}</div>
          <div class="chapter-haw">${ch.titleHaw} — <em>${ch.captionHaw}</em></div>
          <div class="chapter-prompt">Review focus: ${ch.reviewPrompt}</div>
        </div>
        <div class="btn-cluster">
          <button type="button" class="btn btn-sm" data-seek="${ch.startSec}">Jump to ${ch.timecode}</button>
          <button type="button" class="btn btn-sm" data-review-ch="${ch.startSec}">Note on Ch ${ch.num}</button>
        </div>
      `;
      ledger.appendChild(li);
    });

    ledger.addEventListener("click", (e) => {
      const seekBtn = e.target.closest("[data-seek]");
      if (seekBtn) {
        player.currentTime = Number(seekBtn.dataset.seek);
        player.play().catch(() => {});
        player.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      const revBtn = e.target.closest("[data-review-ch]");
      if (revBtn) {
        player.currentTime = Number(revBtn.dataset.reviewCh);
        player.pause();
        updateLiveReadout();
        document.getElementById("txtNoteBody").focus();
        document.getElementById("txtNoteBody").scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
  }

  // --- TAB 3: STORYBOARD DECK & 13-STYLE MATRIX ---
  function initStoryboardsSection() {
    const fullEl = document.getElementById("storyboardFullContainer");
    const matEl = document.getElementById("storyboardMatrixContainer");
    const btnFull = document.getElementById("btnSbFull39");
    const btnMat = document.getElementById("btnSbMatrix13");
    const matFilter = document.getElementById("matrixShotFilter");

    fullEl.innerHTML = "";
    DATA.chapters.forEach((ch) => {
      const block = document.createElement("div");
      block.className = "sb-chapter-block";
      const cardsHtml = ch.frames.map((f) => `
        <div class="sb-frame">
          <img src="${f.img}" alt="${f.label}" loading="lazy" data-open-frame="${f.id}" data-open-label="${f.label}" data-open-img="${f.img}" />
          <div class="sb-frame-foot">
            <strong>${f.label}</strong>
            <button type="button" class="btn btn-sm" data-open-frame="${f.id}" data-open-label="${f.label}" data-open-img="${f.img}">Inspect &amp; Note</button>
          </div>
        </div>
      `).join("");

      block.innerHTML = `
        <h2>Chapter ${ch.num} (${ch.timecode}) · ${ch.titleEn}</h2>
        <p class="tile-strength" style="margin-bottom: 4px;"><em>${ch.titleHaw}:</em> ${ch.captionHaw}</p>
        <p class="tile-strength">Review prompt: ${ch.reviewPrompt}</p>
        <div class="sb-frames-grid">${cardsHtml}</div>
      `;
      fullEl.appendChild(block);
    });

    function renderMatrix() {
      const frameTitles = {
        kf01a: "Shot 01A (0:00) · Oʻahu in Sight across All 13 Visual Media",
        kf01b: "Shot 01B (0:05) · Canoe Plants & Voyager Hands across All 13 Visual Media",
        kf12b: "Shot 12B (2:36) · Mai Uka a i Kai Panorama across All 13 Visual Media"
      };
      const cards = DATA.styles.map((s) => {
        const imgPath = s[curMatrixFrame];
        const lbl = s.shortName + " · " + curMatrixFrame.replace("kf", "").toUpperCase();
        return `
          <div class="sb-frame">
            <img src="${imgPath}" alt="${lbl}" loading="lazy" data-open-frame="${lbl}" data-open-label="${s.title} (${curMatrixFrame.replace('kf','').toUpperCase()})" data-open-img="${imgPath}" />
            <div class="sb-frame-foot">
              <div>
                <strong>${s.title}</strong>
                <div class="tile-sub">${s.medium}</div>
              </div>
              <button type="button" class="btn btn-sm" data-open-frame="${lbl}" data-open-label="${s.title}" data-open-img="${imgPath}">Inspect</button>
            </div>
          </div>
        `;
      }).join("");
      matEl.innerHTML = `<h2>${frameTitles[curMatrixFrame]}</h2><div class="sb-frames-grid">${cards}</div>`;
    }
    renderMatrix();

    btnFull.addEventListener("click", () => {
      btnFull.classList.add("btn-active");
      btnMat.classList.remove("btn-active");
      fullEl.hidden = false;
      matEl.hidden = true;
      matFilter.hidden = true;
    });
    btnMat.addEventListener("click", () => {
      btnMat.classList.add("btn-active");
      btnFull.classList.remove("btn-active");
      fullEl.hidden = true;
      matEl.hidden = false;
      matFilter.hidden = false;
    });

    matFilter.querySelectorAll("[data-mframe]").forEach((b) => {
      b.addEventListener("click", () => {
        curMatrixFrame = b.dataset.mframe;
        matFilter.querySelectorAll("[data-mframe]").forEach((x) => x.classList.remove("btn-active"));
        b.classList.add("btn-active");
        renderMatrix();
      });
    });

    document.getElementById("panel-storyboards").addEventListener("click", (e) => {
      const trg = e.target.closest("[data-open-frame]");
      if (!trg) return;
      openFrameDialog(trg.dataset.openFrame, trg.dataset.openLabel, trg.dataset.openImg);
    });

    const dlg = document.getElementById("frameDialog");
    document.getElementById("btnCloseDialog").addEventListener("click", () => dlg.close());
    dlg.addEventListener("click", (e) => {
      if (e.target === dlg) dlg.close();
    });

    document.getElementById("dlgNoteForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const val = document.getElementById("inpDlgNote").value.trim();
      if (!val || !dialogTargetFrame) return;
      activeBallot.notes.push({
        id: "n-" + Date.now(),
        targetType: "storyboard",
        editionOrStyle: "Storyboard Plate",
        chapterOrFrame: dialogTargetFrame.label,
        timecodeSeconds: null,
        timecodeFormatted: dialogTargetFrame.code,
        category: "Storyboard / Visual Detail",
        comment: val
      });
      document.getElementById("inpDlgNote").value = "";
      saveOwnBallot();
      dlg.close();
      showToast("Pinned note on " + dialogTargetFrame.code);
    });
  }

  function openFrameDialog(code, label, imgSrc) {
    dialogTargetFrame = { code, label, imgSrc };
    document.getElementById("dlgFrameTitle").textContent = label;
    const im = document.getElementById("dlgFrameImg");
    im.src = imgSrc;
    im.alt = label;
    document.getElementById("frameDialog").showModal();
  }

  // --- TAB 4: BALLOT, EXPORTS, WEBHOOK & DOWNLOADS ---
  function populateBallotSelects() {
    ["selBallotRank1", "selBallotRank2", "selBallotRank3"].forEach((selId, idx) => {
      const sel = document.getElementById(selId);
      sel.innerHTML = `<option value="">— Select Choice #${idx + 1} —</option>`;
      DATA.styles.forEach((s) => {
        sel.add(new Option(s.title, s.id));
      });
      sel.addEventListener("change", () => {
        const val = sel.value;
        if (val) assignStyleRank(val, idx + 1);
        else {
          activeBallot["rank" + (idx + 1)] = "";
          saveOwnBallot();
        }
      });
    });

    const bindField = (id, prop) => {
      const el = document.getElementById(id);
      el.addEventListener("input", () => {
        activeBallot[prop] = el.value;
        saveOwnBallot();
      });
    };
    bindField("inpReviewerName", "reviewerName");
    bindField("selReviewerRole", "reviewerRole");
    bindField("inpAffiliation", "affiliation");
    bindField("selScopePref", "scopePreference");
    bindField("txtOverallReflection", "overallReflection");
  }

  function refreshBallotUI() {
    const b = activeBallot;

    // Update tile rank buttons & border state
    DATA.styles.forEach((s) => {
      const tile = document.getElementById("tile-" + s.id);
      if (!tile) return;
      tile.classList.toggle("ranked-1", b.rank1 === s.id);
      tile.classList.toggle("ranked-2", b.rank2 === s.id);
      tile.classList.toggle("ranked-3", b.rank3 === s.id);
      const b1 = tile.querySelector('[data-rank="1"]');
      const b2 = tile.querySelector('[data-rank="2"]');
      const b3 = tile.querySelector('[data-rank="3"]');
      b1.classList.toggle("active-r1", b.rank1 === s.id);
      b2.classList.toggle("active-r2", b.rank2 === s.id);
      b3.classList.toggle("active-r3", b.rank3 === s.id);
      const ni = document.getElementById("noteinp-" + s.id);
      if (ni && document.activeElement !== ni) ni.value = b.styleNotes[s.id] || "";
    });

    // Update Dock
    document.getElementById("dockR1").textContent = b.rank1 ? STYLES_BY_ID[b.rank1]?.shortName : "Unselected";
    document.getElementById("dockR2").textContent = b.rank2 ? STYLES_BY_ID[b.rank2]?.shortName : "Unselected";
    document.getElementById("dockR3").textContent = b.rank3 ? STYLES_BY_ID[b.rank3]?.shortName : "Unselected";

    const styleNoteEntries = Object.entries(b.styleNotes || {}).filter(([, v]) => v && v.trim());
    const totalNotes = b.notes.length + styleNoteEntries.length;
    document.getElementById("dockNotes").textContent = String(totalNotes);
    document.getElementById("navNotesBadge").textContent = totalNotes + (totalNotes === 1 ? " Note" : " Notes");

    // Sync Form Inputs
    const syncVal = (id, val) => {
      const el = document.getElementById(id);
      if (el && document.activeElement !== el) el.value = val || "";
    };
    syncVal("inpReviewerName", b.reviewerName);
    syncVal("selReviewerRole", b.reviewerRole || "Community Member");
    syncVal("inpAffiliation", b.affiliation);
    syncVal("selBallotRank1", b.rank1);
    syncVal("selBallotRank2", b.rank2);
    syncVal("selBallotRank3", b.rank3);
    syncVal("selScopePref", b.scopePreference);
    syncVal("txtOverallReflection", b.overallReflection);

    renderNotesLists(styleNoteEntries);
    renderLeaderboard();
  }

  function renderNotesLists(styleNoteEntries) {
    const filmUl = document.getElementById("filmNotesList");
    const allUl = document.getElementById("ballotAllNotesList");
    const filmNotes = activeBallot.notes.filter((n) => n.targetType === "film");
    document.getElementById("filmNotesCount").textContent = String(filmNotes.length);

    if (!filmNotes.length) {
      filmUl.innerHTML = `<li class="tile-strength">No timecoded notes saved yet. Pause at any moment and click Save Timecoded Note.</li>`;
    } else {
      filmUl.innerHTML = filmNotes.map((n) => `
        <li>
          <div style="flex: 1 1 220px;">
            <strong><span class="num">${n.timecodeFormatted}</span> · ${escapeHtml(n.category)}</strong>
            <div class="tile-sub">${escapeHtml(n.editionOrStyle)} · ${escapeHtml(n.chapterOrFrame)}</div>
            <div style="margin-top: 3px;">${escapeHtml(n.comment)}</div>
          </div>
          <div class="btn-cluster">
            <button type="button" class="btn btn-sm" data-jump-note="${n.timecodeSeconds}">Jump</button>
            <button type="button" class="btn btn-sm" data-del-note="${n.id}">Delete</button>
          </div>
        </li>
      `).join("");
    }

    const combined = [];
    styleNoteEntries.forEach(([sid, txt]) => {
      combined.push({
        kind: "style",
        sid,
        title: (STYLES_BY_ID[sid]?.title || sid) + " · Visual Style Note",
        sub: "13-Style Comparison Lab",
        comment: txt
      });
    });
    activeBallot.notes.forEach((n) => {
      combined.push({
        kind: "note",
        id: n.id,
        sec: n.timecodeSeconds,
        title: (n.timecodeFormatted ? n.timecodeFormatted + " · " : "") + n.category,
        sub: n.editionOrStyle + " · " + n.chapterOrFrame,
        comment: n.comment
      });
    });

    if (!combined.length) {
      allUl.innerHTML = `<li class="tile-strength">Any notes you add on visual styles, film timecodes, or storyboard frames appear here.</li>`;
    } else {
      allUl.innerHTML = combined.map((item) => `
        <li>
          <div style="flex: 1 1 320px;">
            <strong>${escapeHtml(item.title)}</strong>
            <div class="tile-sub">${escapeHtml(item.sub)}</div>
            <div style="margin-top: 3px;">${escapeHtml(item.comment)}</div>
          </div>
          <div class="btn-cluster">
            ${item.sec != null ? `<button type="button" class="btn btn-sm" data-jump-film-sec="${item.sec}">View in Film</button>` : ""}
            ${item.kind === "note" ? `<button type="button" class="btn btn-sm" data-del-note="${item.id}">Remove</button>` : ""}
          </div>
        </li>
      `).join("");
    }
  }

  function escapeHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function buildPlainTextBallotSummary(b) {
    const r1 = b.rank1 ? STYLES_BY_ID[b.rank1]?.title : "(none)";
    const r2 = b.rank2 ? STYLES_BY_ID[b.rank2]?.title : "(none)";
    const r3 = b.rank3 ? STYLES_BY_ID[b.rank3]?.title : "(none)";
    const lines = [
      "HEʻEIA — MAI UKA A I KAI · COMMUNITY & HAUMĀNA REVIEW BALLOT",
      "Reviewer: " + (b.reviewerName || "Anonymous") + " (" + (b.reviewerRole || "Community Member") + ")",
      b.affiliation ? "Affiliation: " + b.affiliation : null,
      "",
      "TOP-3 VISUAL STYLE RANKINGS:",
      "  1st Choice (3 pts): " + r1,
      "  2nd Choice (2 pts): " + r2,
      "  3rd Choice (1 pt):  " + r3,
      "  Full-Film Scope:    " + (b.scopePreference || ""),
      ""
    ].filter((x) => x !== null);

    if (b.overallReflection && b.overallReflection.trim()) {
      lines.push("OVERALL REFLECTION:", b.overallReflection.trim(), "");
    }

    const sNotes = Object.entries(b.styleNotes || {}).filter(([, v]) => v && v.trim());
    if (sNotes.length) {
      lines.push("STYLE-SPECIFIC NOTES:");
      sNotes.forEach(([sid, v]) => {
        lines.push("  - " + (STYLES_BY_ID[sid]?.shortName || sid) + ": " + v.trim());
      });
      lines.push("");
    }

    if (b.notes.length) {
      lines.push("TIMECODED FILM & STORYBOARD NOTES (" + b.notes.length + "):");
      b.notes.forEach((n) => {
        lines.push("  - [" + (n.timecodeFormatted || n.chapterOrFrame) + " | " + n.category + " | " + n.editionOrStyle + "] " + n.comment);
      });
      lines.push("");
    }

    const shareLink = window.location.origin + window.location.pathname + "#review=" + encodeBallotToHash(b);
    lines.push("Interactive Shareable Ballot Link:", shareLink);
    return lines.join("\n");
  }

  function ballotsToCsv(ballotArray) {
    const headers = [
      "Ballot_ID", "Reviewer_Name", "Role", "Affiliation",
      "Rank_1_Style", "Rank_2_Style", "Rank_3_Style",
      "Scope_Preference", "Overall_Reflection", "Style_Notes", "Timecoded_Notes"
    ];
    const esc = (v) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
    const rows = [headers.join(",")];
    ballotArray.forEach((b) => {
      const sn = Object.entries(b.styleNotes || {})
        .filter(([, v]) => v && v.trim())
        .map(([k, v]) => (STYLES_BY_ID[k]?.shortName || k) + ": " + v.trim())
        .join(" | ");
      const tn = (b.notes || [])
        .map((n) => "[" + (n.timecodeFormatted || "") + " " + n.category + "] " + n.comment)
        .join(" | ");
      rows.push([
        b.ballotId,
        b.reviewerName || "Anonymous",
        b.reviewerRole || "",
        b.affiliation || "",
        STYLES_BY_ID[b.rank1]?.title || b.rank1 || "",
        STYLES_BY_ID[b.rank2]?.title || b.rank2 || "",
        STYLES_BY_ID[b.rank3]?.title || b.rank3 || "",
        b.scopePreference || "",
        b.overallReflection || "",
        sn,
        tn
      ].map(esc).join(","));
    });
    return "\uFEFF" + rows.join("\r\n");
  }

  function triggerDownload(filename, mime, content) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function submitToWebhook() {
    const webhook = getActiveWebhookUrl();
    const gform = CFG.googleForm && CFG.googleForm.actionUrl ? CFG.googleForm : null;
    const statusEl = document.getElementById("webhookStatusMsg");

    if (!webhook && !gform) {
      statusEl.textContent =
        "No Google Sheet webhook URL is configured yet — use 'Send 1-Click Email Ballot', 'Copy Shareable Ballot Link', or 'Download CSV', or paste a Google Apps Script URL under Organizer Tools.";
      showToast("Use Email, Shareable Link, or CSV — or connect a Google Sheet URL.");
      return;
    }

    const btn = document.getElementById("btnSubmitWebhook");
    btn.disabled = true;
    statusEl.textContent = "Submitting your review ballot to the shared sheet...";

    try {
      if (webhook) {
        const payload = Object.assign({}, activeBallot, {
          rank1Title: STYLES_BY_ID[activeBallot.rank1]?.title || "",
          rank2Title: STYLES_BY_ID[activeBallot.rank2]?.title || "",
          rank3Title: STYLES_BY_ID[activeBallot.rank3]?.title || ""
        });
        const res = await fetch(webhook, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify(payload)
        });
        let ok = res.ok;
        try {
          const j = await res.json();
          if (j && j.ok === false) ok = false;
        } catch (_) {}
        if (!ok) throw new Error("Webhook returned status " + res.status);
        statusEl.textContent = "Mahalo! Your review ballot and notes were recorded in the shared Google Sheet.";
        showToast("Submitted to shared Google Sheet!");
        fetchRemoteAggregate();
      } else if (gform) {
        const fd = new URLSearchParams();
        const e = gform.entries || {};
        if (e.reviewerName) fd.set(e.reviewerName, activeBallot.reviewerName);
        if (e.reviewerRole) fd.set(e.reviewerRole, activeBallot.reviewerRole);
        if (e.rank1) fd.set(e.rank1, STYLES_BY_ID[activeBallot.rank1]?.title || activeBallot.rank1);
        if (e.rank2) fd.set(e.rank2, STYLES_BY_ID[activeBallot.rank2]?.title || activeBallot.rank2);
        if (e.rank3) fd.set(e.rank3, STYLES_BY_ID[activeBallot.rank3]?.title || activeBallot.rank3);
        if (e.overallReflection) fd.set(e.overallReflection, activeBallot.overallReflection);
        if (e.notesJson) fd.set(e.notesJson, JSON.stringify(activeBallot.notes));
        await fetch(gform.actionUrl, { method: "POST", mode: "no-cors", body: fd });
        statusEl.textContent = "Mahalo! Your response was sent to the Google Form.";
        showToast("Submitted to Google Form!");
      }
    } catch (err) {
      statusEl.textContent =
        "Could not reach the webhook (" + err.message + "). Please click 'Copy Shareable Ballot Link' or 'Download CSV Ballot' so zero work is lost.";
      showToast("Webhook unreachable — copy your Ballot Link or CSV backup.");
    } finally {
      btn.disabled = false;
    }
  }

  async function fetchRemoteAggregate() {
    const webhook = getActiveWebhookUrl();
    if (!webhook) return;
    try {
      const res = await fetch(webhook, { method: "GET" });
      const data = await res.json();
      if (data && data.ok) {
        remoteAggregate = data;
        renderLeaderboard();
      }
    } catch (_) {}
  }

  function renderLeaderboard() {
    const ul = document.getElementById("leaderboardList");
    const scores = {};
    const firsts = {};
    DATA.styles.forEach((s) => {
      scores[s.id] = 0;
      firsts[s.id] = 0;
    });

    let ballotCount = 0;

    if (remoteAggregate && remoteAggregate.weightedScores) {
      ballotCount += Number(remoteAggregate.totalBallots || 0);
      Object.entries(remoteAggregate.weightedScores).forEach(([k, pts]) => {
        if (scores[k] != null) scores[k] += Number(pts);
      });
      Object.entries(remoteAggregate.firstPlaceCounts || {}).forEach(([k, cnt]) => {
        if (firsts[k] != null) firsts[k] += Number(cnt);
      });
    }

    // Include local imported rollup + current ballot preview
    const localPool = [...importedRollup];
    if (activeBallot.rank1 || activeBallot.rank2 || activeBallot.rank3) {
      if (!localPool.some((x) => x.ballotId === activeBallot.ballotId)) {
        localPool.push(activeBallot);
      }
    }
    ballotCount += localPool.length;

    localPool.forEach((b) => {
      if (b.rank1 && scores[b.rank1] != null) { scores[b.rank1] += 3; firsts[b.rank1] += 1; }
      if (b.rank2 && scores[b.rank2] != null) scores[b.rank2] += 2;
      if (b.rank3 && scores[b.rank3] != null) scores[b.rank3] += 1;
    });

    const ranked = DATA.styles
      .map((s) => ({ style: s, pts: scores[s.id], firsts: firsts[s.id] }))
      .filter((x) => x.pts > 0)
      .sort((a, b) => b.pts - a.pts || b.firsts - a.firsts);

    if (!ranked.length) {
      ul.innerHTML = `<li class="tile-strength">Cast your 1st, 2nd, and 3rd choices (or merge student ballot links below) to populate the live weighted leaderboard.</li>`;
      return;
    }

    const maxPts = Math.max(1, ranked[0].pts);
    ul.innerHTML = ranked.map((row) => {
      const pct = Math.round((row.pts / maxPts) * 100);
      return `
        <li>
          <div style="width: 100%;">
            <div style="display:flex; justify-content:space-between; gap:8px;">
              <strong>${row.style.title}</strong>
              <span class="num"><strong>${row.pts} pts</strong> (${row.firsts} first-place)</span>
            </div>
            <div class="tally-bar-track"><div class="tally-bar-fill" style="width:${pct}%"></div></div>
          </div>
        </li>
      `;
    }).join("");
  }

  function initDownloadsAndActions() {
    const dlUl = document.getElementById("downloadsLedger");
    const base = (CFG.releaseBaseUrl || "").replace(/\/$/, "");
    dlUl.innerHTML = DATA.downloads.map((d) => {
      const href = d.source === "local" ? d.file : (base + "/" + d.file);
      return `
        <li>
          <div>
            <strong>${escapeHtml(d.title)}</strong>
            <div class="tile-sub num">${escapeHtml(d.meta)}</div>
          </div>
          <a class="btn btn-sm" href="${href}" download>
            <svg class="icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 3.5v9.5M6.5 9.5L10 13l3.5-3.5"/><path d="M4 15.5h12"/></svg>
            Download
          </a>
        </li>
      `;
    }).join("");

    // Webhook label state
    const updateWebhookUi = () => {
      const wh = getActiveWebhookUrl();
      document.getElementById("inpWebhookOverride").value = wh;
      document.getElementById("lblSubmitWebhook").textContent =
        wh ? "Submit to Connected Google Sheet" : "Submit to Shared Google Sheet (Setup URL)";
    };
    updateWebhookUi();

    document.getElementById("btnSubmitWebhook").addEventListener("click", submitToWebhook);

    document.getElementById("btnEmailBallot").addEventListener("click", () => {
      const to = CFG.organizerEmail || "";
      const who = activeBallot.reviewerName || "Community Reviewer";
      const subj = encodeURIComponent("Heʻeia Visual & Cultural Review Ballot — " + who);
      const body = encodeURIComponent(buildPlainTextBallotSummary(activeBallot));
      window.location.href = "mailto:" + to + "?subject=" + subj + "&body=" + body;
    });

    const copyShareBallotLink = async () => {
      const url = window.location.origin + window.location.pathname + "#review=" + encodeBallotToHash(activeBallot);
      await navigator.clipboard.writeText(url);
      showToast("Copied shareable ballot link — paste into email, chat, or SMS!");
    };
    document.getElementById("btnCopyBallotLink").addEventListener("click", copyShareBallotLink);
    document.getElementById("btnDockCopyLink").addEventListener("click", copyShareBallotLink);

    document.getElementById("btnCopyPageLink").addEventListener("click", async () => {
      const cleanUrl = window.location.origin + window.location.pathname;
      await navigator.clipboard.writeText(cleanUrl);
      showToast("Copied review portal link to clipboard!");
    });

    document.getElementById("btnDownloadCsv").addEventListener("click", () => {
      const slug = (activeBallot.reviewerName || "reviewer").toLowerCase().replace(/[^a-z0-9]+/g, "-");
      triggerDownload("heeia-ballot-" + slug + ".csv", "text/csv;charset=utf-8", ballotsToCsv([activeBallot]));
      showToast("Downloaded CSV ballot!");
    });

    document.getElementById("btnDownloadJson").addEventListener("click", () => {
      const slug = (activeBallot.reviewerName || "reviewer").toLowerCase().replace(/[^a-z0-9]+/g, "-");
      triggerDownload("heeia-ballot-" + slug + ".json", "application/json", JSON.stringify(activeBallot, null, 2));
      showToast("Downloaded JSON ballot!");
    });

    document.getElementById("btnMergeLinks").addEventListener("click", () => {
      const raw = document.getElementById("txtImportLinks").value;
      const matches = raw.match(/#review=([A-Za-z0-9_-]+)/g) || [];
      let added = 0;
      matches.forEach((m) => {
        try {
          const b = decodeBallotFromHash(m.replace("#review=", ""));
          const idx = importedRollup.findIndex((x) => x.ballotId === b.ballotId);
          if (idx >= 0) importedRollup[idx] = b;
          else importedRollup.push(b);
          added++;
        } catch (_) {}
      });
      document.getElementById("txtImportLinks").value = "";
      saveRollup();
      showToast(added ? "Merged " + added + " ballot link(s) into leaderboard!" : "No #review=... links found in pasted text.");
    });

    document.getElementById("inpImportJsonFiles").addEventListener("change", async (e) => {
      const files = [...(e.target.files || [])];
      let added = 0;
      for (const f of files) {
        try {
          const txt = await f.text();
          const parsed = JSON.parse(txt);
          const arr = Array.isArray(parsed) ? parsed : [parsed];
          arr.forEach((b) => {
            if (b && (b.rank1 || b.notes)) {
              const id = b.ballotId || ("imp-" + Math.random().toString(36).slice(2, 8));
              b.ballotId = id;
              const idx = importedRollup.findIndex((x) => x.ballotId === id);
              if (idx >= 0) importedRollup[idx] = b;
              else importedRollup.push(b);
              added++;
            }
          });
        } catch (_) {}
      }
      saveRollup();
      showToast("Imported " + added + " JSON ballot(s)!");
    });

    document.getElementById("btnExportMasterRollup").addEventListener("click", () => {
      const pool = [...importedRollup];
      if (!pool.some((x) => x.ballotId === activeBallot.ballotId)) pool.push(activeBallot);
      triggerDownload("heeia-community-master-rollup.csv", "text/csv;charset=utf-8", ballotsToCsv(pool));
      showToast("Exported combined master CSV (" + pool.length + " ballots)!");
    });

    document.getElementById("btnSaveWebhookOverride").addEventListener("click", () => {
      const val = document.getElementById("inpWebhookOverride").value.trim();
      try {
        if (val) localStorage.setItem(WEBHOOK_OVERRIDE_KEY, val);
        else localStorage.removeItem(WEBHOOK_OVERRIDE_KEY);
      } catch (_) {}
      updateWebhookUi();
      if (val) {
        fetchRemoteAggregate();
        showToast("Saved Google Sheet Web App URL!");
      } else {
        showToast("Cleared local webhook URL override.");
      }
    });

    document.getElementById("btnCopyAppsScript").addEventListener("click", async () => {
      try {
        const res = await fetch("google-apps-script/Code.gs");
        const code = await res.text();
        await navigator.clipboard.writeText(code);
        showToast("Copied Code.gs to clipboard — paste into Extensions -> Apps Script!");
      } catch (_) {
        showToast("Open google-apps-script/Code.gs in the repository to copy.");
      }
    });

    // Delegated Note Actions (Jump / Delete)
    document.addEventListener("click", (e) => {
      const del = e.target.closest("[data-del-note]");
      if (del) {
        const id = del.dataset.delNote;
        activeBallot.notes = activeBallot.notes.filter((n) => n.id !== id);
        saveOwnBallot();
        return;
      }
      const jump = e.target.closest("[data-jump-note]");
      if (jump) {
        const player = document.getElementById("mainFilmPlayer");
        player.currentTime = Number(jump.dataset.jumpNote);
        player.play().catch(() => {});
        return;
      }
      const jumpFromBallot = e.target.closest("[data-jump-film-sec]");
      if (jumpFromBallot) {
        switchTab("film");
        const player = document.getElementById("mainFilmPlayer");
        player.currentTime = Number(jumpFromBallot.dataset.jumpFilmSec);
        player.play().catch(() => {});
      }
    });
  }

  function checkHashSharedBallot() {
    const h = window.location.hash || "";
    if (!h.startsWith("#review=")) return;
    try {
      viewingShared = decodeBallotFromHash(h.slice("#review=".length));
      activeBallot = viewingShared;
      const banner = document.getElementById("sharedBallotBanner");
      const r1 = STYLES_BY_ID[viewingShared.rank1]?.shortName || "None";
      document.getElementById("sharedBallotSummary").textContent =
        "Viewing shared ballot from " + (viewingShared.reviewerName || "Reviewer") +
        " (" + viewingShared.reviewerRole + ") · 1st Choice: " + r1 +
        " · " + viewingShared.notes.length + " pinned note(s).";
      banner.hidden = false;
      refreshBallotUI();
      switchTab("ballot");
    } catch (_) {}
  }

  // --- BOOTSTRAP ---
  function init() {
    buildStyleTiles();
    initFilmSection();
    initStoryboardsSection();
    populateBallotSelects();
    initDownloadsAndActions();

    // Wire top tabs & keyboard navigation
    const tabBtns = [...document.querySelectorAll(".tab-btn")];
    tabBtns.forEach((btn, idx) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
      btn.addEventListener("keydown", (e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
          e.preventDefault();
          const next = tabBtns[(idx + (e.key === "ArrowRight" ? 1 : tabBtns.length - 1)) % tabBtns.length];
          next.focus();
          switchTab(next.dataset.tab);
        }
      });
    });

    document.getElementById("btnJumpSubmitTop").addEventListener("click", () => switchTab("ballot"));
    document.getElementById("btnDockOpenSubmit").addEventListener("click", () => switchTab("ballot"));

    // Wire Comparison Lab Controls
    document.getElementById("btnShot01").addEventListener("click", () => setComparisonShot("01"));
    document.getElementById("btnShot12").addEventListener("click", () => setComparisonShot("12b"));

    document.getElementById("btnModeVideo").addEventListener("click", () => {
      curMediaMode = "video";
      updateMediaModeButtons();
      refreshStyleGridVisibility();
    });
    document.getElementById("btnModeKfA").addEventListener("click", () => {
      curMediaMode = "kfA";
      updateMediaModeButtons();
      refreshStyleGridVisibility();
    });
    document.getElementById("btnModeKfB").addEventListener("click", () => {
      curMediaMode = "kfB";
      updateMediaModeButtons();
      refreshStyleGridVisibility();
    });

    document.getElementById("btnSyncRestart").addEventListener("click", restartSync);
    document.getElementById("btnPlayPauseAll").addEventListener("click", togglePlayPauseAll);

    document.querySelectorAll("[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        soloStyleId = null;
        curPreset = btn.dataset.preset;
        document.querySelectorAll("[data-preset]").forEach((b) => b.classList.remove("btn-active"));
        btn.classList.add("btn-active");
        refreshStyleGridVisibility();
      });
    });

    document.getElementById("btnImportSharedBallot").addEventListener("click", () => {
      if (!viewingShared) return;
      const idx = importedRollup.findIndex((x) => x.ballotId === viewingShared.ballotId);
      if (idx >= 0) importedRollup[idx] = viewingShared;
      else importedRollup.push(viewingShared);
      saveRollup();
      showToast("Added " + (viewingShared.reviewerName || "shared") + " ballot to Rollup Leaderboard!");
    });

    document.getElementById("btnExitSharedBallot").addEventListener("click", () => {
      viewingShared = null;
      activeBallot = ownBallot;
      history.replaceState(null, "", window.location.pathname);
      document.getElementById("sharedBallotBanner").hidden = true;
      refreshBallotUI();
    });

    refreshBallotUI();
    refreshStyleGridVisibility();
    checkHashSharedBallot();
    fetchRemoteAggregate();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
