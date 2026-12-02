# Building humidity and mold-risk research

Research date: **2026-09-10**. Source:
[Simulations4All Building Humidity & Mold Risk Explorer](https://simulations4all.com/simulations/building-humidity-mold-risk-explorer).

Status: article extracted and embedded calculator inspected.

## Page scope

The page combines psychrometric properties, a steady-state wall temperature and
vapor-pressure profile, a Glaser-method condensation screen, a simplified
VTT/ASHRAE 160-oriented mold index and a steady ventilation moisture balance.
It repeatedly notes that moisture risk depends on temperature, RH, material and
duration, although some marketing language overstates what a simplified tool
can diagnose.

## Observed calculator

Presets: Cold Climate, Hot-Humid, Temperate and Tropical. Material sensitivity:
Very Sensitive, Sensitive, Medium and Resistant. Views: Psychrometric, Wall
Assembly, Mold Risk and Ventilation.

| Input | Default | Range |
| --- | ---: | ---: |
| Indoor temperature / RH | 21 C / 55% | 10-35 C / 20-95% |
| Outdoor temperature / RH | -15 C / 75% | -40-50 C / 20-100% |
| Wall thermal resistance | 3.5 m2 K/W | 0.5-10 |
| Interior / exterior film resistance | 0.13 / 0.04 m2 K/W | 0.04-0.30 / 0.02-0.15 |
| Vapor permeance | 1 perm | 0.01-10 |
| Exposure duration | 720 h | 1-8,760 |
| Ventilation | 0.5 ACH | 0.1-5 |
| Room volume | 75 m3 | 10-500 |
| Moisture generation | 0.5 kg/h | 0-3 |

There are four chart canvases, a "Find Safe Operating Conditions" action and
report export. Initial result cards showed dew point, interior surface
temperature, condensation yes/no and mold index.

## Stated model

- Saturation vapor pressure uses a modified Antoine/Magnus-style exponential
  expression.
- Dew point is inverted from vapor pressure.
- Humidity ratio is
  `0.62198 * Pv / (Patm - Pv)`.
- Interior surface temperature is
  `Ti - Rsi / (Rsi + Rwall + Rse) * (Ti - To)`.
- The wall screen compares actual and saturation vapor pressure through the
  assembly.
- Mold growth is presented as a sensitivity- and RH-dependent rate integrated
  over exposure time.
- The room moisture balance relates generation to ventilation mass flow and
  indoor/outdoor humidity-ratio difference.

## Review findings

1. **Glaser is steady state.** It omits rain, capillary/liquid transport,
   sorption/storage, construction moisture, solar effects and transient
   reversal. Hygroscopic or complex assemblies need hygrothermal simulation.
2. **One wall R-value is not an assembly.** Layer order, vapor resistance by
   layer, thermal bridges and air leakage determine the actual condensation
   plane.
3. **Mold index is not a diagnosis.** Material sensitivity, surface conditions,
   cleaning, spores and real exposure history are uncertain. It cannot support
   a health conclusion.
4. **Ventilation can add moisture.** ACH alone does not guarantee drying when
   outdoor humidity ratio is high.
5. **Standard claims need exact algorithms.** The article presents a compact
   growth-rate expression; do not label an implementation "VTT" or
   "ASHRAE 160" without reproducing the selected published procedure and
   reference cases.

## HomePlanner relevance

Reuse explicit indoor/outdoor psychrometric states and material layers only
after the project model supports their provenance. A safe initial feature is
surface-temperature/dew-point screening with strong assumptions. Interstitial
condensation and mold-growth predictions should remain expert integrations.

## Implementation analysis and acceptance gates (8 October 2026)

**Expanded-source corrections:** the page's moisture-balance inputs give
225 g/h removal, not 375 g/h. Its saturation equation declares a nonnegative
temperature domain while a later accuracy claim extends to -40 C. Its stated
21 C/60% RH cold-wall example does not establish surface condensation with the
listed film resistances; interstitial interpretation needs missing layer data.
The compact growth formula is not a reproducible full VTT/ASHRAE 160 method.
The synthesis records the equations, arithmetic and primary-source boundaries.

The [expanded-source review](../simulations4all-expanded-review.md) separates the
expanded page's claims from primary psychrometric and mold-model evidence.
Keep three different proposed deliverables:

1. **Air-state properties:** supplied temperature, RH and absolute pressure
   produce humidity ratio, vapor pressure and dew point using a pinned property
   library and explicit SI conventions.
2. **Surface condensation potential:** supplied or independently modeled
   surface temperature and local vapor pressure permit a saturation comparison.
3. **Time-dependent material exposure/mold model:** a separately selected,
   versioned procedure needs surface history and material/decline parameters.

PsychroLib density is already exposed by the
[local Python utility](../../analysis/python-analysis.md). This is not an indoor moisture
balance or a surface-temperature solver. The current sensible RC state is not
an interior wall surface and cannot be silently used as one.

For a bounded, well-mixed, constant-dry-air-mass moisture scenario:
`Mda*dw/dt = Gwater + mdotDa*(wout-w) - removal`.
Use kg dry air for Mda and kg water/kg dry air for w. Require a separate
temperature history to convert w to RH, plus explicit dehumidification,
condensation and storage terms if modeled. Ventilation dries only when the
incoming humidity ratio is lower. At saturation, flag the model boundary;
clipping RH to 100% without a condensate ledger destroys mass conservation.

The article's one-dimensional R/film surface screen needs an explicit distinction
between wall-only resistance and total resistance including films. One bulk
vapor permeance cannot identify multiple layer interfaces or bridge temperatures.
Do not label a local cold-surface comparison "Glaser analysis" without the
layered vapor/thermal method and its temporal assumptions.

**Release evidence:** property-reference fixtures at known pressure; water/ice
and zero-RH handling; dry/humid outdoor-air cases; no-source/no-flow invariance;
surface exactly at/above/below dew point; and missing-surface unavailable state.
Any later mold index must reproduce the chosen method's published cases and
drying/decline history, not only cross an arbitrary RH threshold. No mold-free,
health-safe or WUFI-equivalence label is justified by these screens.

## Historical page-content coverage (10 September 2026)

The page guides the reader through the psychrometric, wall-assembly,
mold-risk and ventilation views, preset selection, material sensitivity,
exposure duration and the “find safe operating conditions” action. It
explains the difference between dew point, surface temperature, vapor
pressure, condensation and accumulated mold index.

The learning activities cover cold-climate condensation, material sensitivity,
ventilation optimization and wall-R-value changes. Applications and reference
tables discuss typical moisture generation, material RH sensitivity and
climate design conditions. The article contrasts simple RH thresholds with a
time-dependent mold index and discusses ERV/HRV effects, insulation placement
and why ventilation can either remove or introduce moisture.

The page includes common-mistake guidance, an FAQ, references, citation
instructions and verification material. Its claims are retained as
article-attributed claims; they are not treated as proof that the compact
Glaser or mold-index implementation reproduces EN ISO 13788, VTT or ASHRAE
160 in full.
