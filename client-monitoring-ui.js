(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.STECMonitoringUI = api;
})(typeof window === 'undefined' ? null : window, function () {
  'use strict';
  const text = value => value == null ? '' : String(value).trim();
  const stages = { assessment_started: 'Assessment in progress', assessment_completed: 'Assessment completed',
    proposal_generated: 'Proposal generated', emailed: 'Proposal emailed' };
  const emailStates = { sent: 'Sent', failed: 'Failed', sending: 'Sending', queued: 'Queued',
    pending: 'Pending', not_sent: 'Not sent', not_requested: 'Not requested' };
  const syncStates = { pending: 'Queued', processing: 'Saving', synced: 'Saved to Google', failed: 'Needs attention' };
  function googleUrl(value) {
    const input = text(value);
    return /^https:\/\/(?:drive|docs)\.google\.com\//i.test(input) ? input : '';
  }
  function date(value) {
    if (!value) return '—';
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? '—' : parsed.toLocaleString('en-PH', {
      month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit'
    });
  }
  function rows(records, query) {
    const search = text(query).toLowerCase();
    return (Array.isArray(records) ? records : []).filter(record => !search || [
      record.project_code, record.client_name, record.client_email, record.phone,
      record.proposal_id, record.proposal_number, record.project_name
    ].some(value => text(value).toLowerCase().includes(search))).map(record => {
      const driveUrl = googleUrl(record.drive_file_url);
      const issue = text(record.last_error || record.email_error);
      const total = Number(record.proposal_total);
      return { ...record,
        clientDisplay: text(record.client_name) || 'Client details pending',
        emailDisplay: text(record.client_email) || 'Email not yet provided',
        projectDisplay: text(record.project_code) || text(record.project_name) || 'Assessment',
        proposalDisplay: text(record.proposal_number || record.proposal_id) || 'Not generated',
        systemDisplay: record.system_kw ? text(record.system_kw) + ' kW' : 'Capacity pending',
        totalDisplay: record.proposal_total != null && Number.isFinite(total)
          ? total.toLocaleString('en-PH', { style: 'currency', currency: 'PHP', maximumFractionDigits: 2 }) : '',
        stageDisplay: stages[record.stage] || 'Assessment in progress',
        stepDisplay: text(record.form_step).replace(/[_-]/g, ' '),
        emailStatusDisplay: emailStates[record.email_status] || 'Not sent',
        emailTimeDisplay: date(record.email_sent_at || record.email_failed_at),
        syncDisplay: syncStates[record.sync_status] || 'Queued',
        statusClass: record.sync_status === 'failed' || record.email_status === 'failed' ? 'monitoring-badge attention'
          : record.sync_status === 'synced' ? 'monitoring-badge saved' : 'monitoring-badge',
        driveUrl, hasDriveUrl: !!driveUrl, hasIssue: !!issue, issue,
        updatedDisplay: date(record.updated_at), syncedDisplay: date(record.last_synced_at)
      };
    });
  }
  function summary(records) {
    const data = Array.isArray(records) ? records : [];
    return {
      clients: new Set(data.map(row => row.project_code || row.project_id || row.record_key).filter(Boolean)).size,
      proposals: data.filter(row => !!row.proposal_id).length,
      emailsSent: data.filter(row => row.email_status === 'sent').length,
      attention: data.filter(row => row.sync_status === 'failed' || row.email_status === 'failed').length
    };
  }
  return { rows, summary, googleUrl, date };
});
