/**
 * Pluggable Community & Student Feedback Configuration for Heʻeia · Mai Uka a i Kai
 *
 * Option A (Recommended Live Shared Sheet):
 *   1. Open any Google Sheet -> Extensions -> Apps Script.
 *   2. Paste `google-apps-script/Code.gs`, click Deploy -> New deployment -> Web app
 *      (Execute as: Me, Who has access: Anyone).
 *   3. Paste the resulting `https://script.google.com/macros/s/.../exec` URL into `webhookUrl` below
 *      (or paste it directly in the site's "Connect Google Sheet" panel to test immediately).
 *
 * Option B (Standard Google Form):
 *   Set `googleForm.actionUrl` to `https://docs.google.com/forms/d/e/<FORM_ID>/formResponse`
 *   and map the `entry.<id>` field names below.
 *
 * Even when `webhookUrl` is blank, reviewers can submit immediately via:
 *   - 1-Click Prefilled Email Ballot (`organizerEmail`)
 *   - 1-Click Shareable Ballot URL (`#review=...`) for chat, Slack, SMS, or Google Classroom
 *   - 1-Click CSV & JSON Ballot Download (plus built-in Multi-Reviewer Rollup Aggregator)
 */
window.HEEIA_REVIEW_CONFIG = {
  projectTitle: "Heʻeia — Mai Uka a i Kai",
  organization: "Ulu Lāhui Foundation · ʻĀina Interactive",
  organizerEmail: "josiah.hester@gmail.com",
  webhookUrl: "",
  googleForm: {
    actionUrl: "",
    entries: {
      reviewerName: "",
      reviewerRole: "",
      rank1: "",
      rank2: "",
      rank3: "",
      overallReflection: "",
      notesJson: ""
    }
  },
  releaseBaseUrl: "https://github.com/ulu-lahui-foundation/heeia-review/releases/download/v1.0.0"
};
