# Building-performance research references

Added: **2026-09-10**. Integration analysis updated: **2026-10-08**.
These user-supplied links extend the [sun path research](sunpath.md). Each page
now has a dedicated document separating article claims from controls and
results observed in the embedded calculator. The documents summarize rather
than reproduce the third-party articles.

The original control/default observations are historical evidence. The
[expanded-source review](simulations4all-expanded-review.md) records the new
per-page **Continue Reading** interactions, coverage and primary-source
checks. An expanded article, an observed calculator and an independently
validated implementation are three different evidence levels.

## Reference catalog

| Reference | Research direction | Review boundary |
| --- | --- | --- |
| [Free HVAC Load Calculator (Manual J)](https://simulations4all.com/simulations/hvac-load-calculator-manual-j) | Heating/cooling loads, envelope inputs, occupancy, ventilation and sizing assumptions. | [Research notes](calculators/hvac-load-calculator.md) |
| [Free Daylight Factor Calculator](https://simulations4all.com/simulations/daylight-factor-calculator) | Daylight factor, glazing transmittance, room geometry, obstructions and sky assumptions. | [Research notes](calculators/daylight-factor-calculator.md) |
| [Free Indoor Air Quality & Ventilation Calculator](https://simulations4all.com/simulations/indoor-air-quality-ventilation-calculator) | Outdoor-air supply, occupancy, pollutant sources and ventilation effectiveness. | [Research notes](calculators/indoor-air-quality-ventilation.md) |
| [Free Building Humidity & Mold Risk Explorer](https://simulations4all.com/simulations/building-humidity-mold-risk-explorer) | Moisture balance, relative humidity, surface temperatures and condensation conditions. | [Research notes](calculators/building-humidity-mold-risk.md) |
| [Building Energy Model Comparator](https://simulations4all.com/simulations/building-energy-model-comparator) | Comparing energy-model methods, inputs, outputs and uncertainty. | [Research notes](calculators/building-energy-model-comparator.md) |
| [Free Bathroom Exhaust Effectiveness Explorer](https://simulations4all.com/simulations/bathroom-exhaust-effectiveness-explorer) | Moisture removal, exhaust flow, make-up air, runtime and room mixing. | [Research notes](calculators/bathroom-exhaust-effectiveness.md) |
| [Free Energy Star Score Estimator](https://simulations4all.com/simulations/energy-star-score-estimator) | Energy benchmarking, eligible building types, climate normalization and required consumption data. | [Research notes](calculators/energy-star-score-estimator.md) |
| [Free Home Energy Audit Simulator: Free DIY Energy Assessment Calculator](https://simulations4all.com/simulations/home-energy-audit-simulator) | Household energy use, envelope/system improvements, savings estimates and retrofit comparisons. | [Research notes](calculators/home-energy-audit-simulator.md) |
| [Free Gym CO2 & Humidity Build-Up Simulator](https://simulations4all.com/simulations/gym-co2-humidity-buildup-simulator) | Time-varying occupancy/activity, CO2 generation, moisture generation and ventilation. | [Research notes](calculators/gym-co2-humidity.md) |

The catalogue above is published by **Simulations4All**. The supplied "Free"
labels are retained as titles, not independently verified availability claims.

## Additional interaction reference

On **17 September 2026**, the user supplied
[Airflow + Thermal Simulator](https://totallaw1.github.io/airflow-simulator/).
An isolated browser inspection found direct wall/door/window/fan tools,
indoor/outdoor temperature controls, explicit Run/Reset, and temperature,
velocity, pressure and smoke display modes. This is useful interaction
reference for immediate graphical feedback instead of text-only switches.

The page attributes its fluid method to Stable Fluids. That statement and its
automatic cooling advice were not independently benchmarked here; animated
colour or a method name is not evidence of calibrated room performance.
HomePlanner should keep its actual edited project as the source, distinguish
quantities and use independently implemented/validated methods rather than
copying this page or substituting its example room.

## Review checklist

For each reference:

1. Inspect the article and live calculator separately, recording controls,
   outputs, units, defaults, limits and reproducible example scenarios.
2. Identify equations, primary sources, model assumptions and validation
   evidence; distinguish observed behavior from promotional claims.
3. Compare with HomePlanner's documented
   [building physics](../analysis/building-physics.md),
   [environment workspace](../analysis/environment-analysis.md) and
   [design guidance](../design/design-guidance.md) before proposing additions.
4. Record reusable existing behavior, missing capabilities, required project
   inputs and numerical reference cases in a reviewed gap plan.
5. Keep exploratory estimates separate from regulatory compliance, equipment
   design, professional assessments and rating-system certification. Implement
   independently rather than copying third-party code or presentation.

## Cross-tool integration decision (8 October 2026)

Do not implement nine unrelated calculators. Reuse the project's current
geometry and introduce a few explicitly scoped numerical modules, each with
its own method, inputs, units, uncertainty and acceptance evidence:

| Reference | Proposed reusable capability | Prerequisites and prohibited shortcut |
| --- | --- | --- |
| HVAC loads | Surface/airflow/gain load ledger | Design conditions, exposed boundaries, whole-assembly U, separate sensible/latent quantities; not a Manual J or equipment-selection claim |
| Daylight factor | Separate photometric overcast-sky adapter | Sensor plane, sky, optics/reflections and reference fixtures; not relabeled geometric sky access |
| IAQ/ventilation | Source-resolved well-mixed contaminant transport | Delivered outdoor flow, volume, pollutant-specific units and schedules; not ACH alone or universal CO2 safety |
| Humidity/mold | Properties, then surface condensation screening | Surface state and vapor pressure; dynamic material exposure is a separate model, not PsychroLib alone |
| Energy comparator | Versioned scenario comparison | Held-fixed/changed-input manifest, common units/coverage and area basis; not Appendix G/LEED certification |
| Bathroom exhaust | Bounded post-event dilution scenario | Delivered fan flow, makeup-air state and control/runtime; not wet-surface drying or duct sizing |
| ENERGY STAR estimator | Utility normalization and eligible benchmark context | Complete bills, source factors and area/use/region; reject imitation official scores |
| Home audit | Interacting retrofit packages | Actual boundaries, baseline, tariffs, weather and uncertainty; not sum-of-independent savings or a professional audit |
| Gym CO2/humidity | Activity/occupancy scenario over transport modules | Source-rate assumptions, separate CO2/moisture states and explicit control; not an unresolved commercial ventilation rule |

**Proposed order:** establish shared scenario/provenance and unit validation;
add independently testable property/transport and screening modules; then use
validated engine-backed loads/daylight/annual energy for stronger comparisons.
The AI geometry milestone need not wait for all these studies, and optional
screens must not be mistaken for completed external-engine gates.

Every result should retain metric/method version, units, project/room/surface
references, exact input fingerprint, period/design condition, source provenance,
coverage/unknowns and numerical evidence. A scalar missing because its method
is unsupported stays unavailable, not zero, a passing status or a ranking bonus.
Different evidence levels must not be combined into an unexplained "home score."

### Review of the other research notes

- [Sun-path research](sunpath.md) remains an independently scoped historical
  study. These nine sources do not validate its solar algorithms, annual PV,
  glare or lighting claims; solar/irradiance must not become automatic HVAC or
  daylight inputs without a reviewed adapter.
- [Toolchain research](building-analysis-toolchain.md) retains the selected
  engine/version and translator gates. Library availability does not implement
  the article's formulas, validate its outputs or transfer its compliance claims.
- This catalog and all nine dedicated notes now identify proposed integration
  contracts and numerical edge cases. The original live-control observations
  are not retroactively relabeled as fresh execution tests.

See [the gap plan](../plans/building-performance-gap-review.md),
[the architecture roadmap](../plans/building-performance-roadmap.md) and
[AI candidate evaluation](../plans/ai-floor-plan-generator.md) for the associated
delivery and ranking boundaries. These are documentation changes only.
