// Presentation-only cleanup for the System Recommendation screen.
// Removes the large dark hero/recommendation visual while preserving the existing
// System Overview, recommendation cards, calculations, navigation and proposal data.
(function () {
  var STYLE_ID = 'solar-recommendation-visual-cleanup';
  if (document.getElementById(STYLE_ID)) return;

  var style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = [
    '#sec-recommendation > div:first-child{grid-template-columns:1fr!important;}',
    '#sec-recommendation > div:first-child > div:first-child{display:none!important;}',
    '#sec-recommendation > div:first-child > div:last-child{width:100%!important;max-width:none!important;}',
    '@media (max-width:980px){#sec-recommendation > div:first-child{display:block!important;}}'
  ].join('\n');
  document.head.appendChild(style);
})();
