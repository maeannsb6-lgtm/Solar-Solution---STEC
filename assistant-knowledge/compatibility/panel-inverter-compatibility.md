---
id: compatibility-panel-inverter
type: compatibility_rule
tags: compatible, compatibility, panel, inverter, match, matching
title: Panel <-> inverter compatibility
relationships:
  - governs -> product-ja-solar-630w
  - governs -> product-inverter-solis-hybrid-lineup
  - governs -> product-inverter-goodwe-skyworth-grid
---
Panel and inverter compatibility in this app is handled by SIZING, not by manually pairing
specific model numbers: the panel count and wattage determine the array's total design kWp, and
the app automatically selects the smallest catalog inverter (hybrid or grid-tie, depending on
system type) whose rated capacity covers that design kWp. A client cannot select an
under-sized inverter for a given panel count through the normal wizard flow — that pairing is
engineering-validated automatically (validateConfiguration).

An inspector-recommended panel/inverter pairing is checked against this same sizing logic before
being applied to System Configuration — if the recommended inverter doesn't match what the
current system size would actually select, the app flags it for review rather than silently
applying a mismatched pair.
