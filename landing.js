// STEC marketing landing page — standalone renderer.
// Vanilla JS, no framework, no build step. Reads window.LANDING_CONTENT.residential
// (defined in landing-content.js, loaded via a plain <script> tag before this file)
// and renders every piece of copy into the static shell in landing.html.
// Does not touch support.js, data-service.js, or any other generator script.
(function () {
  'use strict';

  var lpSubmitLabel = 'Submit';

  function lpQuery(name) {
    return document.querySelector('[data-lp="' + name + '"]');
  }

  function lpSetText(name, value) {
    var el = lpQuery(name);
    if (el) el.textContent = value || '';
  }

  function lpClear(el) {
    while (el.firstChild) el.removeChild(el.firstChild);
  }

  function lpRenderHero(hero) {
    lpSetText('hero-headline', hero.headline);
    lpSetText('hero-subhead', hero.subhead);
    lpSetText('hero-cta', hero.ctaLabel);
  }

  function lpRenderAbout(about) {
    lpSetText('about-intro', about.intro);

    var list = lpQuery('about-stats');
    if (!list) return;
    lpClear(list);

    (about.stats || []).forEach(function (stat) {
      var item = document.createElement('li');
      item.className = 'lp-stat';

      var value = document.createElement('span');
      value.className = 'lp-stat-value';
      value.textContent = stat.value || '';

      var label = document.createElement('span');
      label.className = 'lp-stat-label';
      label.textContent = stat.label || '';

      item.appendChild(value);
      item.appendChild(label);
      list.appendChild(item);
    });
  }

  function lpBuildField(field) {
    var wrap = document.createElement('div');
    wrap.className = 'lp-field';

    var label = document.createElement('label');
    label.className = 'lp-label';
    label.setAttribute('for', field.id);
    label.textContent = field.label || '';
    wrap.appendChild(label);

    var control;
    if (field.type === 'textarea') {
      control = document.createElement('textarea');
      control.className = 'lp-textarea';
      control.rows = 4;
      if (field.placeholder) control.placeholder = field.placeholder;
    } else {
      control = document.createElement('input');
      control.type = field.type || 'text';
      control.className = 'lp-input';
      if (field.placeholder) control.placeholder = field.placeholder;
    }

    control.id = field.id;
    control.name = field.id;
    wrap.appendChild(control);
    return wrap;
  }

  function lpRenderFields(containerName, fields) {
    var container = lpQuery(containerName);
    if (!container) return;
    lpClear(container);
    (fields || []).forEach(function (field) {
      container.appendChild(lpBuildField(field));
    });
  }

  function lpRenderPackages(packages) {
    var grid = lpQuery('packages');
    if (!grid) return;
    lpClear(grid);

    (packages || []).forEach(function (pkg) {
      var card = document.createElement('article');
      card.className = 'lp-package-card';

      var name = document.createElement('h3');
      name.className = 'lp-package-name';
      name.textContent = pkg.name || '';

      var capacity = document.createElement('div');
      capacity.className = 'lp-package-capacity';
      capacity.textContent = pkg.capacity || '';

      var desc = document.createElement('p');
      desc.className = 'lp-package-desc';
      desc.textContent = pkg.description || '';

      var bullets = document.createElement('ul');
      bullets.className = 'lp-package-bullets';
      (pkg.bullets || []).forEach(function (bullet) {
        var li = document.createElement('li');
        li.textContent = bullet;
        bullets.appendChild(li);
      });

      card.appendChild(name);
      card.appendChild(capacity);
      card.appendChild(desc);
      card.appendChild(bullets);
      grid.appendChild(card);
    });
  }

  function lpRenderProducts(products) {
    var grid = lpQuery('products');
    if (!grid) return;
    lpClear(grid);

    (products || []).forEach(function (product) {
      var card = document.createElement('article');
      card.className = 'lp-product-card';

      var name = document.createElement('h3');
      name.className = 'lp-product-name';
      name.textContent = product.name || '';

      var specs = document.createElement('ul');
      specs.className = 'lp-product-specs';
      (product.specHighlights || []).forEach(function (spec) {
        var li = document.createElement('li');
        li.textContent = spec;
        specs.appendChild(li);
      });

      card.appendChild(name);
      card.appendChild(specs);
      grid.appendChild(card);
    });
  }

  function lpRenderEnergyHandoff(energyProfile) {
    lpSetText('energy-blurb', energyProfile.blurb);

    var list = lpQuery('energy-prepare');
    if (list) {
      lpClear(list);
      (energyProfile.prepare || []).forEach(function (item) {
        var li = document.createElement('li');
        li.textContent = item;
        list.appendChild(li);
      });
    }

    var cta = lpQuery('energy-cta');
    if (cta) {
      cta.textContent = energyProfile.ctaLabel || '';
      cta.setAttribute('href', energyProfile.ctaHref || '/generator');
    }

    lpSetText('energy-reassurance', energyProfile.reassurance);
  }

  // The energy section's blurb now comes from energyProfile.blurb (see lpRenderEnergyHandoff)
  // since it describes the handoff CTA, not the old three-question form. sectionHeadings.energyBlurb
  // is unused here as a result.
  function lpRenderSectionHeadings(sectionHeadings) {
    lpSetText('about-heading', sectionHeadings.about);
    lpSetText('energy-heading', sectionHeadings.energy);
    lpSetText('packages-heading', sectionHeadings.packages);
    lpSetText('products-heading', sectionHeadings.products);
  }

  function lpRenderContact(contact) {
    lpSetText('contact-heading', contact.heading);
    lpSetText('contact-blurb', contact.blurb);
    lpRenderFields('contact-fields', contact.fields);
  }

  function lpPreventSubmit(formId) {
    var form = document.getElementById(formId);
    if (!form) return;
    form.addEventListener('submit', function (event) {
      event.preventDefault();
    });
  }

  // ---------------------------------------------------------------------------
  // Hero parallax. Hero section only — nothing else on the page animates.
  // One scroll listener for the whole page, rAF-throttled, transform-only.
  // ---------------------------------------------------------------------------
  var lpParallaxRate = 0.4;
  var lpParallaxScale = 1.15;
  var lpParallaxHeroEl = null;
  var lpParallaxImgEl = null;
  var lpParallaxEnabled = false;
  var lpParallaxTicking = false;
  var lpParallaxHeroTop = 0;
  var lpParallaxHeroHeight = 0;

  function lpParallaxShouldEnable() {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    if (window.innerWidth < 768) return false;
    return true;
  }

  function lpParallaxCacheOffsets() {
    if (!lpParallaxHeroEl) return;
    var rect = lpParallaxHeroEl.getBoundingClientRect();
    lpParallaxHeroTop = rect.top + window.pageYOffset;
    lpParallaxHeroHeight = lpParallaxHeroEl.offsetHeight;
  }

  function lpParallaxClear() {
    if (lpParallaxImgEl) lpParallaxImgEl.style.transform = '';
  }

  function lpParallaxApply() {
    lpParallaxTicking = false;
    if (!lpParallaxEnabled || !lpParallaxImgEl) return;

    var scrollY = window.pageYOffset;
    var heroBottom = lpParallaxHeroTop + lpParallaxHeroHeight;

    // Stop calculating once the hero has scrolled out of view.
    if (scrollY > heroBottom) return;

    var offset = scrollY - lpParallaxHeroTop;
    if (offset < 0) offset = 0;
    var y = offset * lpParallaxRate;

    lpParallaxImgEl.style.transform = 'translate3d(0, ' + y + 'px, 0) scale(' + lpParallaxScale + ')';
  }

  function lpParallaxOnScroll() {
    if (!lpParallaxEnabled || lpParallaxTicking) return;
    lpParallaxTicking = true;
    window.requestAnimationFrame(lpParallaxApply);
  }

  function lpParallaxRefresh() {
    lpParallaxEnabled = lpParallaxShouldEnable();
    if (!lpParallaxEnabled) {
      lpParallaxClear();
      return;
    }
    lpParallaxCacheOffsets();
    lpParallaxApply();
  }

  function lpInitParallax() {
    lpParallaxHeroEl = document.getElementById('lp-hero');
    lpParallaxImgEl = lpParallaxHeroEl ? lpParallaxHeroEl.querySelector('.lp-hero-img') : null;
    if (!lpParallaxHeroEl || !lpParallaxImgEl) return;

    lpParallaxRefresh();

    window.addEventListener('scroll', lpParallaxOnScroll, { passive: true });
    window.addEventListener('resize', lpParallaxRefresh);
  }

  function lpInit() {
    var data = window.LANDING_CONTENT && window.LANDING_CONTENT.residential;
    if (!data) return;

    if (data.hero) lpRenderHero(data.hero);
    if (data.sectionHeadings) lpRenderSectionHeadings(data.sectionHeadings);
    if (data.about) lpRenderAbout(data.about);
    if (data.energyProfile) lpRenderEnergyHandoff(data.energyProfile);
    lpRenderPackages(data.packages);
    lpRenderProducts(data.products);
    if (data.contact) lpRenderContact(data.contact);

    lpSetText('contact-submit', (data.contact && data.contact.submitLabel) || lpSubmitLabel);

    lpPreventSubmit('lp-contact-form');

    lpInitParallax();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', lpInit, { once: true });
  } else {
    lpInit();
  }
})();
