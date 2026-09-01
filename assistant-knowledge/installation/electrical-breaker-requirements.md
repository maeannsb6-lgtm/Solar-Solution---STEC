---
id: installation-electrical-breaker-requirements
type: engineering_rule
tags: breaker, electrical, voltage, phase, panel board, breaker space, main breaker
title: Electrical panel / breaker requirements
relationships:
  - requires -> technical_condition-breaker-space-insufficient
---
The technical inspection also captures the main breaker's ampere rating (AT), the supply
voltage, phase (single or three phase), and available breaker space in the panel board. These
determine whether the existing electrical panel can accept the new solar circuit breaker without
an upgrade, and whether the inverter's output matches the property's electrical service.

If available breaker space is insufficient, or the panel's rating/phase doesn't match what the
recommended inverter needs, that's an engineering condition to resolve (e.g. a panel upgrade or
sub-panel) before the system can be installed as configured — not something the wizard or this
assistant can resolve automatically.
