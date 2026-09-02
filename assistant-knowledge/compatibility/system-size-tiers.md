---
id: system_size-tiers-overview
type: engineering_concept
tags: tier, package, verified, 3kw, 6kw, 10kw, custom, system size
title: Verified system-size tiers (3kW / 6kW / 10kW) vs. custom sizing
relationships:
  - recommended_component -> system_size-3kw
  - recommended_component -> system_size-6kw
  - recommended_component -> system_size-10kw
---
This app has three "verified" package tiers with a fixed, pre-approved bill of materials and
flat package pricing: 3kW, 6kW, and 10kW. Any recommended or selected size that doesn't land
exactly on one of these three is built as an interpolated "custom" configuration (panel count
scaled to the target kW, mounting/wiring/protection costs interpolated between the 6kW and 10kW
anchor packages) and is flagged "Engineering Review Required" — its final configuration and
pricing are preliminary until an engineer validates them on site, unlike the three verified
tiers which are pre-approved.
