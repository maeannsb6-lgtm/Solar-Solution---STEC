---
id: engineering-sizing-methodology
type: engineering_concept
tags: sizing, recommendation, kw, size, bill, recommend, average, methodology
title: How system size is recommended
relationships:
  - explains -> system_size-3kw : Lower average monthly bills map to the 3kW verified tier.
  - explains -> system_size-6kw : Mid-range average monthly bills map to the 6kW verified tier.
  - explains -> system_size-10kw : Higher average monthly bills map to the 10kW verified tier.
---
System size is estimated from the client's average monthly electricity bill: the app buckets
that average bill against a bracket table (an administrator-configurable set of bill-to-kW
pairs) and returns the smallest recommended kW that comfortably covers that consumption level.
Three of those sizes — 3kW, 6kW, and 10kW — are "verified" packages with a fixed, pre-approved
bill of materials and pricing (see system-size-tiers). Any other recommended size falls back to
an interpolated "custom" configuration built from the two nearest verified anchors, and is
flagged for engineering review rather than treated as a fixed catalog package.

The exact bracket boundaries and kW values are configured by an administrator and can change —
always quote the specific recommendation shown for this project, not a general rule of thumb.
