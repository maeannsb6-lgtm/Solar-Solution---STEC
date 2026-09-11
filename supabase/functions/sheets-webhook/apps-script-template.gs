/**
 * STEC Solar — Google Apps Script template for the automatic Sheets -> Supabase notification.
 *
 * This is a TEMPLATE. It contains no credentials and is safe to commit. Both values it needs are
 * read from Script Properties at runtime and must be set by hand (step 3 below) — never typed
 * into this file and never committed.
 *
 * WHAT IT DOES
 *   An installable onEdit trigger fires when someone edits the spreadsheet. This script sends
 *   the edited row(s) to the sheets-webhook Edge Function, authenticated with a shared secret.
 *   It does NOT decide anything: whether the change is applied or merely flagged for review is
 *   the server's decision (sheet_sync_state.auto_apply, which defaults to false).
 *
 * WHY AN INSTALLABLE TRIGGER, NOT A SIMPLE onEdit(e)
 *   A simple trigger cannot call an external service — UrlFetchApp requires authorization that
 *   simple triggers do not have. Only an installable trigger, created while signed in as the
 *   sheet owner (step 4), can make outbound requests.
 *
 * ---------------------------------------------------------------------------
 * SETUP
 *
 * 1. Open the spreadsheet -> Extensions -> Apps Script.
 * 2. Paste this file's contents over Code.gs and save.
 * 3. Project Settings -> Script Properties -> add two properties:
 *      SUPABASE_WEBHOOK_URL = https://<your-project-ref>.supabase.co/functions/v1/sheets-webhook
 *      GOOGLE_SYNC_SECRET   = <the same value passed to `supabase secrets set GOOGLE_SYNC_SECRET=...`>
 * 4. Run installTrigger() once from the editor and grant the permissions it requests.
 *    (Triggers -> you should then see an "On edit" installable trigger for onSheetEdit.)
 * 5. Edit a cell in a synced tab and check Executions for a 200 response.
 *
 * SYNCED TABS — these names must match supabase/functions/sheets-sync/mapping.ts exactly:
 *   "Products"              key columns: Category, Model
 *   "Pricing"               key column:  System kW
 *   "Recommendation Rules"  key column:  Min Bill
 * Row 1 of each tab must be the header row. Row ORDER is irrelevant — records are matched by
 * the key columns above, never by position, so inserting or sorting rows is safe.
 * ---------------------------------------------------------------------------
 */

var SYNCED_TABS = ['Products', 'Pricing', 'Recommendation Rules'];

/** Run once, manually, to create the installable trigger. Safe to re-run: it removes its own
 *  previous trigger first, so repeated runs cannot stack up duplicate notifications. */
function installTrigger() {
  var existing = ScriptApp.getProjectTriggers();
  for (var i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === 'onSheetEdit') ScriptApp.deleteTrigger(existing[i]);
  }
  ScriptApp.newTrigger('onSheetEdit')
    .forSpreadsheet(SpreadsheetApp.getActive())
    .onEdit()
    .create();
  Logger.log('Installable onEdit trigger created for onSheetEdit.');
}

function onSheetEdit(e) {
  if (!e || !e.range) return;
  var sheet = e.range.getSheet();
  var tab = sheet.getName();
  if (SYNCED_TABS.indexOf(tab) === -1) return;          // unrelated working tab — ignore

  var editedRow = e.range.getRow();
  if (editedRow === 1) return;                          // header edit, not a data change

  var props = PropertiesService.getScriptProperties();
  var url = props.getProperty('SUPABASE_WEBHOOK_URL');
  var secret = props.getProperty('GOOGLE_SYNC_SECRET');
  if (!url || !secret) {
    Logger.log('SUPABASE_WEBHOOK_URL or GOOGLE_SYNC_SECRET is not set in Script Properties — see step 3.');
    return;
  }

  var lastCol = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
  var values = sheet.getRange(editedRow, 1, 1, lastCol).getValues()[0];

  // Send the whole edited row keyed by header name. The server needs the key columns to identify
  // the record, and sending the row entire means a multi-cell paste is handled the same way as a
  // single-cell edit. Only the fields listed in mapping.ts are ever acted on.
  var row = {};
  for (var c = 0; c < headers.length; c++) {
    var h = String(headers[c] || '').trim();
    if (h) row[h] = values[c];
  }

  var payload = {
    spreadsheetId: SpreadsheetApp.getActive().getId(),
    tab: tab,
    rows: [row]
  };

  try {
    var res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      // The shared secret is the ONLY credential sent. No Supabase key of any kind — least of
      // all the service-role key — belongs in this script.
      headers: { 'x-sync-secret': secret },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
    // Response body is logged for diagnosis; it never contains a secret.
    Logger.log('sheets-webhook responded ' + res.getResponseCode() + ': ' + res.getContentText());
  } catch (err) {
    // Never throw out of a trigger: an exception here would surface to whoever was editing the
    // sheet as a failure of THEIR edit, which it is not. The edit itself always stands.
    Logger.log('sheets-webhook call failed: ' + err);
  }
}
