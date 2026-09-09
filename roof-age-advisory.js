// Non-blocking Technical Site Inspection roof-age advisory.
// Reads the existing Roof Age / Roof Condition controls and renders guidance only.
// It does not alter state, calculations, validation, saved-project data, or navigation.
(function () {
  'use strict';

  var CARD_ID = 'roof-age-advisory-card';
  var STYLE_ID = 'roof-age-advisory-style';
  var observedRoot = null;
  var observer = null;
  var scheduled = false;

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '@media screen {',
      '  .roof-age-advisory{width:100%;box-sizing:border-box;margin-top:4px;padding:12px 13px;border-radius:11px;display:flex;align-items:flex-start;gap:10px;background:#FFF8E7;border:1px solid rgba(185,130,42,.28);color:#6B5019;box-shadow:0 5px 14px -14px rgba(107,80,25,.45)}',
      '  .roof-age-advisory--strong{background:#FFF3D6;border-color:rgba(185,130,42,.42);box-shadow:0 8px 20px -17px rgba(107,80,25,.62)}',
      '  .roof-age-advisory-icon{flex:0 0 auto;width:24px;height:24px;border-radius:999px;background:rgba(227,167,59,.18);display:flex;align-items:center;justify-content:center;font:800 13px/1 Inter,sans-serif;color:#8A6A22;margin-top:1px}',
      '  .roof-age-advisory-copy{min-width:0}',
      '  .roof-age-advisory-title{font:700 12px/1.35 "Plus Jakarta Sans",Inter,sans-serif;color:#6B5019;margin:0 0 3px}',
      '  .roof-age-advisory-text{font:500 11px/1.55 Inter,sans-serif;color:#7A6127;margin:0}',
      '}',
      '@media screen and (max-width:640px){',
      '  .roof-age-advisory{margin-top:5px;padding:12px;width:100%}',
      '}'
    ].join('\n');
    document.head.appendChild(style);
  }

  function normalizeCondition(value) {
    return String(value || '').trim().toLowerCase();
  }

  function isPoorCondition(value) {
    var condition = normalizeCondition(value);
    return condition === 'poor' || condition === 'needs repair' || condition.indexOf('needs repair') !== -1;
  }

  function getAdvisory(ageRaw, conditionRaw) {
    var text = String(ageRaw == null ? '' : ageRaw).trim();
    if (!text) return null;
    var age = Number(text);
    if (!Number.isFinite(age) || age < 15) return null;

    if (isPoorCondition(conditionRaw)) {
      return {
        strong: true,
        title: 'Roof Assessment Recommended Before Installation',
        text: 'Based on the reported roof age and condition, an on-site structural and roofing assessment is recommended before proceeding with final installation approval.'
      };
    }

    if (age >= 20) {
      return {
        strong: true,
        title: 'Older Roof Detected',
        text: 'The entered roof age is relatively high. A detailed roof inspection is recommended to confirm its condition, remaining service life, and suitability before installing the solar system.'
      };
    }

    return {
      strong: false,
      title: 'Roof Age Advisory',
      text: 'This roof is approaching an age where additional structural and material assessment may be recommended before solar installation.'
    };
  }

  function createCard() {
    var card = document.createElement('div');
    card.id = CARD_ID;
    card.className = 'roof-age-advisory';
    card.setAttribute('role', 'status');
    card.setAttribute('aria-live', 'polite');
    card.setAttribute('aria-atomic', 'true');

    var icon = document.createElement('div');
    icon.className = 'roof-age-advisory-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '⚠';

    var copy = document.createElement('div');
    copy.className = 'roof-age-advisory-copy';
    var title = document.createElement('div');
    title.className = 'roof-age-advisory-title';
    var body = document.createElement('p');
    body.className = 'roof-age-advisory-text';
    copy.appendChild(title);
    copy.appendChild(body);

    card.appendChild(icon);
    card.appendChild(copy);
    return card;
  }

  function sync() {
    scheduled = false;
    ensureStyles();

    var roofAge = document.querySelector('input[name="roofAge"]');
    var roofCondition = document.querySelector('select[name="roofCondition"]');
    var existing = document.getElementById(CARD_ID);

    if (!roofAge) {
      if (existing) existing.remove();
      return;
    }

    var advisory = getAdvisory(roofAge.value, roofCondition ? roofCondition.value : '');
    if (!advisory) {
      if (existing) existing.remove();
      return;
    }

    var card = existing || createCard();
    card.classList.toggle('roof-age-advisory--strong', advisory.strong);
    card.querySelector('.roof-age-advisory-title').textContent = advisory.title;
    card.querySelector('.roof-age-advisory-text').textContent = advisory.text;

    // Keep the card inside the existing Roof Age label so it remains directly below that input
    // on mobile and stays visually attached to the same field on wider layouts.
    var label = roofAge.closest('label');
    if (label && card.parentElement !== label) label.appendChild(card);
  }

  function scheduleSync() {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(sync);
  }

  function handleFieldEvent(event) {
    var target = event.target;
    if (!target || !target.name) return;
    if (target.name === 'roofAge' || target.name === 'roofCondition') scheduleSync();
  }

  function start() {
    ensureStyles();
    document.addEventListener('input', handleFieldEvent, true);
    document.addEventListener('change', handleFieldEvent, true);

    observedRoot = document.getElementById('dc-root') || document.body || document.documentElement;
    if (observedRoot && window.MutationObserver) {
      observer = new MutationObserver(scheduleSync);
      observer.observe(observedRoot, { childList: true, subtree: true });
    }
    sync();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
