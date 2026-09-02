---
id: engineering-ongrid-vs-hybrid
type: engineering_concept
tags: hybrid, ongrid, on-grid, grid-tie, battery, backup, finance, configuration
title: On-Grid vs Hybrid systems
relationships:
  - requires -> product-battery-pylontech-fidus : A Hybrid system needs a battery bank; an On-Grid system does not.
  - requires -> product-inverter-solis-hybrid-lineup : Hybrid systems use a hybrid inverter that can manage battery charge/discharge.
---
An On-Grid (grid-tied) system has no battery: it offsets daytime electricity use by feeding
solar production directly into the home's circuits (and typically the grid), and has no backup
power during a utility outage — when the grid goes down, an on-grid inverter shuts off by
design for safety (anti-islanding).

A Hybrid system adds a battery bank and a hybrid inverter capable of managing battery charge and
discharge, so it can store excess daytime solar energy and power essential loads during a grid
outage or after sunset. Hybrid systems cost more upfront because of the battery and hybrid
inverter, but add resilience and evening/night usage from stored energy.

Which type is active is a per-project toggle (Finance / System Configuration step); switching it
changes both the equipment list (battery included or not) and the estimated investment.
