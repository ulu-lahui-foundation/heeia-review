/**
 * Heʻeia — Mai Uka a i Kai · Live Community & Student Review Sheet Backend
 *
 * Setup (takes ~60 seconds):
 * 1. Create a new Google Sheet (e.g., "Heʻeia Visual & Cultural Review Responses").
 * 2. Click Extensions -> Apps Script, replace Code.gs with this file, and Save.
 * 3. Click Deploy -> New deployment -> Select type: Web app.
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 4. Copy the Web App URL (`https://script.google.com/macros/s/.../exec`) and paste it into
 *    `webhookUrl` inside `site-config.js` (or into the site's Organizer Webhook drawer).
 */

var BALLOTS_TAB = "Style_Ballots";
var NOTES_TAB = "Timecoded_Notes";

function ensureSheets_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var ballots = ss.getSheetByName(BALLOTS_TAB);
  if (!ballots) {
    ballots = ss.insertSheet(BALLOTS_TAB);
    ballots.appendRow([
      "Submitted_ISO",
      "Ballot_ID",
      "Reviewer_Name",
      "Reviewer_Role",
      "Affiliation",
      "Rank_1_Style",
      "Rank_2_Style",
      "Rank_3_Style",
      "Full_Film_Scope_Preference",
      "Overall_Reflection",
      "Notes_Count",
      "Style_Comments_JSON"
    ]);
    ballots.setFrozenRows(1);
  }
  var notes = ss.getSheetByName(NOTES_TAB);
  if (!notes) {
    notes = ss.insertSheet(NOTES_TAB);
    notes.appendRow([
      "Submitted_ISO",
      "Ballot_ID",
      "Reviewer_Name",
      "Reviewer_Role",
      "Target_Type",
      "Edition_or_Style",
      "Chapter_or_Frame",
      "Timecode_Formatted",
      "Timecode_Seconds",
      "Category",
      "Comment"
    ]);
    notes.setFrozenRows(1);
  }
  return { ballots: ballots, notes: notes };
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    var data = JSON.parse(raw);
    var tabs = ensureSheets_();
    var nowIso = new Date().toISOString();
    var ballotId = data.ballotId || ("b-" + Utilities.getUuid().slice(0, 8));

    tabs.ballots.appendRow([
      nowIso,
      ballotId,
      data.reviewerName || "Anonymous Reviewer",
      data.reviewerRole || "Community Member",
      data.affiliation || "",
      data.rank1 || "",
      data.rank2 || "",
      data.rank3 || "",
      data.scopePreference || "",
      data.overallReflection || "",
      (data.notes || []).length,
      JSON.stringify(data.styleNotes || {})
    ]);

    var notesList = data.notes || [];
    for (var i = 0; i < notesList.length; i++) {
      var n = notesList[i];
      tabs.notes.appendRow([
        nowIso,
        ballotId,
        data.reviewerName || "Anonymous Reviewer",
        data.reviewerRole || "Community Member",
        n.targetType || "film",
        n.editionOrStyle || "",
        n.chapterOrFrame || "",
        n.timecodeFormatted || "",
        n.timecodeSeconds != null ? n.timecodeSeconds : "",
        n.category || "General",
        n.comment || ""
      ]);
    }

    return ContentService
      .createTextOutput(JSON.stringify({ ok: true, ballotId: ballotId, savedAt: nowIso }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService
      .createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  var tabs = ensureSheets_();
  var rows = tabs.ballots.getDataRange().getValues();
  var scores = {};
  var firstVotes = {};
  var recent = [];

  for (var i = 1; i < rows.length; i++) {
    var r = rows[i];
    var r1 = r[5], r2 = r[6], r3 = r[7];
    if (r1) { scores[r1] = (scores[r1] || 0) + 3; firstVotes[r1] = (firstVotes[r1] || 0) + 1; }
    if (r2) { scores[r2] = (scores[r2] || 0) + 2; }
    if (r3) { scores[r3] = (scores[r3] || 0) + 1; }
    if (i >= rows.length - 12) {
      recent.push({
        submittedAt: r[0],
        reviewerName: r[2],
        reviewerRole: r[3],
        rank1: r1,
        rank2: r2,
        rank3: r3,
        overallReflection: r[9]
      });
    }
  }

  return ContentService
    .createTextOutput(JSON.stringify({
      ok: true,
      totalBallots: Math.max(0, rows.length - 1),
      weightedScores: scores,
      firstPlaceCounts: firstVotes,
      recentReviews: recent.reverse()
    }))
    .setMimeType(ContentService.MimeType.JSON);
}
