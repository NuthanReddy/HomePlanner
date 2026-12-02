# Bathroom exhaust effectiveness research

Research date: **2026-09-10**. Source:
[Simulations4All Bathroom Exhaust Effectiveness Explorer](https://simulations4all.com/simulations/bathroom-exhaust-effectiveness-explorer).

Status: article extracted and live calculator inspected. This page states its
scope more carefully than most reviewed references.

## Page scope

The calculator is an educational well-mixed, isothermal post-shower dilution
scenario. The user supplies a starting RH and **delivered** exhaust airflow. It
does not generate shower moisture or calculate psychrometric humidity ratio,
duct/static-pressure loss, infiltration, condensation, surface drying or mold.

The article cites ASHRAE 62.2-2022 values while explicitly noting that a 2025
edition exists and that the screen is not current-code compliance.

## Observed calculator

Presets: Half-Bath, Standard Bath, Master with Tub and Large with Shower+Tub.

| Input | Default | Range/options |
| --- | ---: | --- |
| Room L / W / H | 8 / 5 / 8 ft | 4-20 / 3-15 / 7-12 |
| Delivered exhaust | 80 CFM | 0-200 |
| Fan power / sound | 30 W / 1.5 sones | 10-120 / 0.3-6 |
| Strategy | Timer | Timer, humidistat, occupancy, continuous |
| Timer | 20 min | 5-60 |
| RH target | 55% | 40-70% |
| Door undercut / width | 0.75 / 30 in | 0-2 / 24-36 |
| Makeup-air / initial RH | 40 / 95% | 20-70 / 20-99% |
| Occupancy event duration | 10 min | 0-30; adds five-minute post-run |
| Daily events | 2 | 0-6 |
| Playback speed | 1x | 0.25-4x |

The tool has play/pause/stop animation, a main dilution canvas, a strategy
comparison canvas and HTML report export. Result cards show volume, delivered
ACH, the 62.2-2022 airflow reference, geometric door opening/check, time to
target RH, a sone-reference check and target outcome.

## Stated model

- `ACH = 60 * Q / V`, with Q in CFM and V in ft3.
- `RH(t) = RHa + (RH0 - RHa) * exp(-Q * t / V)`.
- Reach time:
  `t = V / Q * ln((RH0 - RHa) / (RHtarget - RHa))`.
- If target is at/below makeup-air RH, no finite ventilation-only result is
  reported.
- Door geometry is reported but deliberately does not generate a CFM derating.
- Strategy energy uses entered fan watts, runtime/event assumptions and a
  displayed $0.15/kWh scenario tariff.

## Review findings

1. The exponential use of RH is only defensible under the page's equal-
   temperature passive-scalar assumption. A general moisture model must use
   humidity ratio/mass.
2. Wet surfaces and continuing evaporation often control real drying after the
   air initially clears; the result is not a bathroom drying time.
3. Delivered airflow must come from measurement or an installed-condition fan
   curve. Box CFM and door-gap area are not delivered CFM.
4. Sound and airflow references are edition- and test-condition-specific.
5. An RH target does not establish mold safety, material dryness or compliance.

## HomePlanner relevance

This is a strong candidate for a deliberately bounded educational scenario.
HomePlanner should connect room volume and an explicit delivered airflow while
keeping initial/makeup RH user supplied. A later psychrometric model must be a
separate capability, not an invisible reinterpretation of this equation.

## Implementation analysis and acceptance gates (8 October 2026)

**Expanded-source confirmation:** the current article retains delivered-flow,
post-shower, isothermal scope. Its worked example evaluates to 5.197 minutes
and its daily continuous-fan energy uses 1440 minutes, not the displayed
60-minute horizon. HVI confirms the cited door-clearance advice, not an airflow
derating formula. The cited 62.2-2022 addendum is a dated reference with
qualifications, not automatically the current edition or local law.

See the [expanded-source review](../simulations4all-expanded-review.md) for the
new expansion evidence and primary-source checks. Retain the page's narrow
post-event air-dilution scope rather than promising bathroom drying.

Use current clear air volume and explicit **delivered** exhaust; supply the
replacement-air state, which may be hallway air rather than outdoor air.
The shared airflow scenario does not derive fan delivery from a rated CFM or
door gap. A fan/duct/network model is a separate feature.

A proposed scalar run must distinguish these cases:

- Initial RH already meets the target: time to target is zero.
- Positive exhaust and `makeupRH < targetRH < initialRH`: the logarithmic time
  is finite under constant, equal-temperature, well-mixed assumptions.
- Target equals makeup RH while starting above it: approach is asymptotic,
  not a finite successful runtime.
- Target below makeup RH, or no exhaust while initially above target: no
  achievable ventilation-only time under the declared model.
- Warmer/cooler makeup air, ongoing evaporation or saturation: the simple RH
  exponential is unsupported; require a separate moisture/temperature model.

Fan controls need a state machine: start event, timer duration, optional
humidistat hysteresis, stop rule and simulation horizon. Continuous fan energy
uses actual daily runtime, not daily event count multiplied by an arbitrary
window. Proposed energy is `powerW * runtimeHours / 1000` kWh; tariffs have
currency, date and unit, and exclude space-conditioning impacts unless modeled.

**Release evidence:** the analytical cases above, unit-consistent ACH, a fan-off
interval, humidistat chattering prevention, bounded runtime and separate
air-clearing/energy outputs. Do not return "safe" from an RH target or borrow
an unverified ASHRAE edition's fan/sound thresholds as local compliance.

## Historical page-content coverage (10 September 2026)

Unlike the longer calculator pages, this page is intentionally compact. Its
full content is organized around the quick answer, scope definition, inputs
and assumptions, makeup-air and duct discussion, runtime/energy comparison,
worked example, non-claims, references, verification notes and citation
guidance. It explains how to select a bathroom preset, enter delivered CFM,
set a target RH and compare timer, humidistat, occupancy and continuous
strategies.

The worked example and strategy comparison are illustrative scenarios. The
page repeatedly separates room-air dilution from wet-surface drying,
psychrometrics, duct design, code compliance and mold diagnosis. Related
simulation links are included for broader IAQ, airflow and HVAC analysis.
