// Content config for the marketing landing page. No framework, no build step —
// loaded via <script src="./landing-content.js"></script>, attaches window.LANDING_CONTENT.
//
// Package and product specs are sourced from the proposal generator's own config so the
// landing page and the generated proposal never disagree. Prices shown here are rounded
// DOWN and labelled "mula sa" (starting at) — the exact figure comes from the generator.
//
// Items still marked TODO need a real answer before this goes live.
(function () {
  'use strict';

  function buildSegment() {
    return {
      hero: {
        headline: 'TODO: replace',
        subhead: 'TODO: replace',
        ctaLabel: 'TODO: replace'
      },
      about: {
        intro: 'TODO: replace',
        stats: [
          { label: 'TODO: replace', value: 'TODO: replace' },
          { label: 'TODO: replace', value: 'TODO: replace' },
          { label: 'TODO: replace', value: 'TODO: replace' }
        ]
      },
      energyProfile: [
        { id: 'todo_field_1', label: 'TODO: replace', type: 'text', placeholder: 'TODO: replace' },
        { id: 'todo_field_2', label: 'TODO: replace', type: 'number', placeholder: 'TODO: replace' },
        { id: 'todo_field_3', label: 'TODO: replace', type: 'select', placeholder: 'TODO: replace' }
      ],
      packages: [
        {
          name: 'TODO: replace',
          capacity: 'TODO: replace',
          description: 'TODO: replace',
          bullets: ['TODO: replace', 'TODO: replace', 'TODO: replace']
        }
      ],
      products: [
        { name: 'TODO: replace', specHighlights: ['TODO: replace', 'TODO: replace'] }
      ],
      contact: {
        heading: 'TODO: replace',
        blurb: 'TODO: replace',
        fields: [
          { id: 'todo_contact_name', label: 'TODO: replace', type: 'text', placeholder: 'TODO: replace' }
        ]
      }
    };
  }

  // ---------------------------------------------------------------------------
  // RESIDENTIAL
  // ---------------------------------------------------------------------------
  var residential = buildSegment();

  residential.sectionHeadings = {
    about: 'Sino kami',
    energy: 'Magkano talaga ang matitipid mo?',
    energyBlurb: 'Hindi pare-pareho ang sagot — depende sa bill mo, sa bubong mo, at sa oras kung kailan ka pinaka-gumagamit ng kuryente. Sagutin ang tatlong tanong para sa mabilis na estimate.',
    packages: 'Mga system package namin',
    products: 'Ang kagamitang ginagamit namin'
  };

  residential.hero = {
    headline: 'Alamin kung magkano ang matitipid mo sa solar — sa loob ng dalawang minuto.',
    subhead: 'Solar Solutions designs and installs rooftop solar for homes across Luzon. Sagutin ang ilang tanong at makakakuha ka ng system recommendation, presyo, at payback estimate — walang bayad, walang obligasyon.',
    ctaLabel: 'Kalkulahin ang matitipid ko'
  };

  residential.about = {
    intro: 'Solar Solutions is a Luzon-based solar installer. We handle the full process — site assessment, system design, permits, installation, at after-sales support — kaya isang team lang ang kakausapin mo mula quote hanggang switch-on.\n\nWe\u2019re a new company, pero hindi bago sa trabaho. Our team is made up of experienced electrical engineers who have worked on electrical and power systems long before Solar Solutions was formed. Ang parehong pamantayan na ginagamit namin sa mas malalaking proyekto ang dala namin sa bawat bubong na inaakyat namin.',
    stats: [
      { label: 'Engineers at technicians sa team', value: '10' },
      { label: 'Panel warranty (product / performance)', value: '12 / 30 taon' },
      { label: 'Inverter at battery warranty', value: '10 taon' },
      { label: 'Service area', value: 'Luzon' }
    ]
  };

  residential.energyProfile = {
    blurb: 'Ang calculator namin ang magsasabi ng eksaktong system size, presyo, at payback para sa bahay mo. Mga sampung minuto lang ang aabutin.',
    prepare: [
      'Isang kopya ng pinakahuling Meralco bill mo',
      'Alam mo kung anong klaseng bubong meron kayo \u2014 yero, concrete, o tile',
      'Ang address ng property'
    ],
    ctaLabel: 'Simulan ang libreng proposal',
    ctaHref: './index.html',
    reassurance: 'Libre at walang obligasyon.'
  };

  // Specs mirror the generator's PACKAGES config. Prices rounded DOWN and shown as
  // "mula sa" so the landing page never quotes higher than the real proposal.
  residential.packages = [
    {
      name: '3 kW Hybrid',
      capacity: '3.15 kWp \u00b7 5 panels',
      description: 'Para sa maliit hanggang katamtamang bahay na gustong bawasan ang bill at magkaroon ng backup power kapag may brownout.',
      bullets: [
        '5 \u00d7 JA Solar 630W bifacial panels',
        'SOLIS 5 kW hybrid inverter',
        'Pylontech 16 kWh battery para sa backup',
        'Presyo ayon sa site assessment \u2014 kuhanin ang eksaktong quote sa calculator',
        'Panel 12/30 taon \u00b7 Inverter at battery 10 taon'
      ]
    },
    {
      name: '6 kW Hybrid',
      capacity: '6.3 kWp \u00b7 10 panels',
      description: 'Ang pinaka-madalas piliin ng pamilyang may aircon at malaking buwanang bill. Sapat para sa karamihan ng gamit sa bahay tuwing araw.',
      bullets: [
        '10 \u00d7 JA Solar 630W bifacial panels',
        'SOLIS 6 kW hybrid inverter',
        'Pylontech 16 kWh battery para sa backup',
        'Mula sa \u20b1469,600',
        'Panel 12/30 taon \u00b7 Inverter at battery 10 taon'
      ]
    },
    {
      name: '10 kW Hybrid',
      capacity: '10.08 kWp \u00b7 16 panels',
      description: 'Para sa malaking bahay na may mataas na konsumo \u2014 maraming aircon, pool pump, o home office na buong araw gumagana.',
      bullets: [
        '16 \u00d7 JA Solar 630W bifacial panels',
        'SOLIS 10 kW hybrid inverter',
        'Pylontech 16 kWh battery para sa backup',
        'Mula sa \u20b1593,800',
        'Panel 12/30 taon \u00b7 Inverter at battery 10 taon'
      ]
    }
  ];

  residential.products = [
    {
      name: 'JA Solar 630W Bifacial Panel',
      specHighlights: [
        '630 W \u00b7 N-Type \u00b7 double glass \u00b7 bifacial \u2014 sumasalo rin ng liwanag sa likod',
        'Double glass construction para mas matibay sa ulan, hangin, at init',
        '12 taong product warranty, 30 taong performance warranty'
      ]
    },
    {
      name: 'SOLIS S6 Hybrid Inverter',
      specHighlights: [
        'Hybrid \u2014 kayang mag-supply ng kuryente kahit may brownout, hindi tulad ng on-grid',
        'Available sa 5 kW, 6 kW, at 10 kW ayon sa laki ng system',
        '10 taong warranty'
      ]
    },
    {
      name: 'Pylontech FIDUS 16 kWh Battery',
      specHighlights: [
        '16 kWh \u00b7 51.2V \u2014 nag-iimbak ng sobrang kuryente sa araw para magamit sa gabi',
        'Kasama sa lahat ng hybrid package',
        '10 taong warranty'
      ]
    }
  ];

  residential.contact = {
    heading: 'May tanong pa? Kausapin mo kami.',
    blurb: 'Sagutin namin ang mga tanong tungkol sa presyo, bubong, permits, o financing \u2014 kahit hindi ka pa handang bumili.',
    fields: [
      { id: 'name', label: 'Pangalan', type: 'text', placeholder: 'Buong pangalan', required: true },
      { id: 'email', label: 'Email address', type: 'email', placeholder: 'ikaw@email.com', required: true },
      { id: 'phone', label: 'Contact number', type: 'tel', placeholder: '09XX XXX XXXX', required: true },
      { id: 'message', label: 'Ano ang gusto mong malaman?', type: 'textarea', placeholder: 'Isulat ang tanong mo dito', required: false }
    ],
    submitLabel: 'Ipadala',
    responseNote: 'Sumasagot kami sa loob ng 24 oras.'
  };

  // ---------------------------------------------------------------------------
  // COMMERCIAL — still to be written. Do not build the toggle until this is filled.
  // ---------------------------------------------------------------------------
  var commercial = buildSegment();

  window.LANDING_CONTENT = {
    residential: residential,
    commercial: commercial
  };
})();