---
id: product-inverter-solis-hybrid-lineup
type: product
category: inverter
tags: inverter, hybrid inverter, solis, s6-eh1p
title: Solis hybrid inverter lineup
relationships:
  - compatible_with -> product-ja-solar-630w
  - compatible_with -> product-battery-pylontech-fidus : Manages battery charge/discharge for Hybrid systems.
  - used_in -> system_size-3kw : SOLIS S6-EH1P5K-L-PLUS (5kW-rated, sized above the 3kW array for headroom).
  - used_in -> system_size-6kw : SOLIS S6-EH1P6K-L-PLUS.
  - used_in -> system_size-10kw : SOLIS S6-EH1P10K-L-PLUS.
---
The Solis S6-EH1P hybrid inverter family is the default hybrid inverter catalog for Hybrid
systems, ranging from 5kW up to 16kW-rated units (5, 6, 8, 10, 12, 16kW). The app picks the
smallest catalog unit whose rating covers the array's design kWp, so larger arrays automatically
select a higher-rated unit from this same family — this is why the 3kW verified package actually
uses a 5kW-rated inverter (there is no smaller unit in the catalog, and headroom is intentional).

A hybrid inverter converts DC from the panels (and the battery) into AC for the home/grid, and
additionally manages battery charge/discharge and can power backup loads during a grid outage —
unlike a standard grid-tie inverter. Inverter capacity should stay matched to the array size and
expected loads; that matching is handled automatically by this app's configuration logic, not by
manually picking an inverter, though the recommended inverter QUANTITY (how many parallel units)
is a supported client customization within an administrator-set maximum.
