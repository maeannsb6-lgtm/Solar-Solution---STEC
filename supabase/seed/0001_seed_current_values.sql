-- Seeds calculation_rules / pricing_packages / products with the EXACT current values
-- hardcoded in index.html (BILL_BRACKETS, PACKAGES, PANEL, BATTERY, HYBRID_INVERTERS,
-- GRID_INVERTERS) so that once the frontend switches to reading from Supabase, its
-- output is identical to the current hardcoded behavior — nothing invented here.
--
-- Run once, after 0001-0005. Safe to re-run (guarded by not-exists checks keyed on the
-- distinguishing values) but not designed for repeated re-seeding — this is a one-time
-- bootstrap, not a sync job.

-- ============================================================================
-- calculation_rules — from BILL_BRACKETS = [[3000,3],[4000,3.5],...,[135000,100]]
-- Original logic: `for (const [max, kw] of BILL_BRACKETS) { if (avgBill < max) return kw; }`
-- so each bracket's min is the previous bracket's max; the first bracket's min is 0.
-- Bills >= 135000 fall through to isInvalidRange in the original code — this seed does not
-- add a catch-all row, so the DB-driven path reproduces that exact "no match" behavior.
-- ============================================================================
insert into calculation_rules (min_value, max_value, recommended_kw, priority, active)
select * from (values
  (0::numeric,       3000::numeric,   3::numeric,   1, true),
  (3000,    4000,    3.5,  2, true),
  (4000,    6000,    5,    3, true),
  (6000,    8000,    6,    4, true),
  (8000,    10000,   8,    5, true),
  (10000,   12000,   10,   6, true),
  (12000,   15000,   12,   7, true),
  (15000,   18000,   15,   8, true),
  (18000,   20000,   16,   9, true),
  (20000,   22000,   18,   10, true),
  (22000,   25000,   20,   11, true),
  (25000,   30000,   24,   12, true),
  (30000,   35000,   25,   13, true),
  (35000,   40000,   30,   14, true),
  (40000,   45000,   32,   15, true),
  (45000,   50000,   35,   16, true),
  (50000,   55000,   36,   17, true),
  (55000,   60000,   40,   18, true),
  (60000,   65000,   45,   19, true),
  (65000,   70000,   50,   20, true),
  (70000,   75000,   55,   21, true),
  (75000,   80000,   60,   22, true),
  (80000,   85000,   65,   23, true),
  (85000,   90000,   66,   24, true),
  (90000,   100000,  70,   25, true),
  (100000,  110000,  80,   26, true),
  (110000,  120000,  90,   27, true),
  (120000,  135000,  100,  28, true)
) as v(min_value, max_value, recommended_kw, priority, active)
where not exists (select 1 from calculation_rules where min_value = v.min_value and max_value = v.max_value);

-- ============================================================================
-- pricing_packages — from PACKAGES[3|6|10] (hybridVatEx / hybridFinal, verified figures)
-- base_price = hybridVatEx (pre-VAT/markup cost); additional_costs = hybridFinal - hybridVatEx
-- (the combined VAT+profit-margin delta the original code applies as one fixed verified
-- figure, not a separately itemized VAT/installation split — the source data doesn't
-- distinguish them, so this seed doesn't invent a distinction either).
-- ============================================================================
insert into pricing_packages (system_kw, base_price, installation_price, additional_costs, total_price, active)
select * from (values
  (3::numeric,  239696.58::numeric,  0::numeric, 83893.81::numeric,  323590.39::numeric, true),
  (6,           347858.4333,         0,           121750.4567,        469608.89,          true),
  (10,          439908.6333,         0,           153968.0217,        593876.655,         true)
) as v(system_kw, base_price, installation_price, additional_costs, total_price, active)
where not exists (select 1 from pricing_packages where system_kw = v.system_kw);

-- ============================================================================
-- products — from PANEL, BATTERY (per-tier), HYBRID_INVERTERS, GRID_INVERTERS
-- ============================================================================
insert into products (category, brand, model, wattage_or_capacity, specifications, unit_price, active)
select * from (values
  ('panel'::text, 'JA Solar'::text, 'JAM66D45 LB'::text, 630::numeric, '{"title":"JA Solar 630W","spec":"N-Type · Double Glass · Bifacial"}'::jsonb, 6000::numeric, true),

  ('battery', 'Pylontech', 'FIDUS FB-L', 16, '{"spec":"16 kWh · 51.2V","usedForTiers":[6,10]}'::jsonb, 113000, true),
  ('battery', 'FOX ESS', '5.76kWh Battery (100Ah) IP65', 5.76, '{"spec":"5.76 kWh · 100Ah · IP65","usedForTiers":[3]}'::jsonb, 57500, true),

  ('inverter', 'Solis', 'SOLIS S6-EH1P5K-L-PLUS Inverter', 5, '{"system":"hybrid"}'::jsonb, 41000, true),
  ('inverter', 'Solis', 'SOLIS S6-EH1P6K-L-PLUS Inverter', 6, '{"system":"hybrid"}'::jsonb, 43000, true),
  ('inverter', 'Solis', 'SOLIS S6-EH1P8K-L-PLUS Inverter', 8, '{"system":"hybrid"}'::jsonb, 59000, true),
  ('inverter', 'Solis', 'SOLIS S6-EH1P10K-L-PLUS Inverter', 10, '{"system":"hybrid"}'::jsonb, 68000, true),
  ('inverter', 'Solis', 'SOLIS S6-EH1P12K03-NV-YD-L Inverter', 12, '{"system":"hybrid"}'::jsonb, 82000, true),
  ('inverter', 'Solis', 'SOLIS S6-EH1P16K03-NV-YD-L Inverter', 16, '{"system":"hybrid"}'::jsonb, 113000, true),

  ('inverter', 'Goodwe', 'Goodwe 3kW Gridtie', 3, '{"system":"ongrid"}'::jsonb, 16000, true),
  ('inverter', 'Goodwe', 'Goodwe 5kW Gridtie', 5, '{"system":"ongrid"}'::jsonb, 26200, true),
  ('inverter', 'Goodwe', 'Goodwe 6kW Gridtie', 6, '{"system":"ongrid"}'::jsonb, 27200, true),
  ('inverter', 'Goodwe', 'Goodwe 8kW Gridtie', 8, '{"system":"ongrid"}'::jsonb, 33500, true),
  ('inverter', 'Skyworth', 'Skyworth 10kW On-Grid', 10, '{"system":"ongrid"}'::jsonb, 45000, true)
) as v(category, brand, model, wattage_or_capacity, specifications, unit_price, active)
where not exists (select 1 from products where model = v.model);
