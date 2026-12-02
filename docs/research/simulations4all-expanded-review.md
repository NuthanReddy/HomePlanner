# Simulations4All full-article methodological review

Reviewed: **8 October 2026**. This document summarizes original analysis, not
copied articles or a claim that HomePlanner implements these calculators.

## Evidence and expansion ledger

All nine article bodies were retrieved through their final reference,
data/provenance and verification sections, not only introductory previews.
The initial Playwright MCP browser attempts failed before navigation because
its profile was already in use. No existing browser was closed. Static HTML
confirmed a "Continue Reading" button on every page.

**Browser recovery succeeded:** on 8 October at 09:20-09:21 UTC, a separate
headless Edge browser with a new disposable context opened all nine URLs.
On **every page**, the accessible button named **Continue Reading** was clicked,
its control changed to **Show Less**, and the post-click article headings and
body were captured through the final reference/verification sections.
All nine expansion checks passed; no occupied browser profile was used.
This verifies expansion, not execution or accuracy of the embedded calculators.

| Article | Full-text sections reviewed |
| --- | --- |
| [HVAC / Manual J](https://simulations4all.com/simulations/hvac-load-calculator-manual-j) | Controls, ranges, five technical subsections, conversions, activities, applications, reference data, FAQ, About the Data, seven verification cases and log |
| [Daylight factor](https://simulations4all.com/simulations/daylight-factor-calculator) | Geometry/optics, DF definition, sky/external/internal components, average formula, activities, reference data, FAQ, eight verification cases and provenance |
| [IAQ and ventilation](https://simulations4all.com/simulations/indoor-air-quality-ventilation-calculator) | Space rates, VRP, CO2 balances, multizone efficiency, heat loads, activities, MERV, mistakes, FAQ and verification table |
| [Humidity and mold](https://simulations4all.com/simulations/building-humidity-mold-risk-explorer) | Psychrometrics, Glaser/VTT descriptions, parameters, six equation groups, activities, material/climate tables, FAQ and verification |
| [Energy comparator](https://simulations4all.com/simulations/building-energy-model-comparator) | Baselines, parameters, degree-day/solar/HVAC/cost/carbon equations, CBECS, applications, activities, FAQ and verification |
| [Bathroom exhaust](https://simulations4all.com/simulations/bathroom-exhaust-effectiveness-explorer) | Scope, dated exhaust/sound references, dilution equations, makeup air, runtime/energy accounting, worked example, exclusions and verification |
| [ENERGY STAR estimator](https://simulations4all.com/simulations/energy-star-score-estimator) | Site/source factors, heuristic score, activities, benchmarking/solar claims, FAQ, eight verification cases and limitations |
| [Home energy audit](https://simulations4all.com/simulations/home-energy-audit-simulator) | Audit categories, degree days, infiltration, payback, costs, bridges/parallel paths, FAQ and verification |
| [Gym CO2/humidity](https://simulations4all.com/simulations/gym-co2-humidity-buildup-simulator) | Metabolic/latent sources, transient equations, VRP/DCV, defaults, activities, rate table, FAQ, provenance and eight verification cases |

Existing per-tool September control/default observations remain historical.
This review checks article methods and independent arithmetic, not current
calculator execution or empirical accuracy. Publisher "PASS", "Verified" and
error columns do not establish independent validation.

## 1. HVAC load calculator

The article calls the method educational **Manual J-style**, not permit
software. It describes envelope, design temperatures, infiltration, mechanical
ventilation, solar/internal gains, percentage duct penalties and nominal
equipment comparison. Ranges and presets are teaching scenarios, not local
construction/weather recommendations. [HVAC article above: Controls Reference,
How the Simulator Works, About the Data.]

- Its latent formula is **0.68**, not 0.69: `Ql = 0.68*CFM*deltaGrains`;
  sensible load is `1.08*CFM*deltaT_F`. Moisture difference must mean grains
  water/lb dry air. SI needs a coherent mass/property balance, not relabeled
  imperial coefficients.
- `CFM = ACH*volume_ft3/60` is dimensional conversion, not an ACH50-to-operating
  infiltration model.
- ACCA's public Manual J overview describes CLF/CLTD, fenestration, design
  weather, ducts, ventilation, diversity and documentation. It warns against
  mixing Manual J and ASHRAE design-weather datasets. UA arithmetic alone does
  not reproduce the method. [P1]
- Article TC-005 inputs yield
  `100*0.60*110*1.05*0.85 = 5890.5 BTU/h`.
  Its calculated 5891 is rounded consistently; its expected 5899 is not.
  This is an article arithmetic issue, not an observed runtime defect.
- Conversions labeled exact, including 0.293 W per BTU/h, 0.472 L/s per CFM
  and R multiplier 0.1761, are rounded. Preserve internal precision.
- Raising duct load while holding capacity fixed reduces capacity/load ratio;
  the activity's "toward oversized" wording needs clarification.
- Peak load reduction does not establish annual savings or payback.

Require surface-specific boundaries, sensible/latent separation, design-condition
equipment performance, unit fixtures and no double-counted airflows.
Hyderabad needs sourced local design conditions and actual masonry/RCC/glazing,
not merely an SI toggle. [Dedicated contract](calculators/hvac-load-calculator.md)

## 2. Daylight factor

The article defines `DFpercent = 100*Ei/Eo` for a specified overcast sky and
discusses sky, externally reflected and internally reflected components.
Its average expression uses glazing area, transmission, sky angle, maintenance,
frame factor, interior area and average reflectance.

- Radiance distinguishes CIE overcast (`gensky -c`) from uniform cloudy sky
  (`-u`); normalized geometric access is not DF. [P2]
- The sky-angle convention and percent scaling must be specified. Applying a
  frame factor to an area already excluding frames may double-count it.
- Verification case TC-008 maps DF >=2% over 55% of area to an sDA/LEED result.
  A static DF distribution does not contain occupied annual-hour illuminance,
  so this is not valid sDA verification.
- "DF around 3% corresponds to sDA300/50" is a heuristic, not a conversion.
  The cited 2%/5% targets, 0.4 uniformity and +/-20% accuracy are not universal.
- Zero-percent error against a broad range or qualitative inequality is not
  an independently measured numerical error.
- Claims about corner windows eliminating dark regions or height always
  outperforming equal-area width changes depend on geometry and optics.

Keep DF, lux, geometric access, direct-sun hours, sDA, ASE and glare distinct.
Require a workplane, photometric sky, optics/reflections, frame/reveal geometry
and matched reference cases. A fixed exterior 10,000 lux is a scenario, not
Hyderabad annual illumination. [Dedicated contract](calculators/daylight-factor-calculator.md)

## 3. Indoor air quality and ventilation

The article uses `Vbz = Rp*Pz + Ra*Az`, `Voz = Vbz/Ez`, CO2 source/dilution,
simplified multizone efficiency, filters and sensible/latent ventilation loads.
Its office example `2.5*20 + 0.3*200 = 110 L/s` is consistent arithmetic.

- ASHRAE's revised 2025 CO2 position states that CO2 is not an overall IAQ
  indicator; tracer inference needs valid assumptions and reliable inputs.
  Its discussion of 62.1-2022 does not prescribe a universal 1000 ppm safety
  threshold. Later DCV differentials are not equivalent to that threshold. [P3]
- Particulate MERV removal cannot be applied to CO2 as though it removed gas.
  Source-free indoor CO2 tends toward outdoor CO2, not zero, unless the state
  is explicitly outdoor-subtracted.
- With flow in L/s and volume in m3, `ACH = 3.6*flow/volume`; 3600 requires
  prior conversion to m3/s.
- `Ev = 1 + Xs - Zd,max` needs system/diversity/recirculation applicability;
  it is not a general multizone transport solver.
- The article's blanket residential three-storey/four-storey split should not
  become current code. ASHRAE's current overview describes dwelling-unit/use
  scope and 2025 editions; exact applicability needs the controlling edition. [P4]
- Equal temperatures do not eliminate latent load when humidity ratios differ.
- WELL feature-number and threshold claims were not independently established
  from an accessible controlling edition.

Test source-free decay, zero-flow accumulation, source units, outdoor-air versus
total supply, filters leaving CO2 unchanged and latent load at zero delta T.
Humid/polluted intake means more outdoor air is not an unconditional solution.
[Dedicated contract](calculators/indoor-air-quality-ventilation.md)

## 4. Humidity and mold

The article combines state properties, a steady surface-temperature calculation,
Glaser screening, a claimed VTT growth index and a ventilation moisture balance.

- Humidity ratio needs total absolute pressure:
  `w = epsilon*pv/(P-pv)`. PsychroLib uses 0.621945 and explicit water/ice
  saturation expressions; the article uses 0.62198. [P5]
- Its saturation expression declares `T >= 0 C`, but its data section claims
  0.1% agreement from -40 to 50 C. That wider accuracy/domain is not established.
- One wall R and one permeance do not specify layer interfaces, bridges,
  interstitial condensation, drying or transient moisture storage.
- The compact mold-rate formula is insufficient to reproduce VTT/ASHRAE 160
  temperature/material/history dependence, limits and decline behavior.
- Its moisture verification example gives
  `0.5/h * 75 m3 * 1.2 kg/m3 * 0.005 kg/kg = 0.225 kg/h`,
  or **225 g/h removal**, not 375. With 500 g/h generation the residual is
  275 g/h under that same simplified mass basis.
- The "condensation YES" case at indoor 21 C/60% RH, outdoor -20 C and R=1.5
  is not reproducible as surface condensation with the declared films: surface
  temperature is about 17.4-17.8 C, above the approximately 13 C dew point.
  An interstitial interpretation requires additional layer data.
- Ventilation cannot reach a humidity-ratio target below incoming air without
  a separate sink.
- EPA's preventive RH/drying guidance is not a biological growth model or
  medical clearance. [P6]

Separate air properties, surface exposure, moisture transport and material
growth. Hyderabad requires season-specific outdoor moisture and cooled-surface
conditions, not universal cold-climate vapor-barrier rules.
[Dedicated contract](calculators/building-humidity-mold-risk.md)

## 5. Building energy comparator

Three-scenario comparison and end-use explanations are useful UI patterns.
The degree-day, HVAC, US climate, tariff and carbon assumptions remain screens.

- `EUI = annual energy/gross area` needs period, area and site/source basis.
- The printed solar term `Awin*SHGC*Isolar*CDD*8` retains a temperature dimension
  if Isolar is irradiance and CDD is temperature-days. Use irradiance integrated
  over time or a dimensionally specified calibrated coefficient.
- **53.1 kg CO2/MMBtu = 0.0531 kg CO2/kBtu**, not the printed 0.0053.
  Correcting conversion does not validate the factor's geographic/date scope.
- A few values inside wide benchmark ranges do not prove 10-15% agreement
  with hourly simulations.
- Prescriptive tables are not an Appendix G baseline generator; system,
  schedule, rotation and edition rules need their own implementation.
- Generic EUI savings do not establish LEED points. Exact controlling credit
  thresholds were not independently verified.
- Universal geothermal/system savings and guaranteed positive lighting savings
  need matched climate/load/operation evidence.
- CBECS medians, means, modeled baselines and code limits are different quantities;
  benchmark dataset definitions need verification.

Compare controlled differences, allowing intentional geometry changes. Report
totals and intensities, fuel/end-use ledgers, source/year and uncertainty.
[Dedicated contract](calculators/building-energy-model-comparator.md)

## 6. Bathroom exhaust

The current article explicitly limits itself to **post-shower, well-mixed,
isothermal RH dilution with delivered airflow**. It does not model shower
generation, psychrometric transport, duct loss, wet-surface evaporation,
condensation or mold.

For Q in ft3/min and V in ft3:

```text
ACH = 60*Q/V
RH(t) = RHa + (RH0-RHa)*exp(-Q*t/V)
t = V/Q * ln((RH0-RHa)/(RHtarget-RHa))
```

- V=320, Q=80, RH0=95%, RHa=40%, target=55% gives **5.197 minutes**,
  agreeing with the article's 5.20.
- Already-met, finite-reachable, asymptotic/unreachable and zero-flow cases
  need different outputs.
- HVI confirms the cited three-quarter-inch door-clearance guidance, not a
  formula converting clearance to installed CFM. [P7]
- The page names **62.2-2022 Addendum e**, not current-code compliance.
  That source gives 50 CFM demand-controlled and 20 CFM continuous local
  exhaust, with qualified sound categories, static-pressure conditions and
  exceptions. ASHRAE lists a later 2025 edition. [P8, P4]
- Continuous operation displays a 60-minute window but accounts for
  1440 min/day energy; event-controlled modes use declared daily events.
  The $0.15/kWh tariff is a scenario.

Preserve this narrow scope. Air clearing is not material drying or mold safety.
[Dedicated contract](calculators/bathroom-exhaust-effectiveness.md)

## 7. ENERGY STAR estimator

The site's `clamp(100 - 50*sourceEUI/medianEUI, 1, 100)` is a heuristic,
with additional occupancy/hours adjustments not fully specified.

- EPA uses property-specific statistical models with energy, operating
  characteristics and weather; its methods are publicly documented, not the
  article's implied proprietary black box. [P9]
- EPA's **August 2023 US** source-energy reference lists grid electricity 2.80,
  onsite solar/wind 1.00, gas 1.05, oil 1.01, steam/hot water 1.20 and
  **chilled water 0.91**, not the article's 1.00. Country/version matters. [P10]
- A heuristic >=75 cannot be called Certified. Official certification requires
  eligibility, the official score and annual application verification by a
  licensed PE or RA. [P11]
- Source-energy factors represent upstream energy, not carbon emissions factors.
- EPA requires at least twelve full consecutive calendar months and all energy,
  including onsite renewables. "Only report purchased electricity" is incomplete.
  Its main-property-type criteria exclude parking and impose mixed-use rules;
  those should not become an unqualified floor-area rule. [P12]
- Fuel-switching must hold delivered service consistent. The article's example
  yields 935,000 source kBTU with COP 3 versus 1,050,000 before: lower, not higher.

Reuse utility accounting, not imitation scores/certification badges. Do not
apply US peers/factors as Hyderabad residential benchmarks.
[Dedicated contract](calculators/energy-star-score-estimator.md)

## 8. Home energy audit

The article describes degree-day UA, inferred infiltration, efficiency,
parallel paths/bridges, costs and simple payback, not a diagnostic inspection.

- ACH50 and operating ACH differ. A divisor around 15-25 is a rough correlation,
  not measured airflow or a pressure-network solution.
- Degree days require a balance temperature and source/period. They do not
  establish cooling latent/solar dynamics, Manual J or DOE scoring.
- Its steel framing row specifies fraction 0.25, frame R=0.5 and cavity R=13.
  The stated parallel-path equation gives
  `1/(0.25/0.5 + 0.75/13) = 1.793`, not R=3.6.
  Real steel-stud bridging additionally needs a suitable multidimensional method.
- `sum(psi*L*deltaT)` must not double-count bridges already in effective U.
- Broad savings and "80% of the way" statements are not accuracy evidence.
- Simple payback's denominator must be monetary savings per year, not an
  unqualified energy amount. Nonpositive savings do not give finite payback.

Use actual boundaries and recompute combined upgrades; do not sum isolated
savings. Replace US timber/heating/cost assumptions with sourced project
construction, operating conditions and prices.
[Dedicated contract](calculators/home-energy-audit-simulator.md)

## 9. Gym CO2 and humidity

The article describes well-mixed CO2/humidity-ratio states, forward Euler at
10 seconds, activity sources, outdoor-air fraction and CAV/DCV/economizer control.

- **20 versus 7.5 CFM/person remains internally inconsistent**: main discussion,
  example and verification use 20; numbered formula 6 uses 7.5. Resolve category
  and edition from an authoritative table, not majority vote.
- `0.00276*1 MET*1.83 m2 = 0.0050508 L/s`, whereas the resting table lists
  0.074 L/s, about **14.65 times larger**. At 8 MET the formula gives about
  0.0404 L/s versus table 0.589; the verification log uses smaller values.
- The no-flow example of 25 people at 6 MET in 600 m3 reaches 420 to 1000 ppm
  in **7.66 minutes** under that formula, not 12.
- The described `15*13*3` room is **585 m3**, not 600.
- The moisture source needs explicit kg/g, seconds/hours and latent-heat units.
  Its 8-MET example is about 690 g/h while its table gives 580.
  Evaporated moisture is not necessarily total sweat.
- Outdoor air above target humidity ratio cannot meet the target without
  another removal mechanism.
- Forward Euler amplification is `1-Q*dt/V`. Nonoscillatory decay requires
  `Q*dt/V <= 1`; decaying absolute stability requires `<2`. Ten seconds is
  not universally valid across volume/flow controls.
- A CO2 threshold alone establishes neither health safety nor LEED credit. [P3]

Require source-unit fixtures, occupancy events, outdoor-air capacity, temperature
for RH conversion, independent moisture sinks and controlled timestep behavior.
[Dedicated contract](calculators/gym-co2-humidity.md)

## Primary-source register

These sources substantiate only the identified claims, not a complete
implementation of a standard or an Indian jurisdiction review.

| ID | Source | Verified use |
| --- | --- | --- |
| P1 | [ACCA Manual J](https://www.acca.org/standards/technical-manuals/manual-j) | Procedure scope and design-weather warning |
| P2 | [Radiance gensky manual](https://www.radiance-online.org/learning/documentation/manual-pages/pdfs/gensky.pdf) | CIE overcast versus uniform sky |
| P3 | [ASHRAE Indoor Carbon Dioxide position](https://www.ashrae.org/file%20library/about/position%20documents/pd-on-indoor-carbon-dioxide-english.pdf) | 2025 CO2/IAQ and standard-threshold caveats |
| P4 | [ASHRAE 62.1 / 62.2 overview](https://www.ashrae.org/technical-resources/bookstore/standards-62-1-62-2) | Residential/use scope and listed editions |
| P5 | [PsychroLib source](https://psychrometrics.github.io/psychrolib/_modules/psychrolib.html) | Pressure, humidity ratio and phase-dependent saturation |
| P6 | [EPA mold/moisture guide](https://www.epa.gov/mold/brief-guide-mold-moisture-and-your-home) | Prevention guidance, not growth-model validation |
| P7 | [HVI bathroom exhaust guide](https://www.hvi.org/resources/publications/bathroom-exhaust-fans/) | Door-clearance recommendation, not airflow derating |
| P8 | [62.2-2022 Addendum e](https://www.ashrae.org/file%20library/technical%20resources/standards%20and%20guidelines/standards%20addenda/62_2_2022_e_20230428.pdf) | Dated exhaust/sound requirements and qualifications |
| P9 | [EPA score methodology](https://www.energystar.gov/buildings/benchmark/understand-metrics/how-score-calculated) | Statistical, property-specific official scoring |
| P10 | [EPA Source Energy reference](https://portfoliomanager.energystar.gov/pdf/reference/Source%20Energy.pdf) | August 2023 country-specific factors |
| P11 | [EPA certification](https://www.energystar.gov/buildings/building-recognition/building-certification) | Official certification/annual verification |
| P12 | [EPA score criteria](https://www.energystar.gov/buildings/benchmark/understand-metrics/score-criteria) | Energy coverage, renewables and eligibility |

## Access limits and integration

The shared research browser initially could not start; the later isolated
browser completed all nine expansions. The search service returned 401.
Public article and source bodies were obtained through other read-only fetches,
including PDF/text extraction. The USDA mold-study URL returned 502; USGBC
returned unrelated logout content; DOE Home Energy Score retrieval failed.
No exact LEED table, full VTT/ASHRAE 160 algorithm, current Indian eligibility,
local tariff or Hyderabad design weather was verified by those failed accesses.

See [the integration matrix](building-performance.md) and individual notes for
proposed module ownership, numerical edge cases and acceptance gates.
Preserve geometric versus photometric light, pressure flow versus contaminant
transport, and sensible RC versus moisture/annual energy. Convergence,
conservation, comparison with an external solver and physical measurement
validation are different evidence. Nothing here establishes tool parity,
health assurance, engineering certification or application implementation.
