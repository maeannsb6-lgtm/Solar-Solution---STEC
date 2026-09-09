// Shared client-flow navigation presentation layer.
// This file only standardizes placement and visual hierarchy for existing navigation buttons.
// It does not replace or intercept any React/DC click handlers, validation, or step logic.
(function () {
  'use strict';

  var STYLE_ID = 'solar-flow-navigation-standard';
  var PRIMARY_RE = /^(continue\b|next\b|save\s*&\s*return\b)/i;
  var SECONDARY_RE = /^(?:←\s*)?back\b|^return to system configuration\b|back to proposal summary/i;

  function normalizedText(button) {
    return (button.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;

    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '@media screen {',
      '  .flow-nav-row{width:100%!important;display:flex!important;align-items:center!important;justify-content:flex-end!important;gap:12px!important;flex-wrap:wrap!important;margin-top:28px!important;box-sizing:border-box!important}',
      '  .flow-nav-row.flow-nav-row--has-secondary{justify-content:space-between!important}',
      '  button.flow-nav-primary{order:2;min-height:48px!important;min-width:220px!important;margin-left:auto!important;padding:12px 24px!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;gap:8px!important;border:0!important;border-radius:12px!important;background:linear-gradient(135deg,#E3A73B,#B9822A)!important;color:#16232F!important;font:700 13px/1.2 "Plus Jakarta Sans",Inter,sans-serif!important;text-align:center!important;cursor:pointer!important;box-shadow:0 10px 22px -16px rgba(185,130,42,.85)!important;transition:transform .16s ease,box-shadow .16s ease,filter .16s ease!important}',
      '  button.flow-nav-primary:hover:not(:disabled){transform:translateY(-1px)!important;filter:brightness(1.04)!important;box-shadow:0 13px 25px -16px rgba(185,130,42,.95)!important}',
      '  button.flow-nav-primary:active:not(:disabled){transform:translateY(0)!important;filter:brightness(.98)!important}',
      '  button.flow-nav-primary:disabled{background:#E7E2D7!important;color:#98A3AD!important;box-shadow:none!important;cursor:not-allowed!important;transform:none!important;filter:none!important}',
      '  button.flow-nav-secondary{order:1;min-height:48px!important;min-width:140px!important;padding:11px 20px!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;gap:7px!important;border:1px solid rgba(22,35,47,.16)!important;border-radius:12px!important;background:#FFFFFF!important;color:#536170!important;font:700 13px/1.2 "Plus Jakarta Sans",Inter,sans-serif!important;text-align:center!important;cursor:pointer!important;box-shadow:none!important;transition:background-color .16s ease,border-color .16s ease,color .16s ease!important}',
      '  button.flow-nav-secondary:hover{background:#F7F4ED!important;border-color:rgba(22,35,47,.26)!important;color:#16232F!important}',
      '  button.flow-nav-primary:focus-visible,button.flow-nav-secondary:focus-visible{outline:3px solid rgba(217,164,65,.42)!important;outline-offset:3px!important}',
      '  .app-topbar button.flow-nav-primary{margin-left:0!important}',
      '}',
      '@media screen and (max-width:640px){',
      '  .flow-nav-row,.flow-nav-row.flow-nav-row--has-secondary{flex-direction:column!important;align-items:stretch!important;justify-content:flex-start!important;gap:10px!important;margin-top:24px!important}',
      '  .flow-nav-row>button.flow-nav-primary,.flow-nav-row>button.flow-nav-secondary{width:100%!important;min-width:0!important;margin-left:0!important;padding-left:18px!important;padding-right:18px!important}',
      '  .app-topbar button.flow-nav-primary{min-width:0!important;padding-left:16px!important;padding-right:16px!important}',
      '}',
      '@media (prefers-reduced-motion:reduce){',
      '  button.flow-nav-primary,button.flow-nav-secondary{transition:none!important}',
      '}'
    ].join('\n');
    document.head.appendChild(style);
  }

  function classifyButton(button) {
    var text = normalizedText(button);
    var isPrimary = PRIMARY_RE.test(text);
    var isSecondary = SECONDARY_RE.test(text);

    button.classList.toggle('flow-nav-primary', isPrimary);
    button.classList.toggle('flow-nav-secondary', !isPrimary && isSecondary);

    if (!isPrimary && !isSecondary) return;

    // The topbar may contain a contextual shortcut. Keep its natural topbar alignment while
    // giving it the same visual language as the bottom-of-step primary action.
    if (button.closest && button.closest('.app-topbar')) return;

    var row = button.parentElement;
    if (row && row.nodeType === 1) row.classList.add('flow-nav-row');
  }

  function syncNavigation() {
    ensureStyles();

    var scope = document.getElementById('dc-root') || document;
    var buttons = scope.querySelectorAll('button');
    for (var i = 0; i < buttons.length; i += 1) classifyButton(buttons[i]);

    var rows = document.querySelectorAll('.flow-nav-row');
    for (var j = 0; j < rows.length; j += 1) {
      var row = rows[j];
      var hasNav = !!row.querySelector('button.flow-nav-primary,button.flow-nav-secondary');
      if (!hasNav) {
        row.classList.remove('flow-nav-row', 'flow-nav-row--has-secondary');
        continue;
      }
      row.classList.toggle('flow-nav-row--has-secondary', !!row.querySelector('button.flow-nav-secondary'));
    }
  }

  var scheduled = false;
  function scheduleSync() {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(function () {
      scheduled = false;
      syncNavigation();
    });
  }

  function start() {
    syncNavigation();
    var observer = new MutationObserver(scheduleSync);
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
