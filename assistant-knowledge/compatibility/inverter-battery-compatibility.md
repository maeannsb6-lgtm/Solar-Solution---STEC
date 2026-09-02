---
id: compatibility-inverter-battery
type: compatibility_rule
tags: compatible, compatibility, inverter, battery, hybrid, pairing
title: Inverter <-> battery compatibility
relationships:
  - governs -> product-inverter-solis-hybrid-lineup
  - governs -> product-battery-pylontech-fidus
  - governs -> product-battery-fox-ess
---
Batteries only pair with HYBRID inverters in this app's catalog — a grid-tie (On-Grid) inverter
has no battery-management capability, so battery products are only ever included when the system
type is set to Hybrid. Switching System Configuration from Hybrid to On-Grid removes the battery
from the equipment list and configuration entirely; switching back to Hybrid restores it. Which
specific battery model/quantity is used follows the same verified-tier or interpolated-custom
logic as the rest of the package (see system-size-tiers), not an independent free choice.
