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

  // Single-Style Viewer State
  let curTab = "styles";
  let curShot = "01"; // '01' | '12b'
  let curMediaMode = "video"; // 'video' | 'kfA' | 'kfB'
  let curStyleIdx = 0; // index into DATA.styles (0..12), shows ONE video at a time
  let useIrlIntro = true; // default true on styles with s01Direct (e.g. #6 Carved Koa Relief)
  let curEditionId = "en";
  let curMatrixFrame = "kf01a";
  let dialogTargetFrame = null;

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
    const singleVid = document.getElementById("singleStyleVideo");
    if (tabId !== "styles") {
      if (singleVid) singleVid.pause();
    } else {
      if (mainFilm) mainFilm.pause();
      if (curMediaMode === "video" && singleVid) {
        singleVid.play().catch(() => {});
      }
    }
    if (tabId === "ballot") {
      renderLeaderboard();
    }
  }

  // --- TAB 1: SINGLE-VIDEO 13-STYLE VIEWER ---
  function currentStyle() {
    return DATA.styles[curStyleIdx] || DATA.styles[0];
  }

  function currentKeyframeForStyle(s) {
    if (curShot === "12b") return s.kf12b;
    if (curMediaMode === "kfB") return s.kf01b;
    if (useIrlIntro && s.kf01Irl) return s.kf01Irl;
    return s.kf01a;
  }

  function buildStyleRoster() {
    const ul = document.getElementById("styleRosterList");
    ul.innerHTML = "";

    DATA.styles.forEach((s, idx) => {
      const li = document.createElement("li");
      li.className = "style-roster-item";

      let cohortLabel = "Reference";
      if (s.authorSeedRank) cohortLabel = "Baseline #" + s.authorSeedRank;
      else if (s.cohort === "new6") cohortLabel = "New Study";

      li.innerHTML = `
        <button type="button" role="option" class="style-roster-btn" id="roster-btn-${s.id}" data-style-idx="${idx}" aria-selected="${idx === curStyleIdx ? "true" : "false"}">
          <span class="roster-main">
            <span class="roster-name"><span class="num">${idx + 1}.</span> ${escapeHtml(s.title)}</span>
            <span class="roster-meta">${escapeHtml(cohortLabel)} · ${escapeHtml(s.shortName)}</span>
          </span>
          <span class="roster-badges" id="roster-badges-${s.id}"></span>
        </button>
      `;
      ul.appendChild(li);
    });

    ul.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-style-idx]");
      if (!btn) return;
      selectSingleStyle(Number(btn.dataset.styleIdx), false);
    });

    // Wire stage rank buttons & auto-saved style note input
    document.querySelectorAll("[data-stage-rank]").forEach((btn) => {
      btn.addEventListener("click", () => {
        assignStyleRank(currentStyle().id, Number(btn.dataset.stageRank));
      });
    });

    const noteInp = document.getElementById("inpStageStyleNote");
    noteInp.addEventListener("input", () => {
      const s = currentStyle();
      activeBallot.styleNotes[s.id] = noteInp.value;
      saveOwnBallot();
    });
  }

  function selectSingleStyle(newIdx, preservePlayState) {
    const total = DATA.styles.length;
    curStyleIdx = ((newIdx % total) + total) % total;
    renderSingleStage(preservePlayState);
  }

  function renderSingleStage(preservePlayState) {
    const s = currentStyle();
    const vid = document.getElementById("singleStyleVideo");
    const img = document.getElementById("singleStyleImg");

    document.getElementById("stageIndexLabel").textContent =
      "Style " + (curStyleIdx + 1) + " of " + DATA.styles.length;

    const pill = document.getElementById("stageCohortPill");
    if (s.authorSeedRank) {
      pill.className = "tag-pill seed";
      pill.textContent = "Baseline #" + s.authorSeedRank;
    } else if (s.cohort === "new6") {
      pill.className = "tag-pill new6";
      pill.textContent = "New Craft Study";
    } else {
      pill.className = "tag-pill";
      pill.textContent = "Preserved Reference";
    }

    document.getElementById("stageStyleTitle").textContent = s.title;
    document.getElementById("stageStyleMedium").textContent = s.medium;
    document.getElementById("stageStyleStrength").textContent = s.strength;
    document.getElementById("lblStageStyleNote").textContent =
      "Optional Note on " + s.shortName + " (saves automatically to your ballot)";

    const noteInp = document.getElementById("inpStageStyleNote");
    if (document.activeElement !== noteInp) {
      noteInp.value = (activeBallot.styleNotes && activeBallot.styleNotes[s.id]) || "";
    }

    document.getElementById("btnModeKfB").hidden = curShot === "12b";

    const hasIrlOption = Boolean(s.s01Direct) && curShot === "01";
    const irlGroup = document.getElementById("irlIntroToggleGroup");
    if (irlGroup) {
      irlGroup.hidden = !hasIrlOption;
      document.getElementById("btnKoaWithIrl").classList.toggle("btn-active", useIrlIntro);
      document.getElementById("btnKoaDirectOnly").classList.toggle("btn-active", !useIrlIntro);
    }

    const s01Chosen = (hasIrlOption && !useIrlIntro) ? s.s01Direct : s.s01;
    const wantVideoSrc = curShot === "01" ? s01Chosen : s.s12;
    const wantImgSrc = currentKeyframeForStyle(s);

    if (curMediaMode === "video") {
      img.hidden = true;
      vid.hidden = false;
      const prevTime = preservePlayState ? (vid.currentTime || 0) : 0;
      const wasPaused = preservePlayState ? vid.paused : false;
      const wasMuted = vid.muted;
      if (vid.getAttribute("src") !== wantVideoSrc) {
        vid.setAttribute("src", wantVideoSrc);
        vid.muted = wasMuted;
        const restoreTime = () => {
          if (prevTime > 0 && vid.duration && prevTime < vid.duration) {
            vid.currentTime = prevTime;
          }
          if (!wasPaused && curTab === "styles") {
            vid.play().catch(() => {});
          }
        };
        vid.addEventListener("loadedmetadata", restoreTime, { once: true });
      } else if (!wasPaused && curTab === "styles") {
        vid.play().catch(() => {});
      }
    } else {
      vid.pause();
      vid.hidden = true;
      img.hidden = false;
      img.src = wantImgSrc;
      img.alt = s.title + " keyframe";
    }

    // Highlight active roster row
    DATA.styles.forEach((st, idx) => {
      const btn = document.getElementById("roster-btn-" + st.id);
      if (btn) btn.setAttribute("aria-selected", idx === curStyleIdx ? "true" : "false");
    });

    updateStageRankButtons();
  }

  function updateStageRankButtons() {
    const b = activeBallot;
    const cur = currentStyle();
    document.getElementById("btnStageRank1").classList.toggle("active-r1", b.rank1 === cur.id);
    document.getElementById("btnStageRank2").classList.toggle("active-r2", b.rank2 === cur.id);
    document.getElementById("btnStageRank3").classList.toggle("active-r3", b.rank3 === cur.id);

    DATA.styles.forEach((s) => {
      const badgeWrap = document.getElementById("roster-badges-" + s.id);
      if (!badgeWrap) return;
      const parts = [];
      if (b.styleNotes && b.styleNotes[s.id] && b.styleNotes[s.id].trim()) {
        parts.push('<span class="tag-pill">Note</span>');
      }
      if (b.rank1 === s.id) parts.push('<span class="rank-pill r1">1st</span>');
      else if (b.rank2 === s.id) parts.push('<span class="rank-pill r2">2nd</span>');
      else if (b.rank3 === s.id) parts.push('<span class="rank-pill r3">3rd</span>');
      badgeWrap.innerHTML = parts.join("");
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

  function setComparisonShot(shotKey) {
    curShot = shotKey;
    if (curShot === "12b" && curMediaMode === "kfB") {
      curMediaMode = "kfA";
      updateMediaModeButtons();
    }
    document.getElementById("btnShot01").classList.toggle("btn-active", shotKey === "01");
    document.getElementById("btnShot12").classList.toggle("btn-active", shotKey === "12b");
    renderSingleStage(false);
  }

  function updateMediaModeButtons() {
    document.getElementById("btnModeVideo").classList.toggle("btn-active", curMediaMode === "video");
    document.getElementById("btnModeKfA").classList.toggle("btn-active", curMediaMode === "kfA");
    document.getElementById("btnModeKfB").classList.toggle("btn-active", curMediaMode === "kfB");
    document.getElementById("btnModeKfA").textContent = curShot === "12b" ? "Still Keyframe (12B)" : "Still Keyframe (01A)";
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

    // Update single-stage rank buttons, roster badges & note box
    updateStageRankButtons();
    const cur = currentStyle();
    const stageNoteInp = document.getElementById("inpStageStyleNote");
    if (stageNoteInp && document.activeElement !== stageNoteInp) {
      stageNoteInp.value = (b.styleNotes && b.styleNotes[cur.id]) || "";
    }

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
        sub: "13 Visual Styles",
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
    if (h.startsWith("#style=")) {
      const params = new URLSearchParams(h.slice(1));
      const target = (params.get("style") || "").trim().toLowerCase();
      const shotParam = (params.get("shot") || "").trim().toLowerCase();
      if (shotParam === "12b" || shotParam === "01") {
        curShot = shotParam;
        document.getElementById("btnShot01").classList.toggle("btn-active", curShot === "01");
        document.getElementById("btnShot12").classList.toggle("btn-active", curShot === "12b");
      }
      let foundIdx = DATA.styles.findIndex((s) => s.id.toLowerCase() === target);
      if (foundIdx < 0 && /^\d+$/.test(target)) {
        const oneBased = Number(target) - 1;
        if (oneBased >= 0 && oneBased < DATA.styles.length) foundIdx = oneBased;
      }
      if (foundIdx >= 0) {
        curStyleIdx = foundIdx;
        useIrlIntro = params.get("intro") !== "direct";
        switchTab("styles");
        renderSingleStage(false);
      }
      return;
    }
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
    buildStyleRoster();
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

    // Wire Single-Video Style Viewer Controls
    document.getElementById("btnShot01").addEventListener("click", () => setComparisonShot("01"));
    document.getElementById("btnShot12").addEventListener("click", () => setComparisonShot("12b"));
    document.getElementById("btnPrevStyle").addEventListener("click", () => selectSingleStyle(curStyleIdx - 1, false));
    document.getElementById("btnNextStyle").addEventListener("click", () => selectSingleStyle(curStyleIdx + 1, false));

    document.getElementById("btnKoaWithIrl").addEventListener("click", () => {
      useIrlIntro = true;
      renderSingleStage(false);
    });
    document.getElementById("btnKoaDirectOnly").addEventListener("click", () => {
      useIrlIntro = false;
      renderSingleStage(false);
    });

    document.getElementById("btnCopyThisStyleLink").addEventListener("click", async () => {
      const s = currentStyle();
      const shotPart = curShot === "12b" ? "&shot=12b" : "";
      const url = window.location.origin + window.location.pathname + "#style=" + s.id + shotPart;
      history.replaceState(null, "", "#style=" + s.id + shotPart);
      await navigator.clipboard.writeText(url);
      showToast("Copied direct link to #" + (curStyleIdx + 1) + " " + s.shortName + "!");
    });

    window.addEventListener("hashchange", checkHashSharedBallot);

    // Left/Right arrow stepping when viewing Tab 1 outside form fields/tabs
    document.addEventListener("keydown", (e) => {
      if (curTab !== "styles") return;
      const tag = (document.activeElement && document.activeElement.tagName) || "";
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "VIDEO") return;
      if (document.activeElement && document.activeElement.classList.contains("tab-btn")) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        selectSingleStyle(curStyleIdx - 1, false);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        selectSingleStyle(curStyleIdx + 1, false);
      }
    });

    document.getElementById("btnModeVideo").addEventListener("click", () => {
      curMediaMode = "video";
      updateMediaModeButtons();
      renderSingleStage(false);
    });
    document.getElementById("btnModeKfA").addEventListener("click", () => {
      curMediaMode = "kfA";
      updateMediaModeButtons();
      renderSingleStage(false);
    });
    document.getElementById("btnModeKfB").addEventListener("click", () => {
      curMediaMode = "kfB";
      updateMediaModeButtons();
      renderSingleStage(false);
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
    renderSingleStage(false);
    checkHashSharedBallot();
    fetchRemoteAggregate();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
