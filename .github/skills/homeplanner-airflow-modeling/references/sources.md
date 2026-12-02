# Airflow sources and evidence boundaries

These are original summaries of primary technical material. Checked dates record
document review, not certification of HomePlanner or its current numerical code.

## 1. NIST — CONTAM

- URL: https://www.nist.gov/services-resources/software/contam
- Checked: 17 Sep 2026.
- Establishes: multizone airflow analysis concerns flow rates and relative zone
  pressures; ventilation distribution and contaminant transport are separate
  engineering questions requiring the appropriate model.
- Limits: NIST's descriptions and validation belong to CONTAM. Using related
  pressure-network ideas does not transfer its contaminant, smoke, exposure or
  ventilation-performance capabilities to another implementation.
- Application: label the selected-room network narrowly. Do not equate direct
  outdoor inflow with complete fresh-air delivery or predict occupant exposure.

## 2. EnergyPlus 25.1 — AirflowNetwork Model

- URL: https://bigladdersoftware.com/epx/docs/25-1/engineering-reference/airflownetwork-model.html
- Publisher/content: EnergyPlus Engineering Reference; public HTML mirror
  published by Big Ladder Software.
- Checked: 17 Sep 2026.
- Establishes: nodes represent pressure, links represent pressure-dependent flow,
  and nodal mass conservation controls convergence. Wind/stack forcing and opening
  elevations/densities are boundary/model inputs. Detailed large-opening models
  distinguish multiple flow directions across one opening.
- Limits: its iterative algorithm, mass-flow units and supported components differ
  from HomePlanner's constant-density, one-way volumetric-orifice contract.
  Its sensible/latent coupling is not implemented merely by using a flow network.
- Application: verify signs and dimensions; with one constant density,
  mass residual is density times volumetric residual. Record solver tolerances and
  failed convergence rather than assuming a plausible-looking arrow is balanced.

## 3. NASA/NPARC Alliance — Examining Spatial (Grid) Convergence

- URL: https://www.grc.nasa.gov/www/wind/valid/tutorial/spatconv.html
- Checked: 17 Sep 2026.
- Establishes: refinement studies compare the same physical problem on multiple
  numerical grids; observed error/order can differ from formal algorithm order.
  Extrapolation needs evidence that the solutions are in an appropriate
  asymptotic range, not just a finer-looking image.
- Limits: CFD verification guidance does not turn an inviscid depth-averaged
  potential field into a viscous/turbulent 3D solution. Small residuals only assess
  solution of the chosen discretized equations.
- Application: retain the analytical uniform-channel check, boundary-flux and
  per-cell conservation checks, and spacing sensitivity. Do not claim a universal
  error bound or measurement validation from one mesh.

## Repository-specific interpretation

### Native weather-assisted estimate sources

The native explicit whole-house Run can fill missing inputs using documented
model assumptions, not verified product or facade values:

- EnergyPlus 25.1
  [AirflowNetwork inputs](https://bigladdersoftware.com/epx/docs/25-1/input-output-reference/group-airflow-network.html#field-building-type)
  restrict surface-average calculation to rectangular exteriors and define
  LowRise height as less than three times both footprint dimensions.
  [The Engineering Reference](https://bigladdersoftware.com/epx/docs/25-1/engineering-reference/airflownetwork-model.html)
  gives Swami/Chandra Cp and `p=Cp*rho*V^2/2`. HomePlanner evaluates Cp at 30-degree
  increments and interpolates; it does not use a tall-building table, concave
  bounding envelope or obstacle-aware coefficients.
  Native Run also offers a disclosed per-floor rectangular approximation for
  rectangular setbacks. Each actual floor exterior uses an isolated-prism Cp;
  this is a HomePlanner heuristic extension, not EnergyPlus validation for
  stepped houses. Step shelter, inter-floor interference and turbulence are
  omitted. Complete rectangular wall coverage and the total-house low-rise
  height bound still apply. Strict constant-envelope mode remains available.
- [EnergyPlus local wind speed](https://bigladdersoftware.com/epx/docs/25-1/engineering-reference/outside-surface-heat-balance.html#local-wind-speed-calculation)
  documents the ASHRAE 2005 terrain power-law exponent/boundary-layer pairs:
  open-country 0.14/270 m, rough 0.22/370 m, city 0.33/460 m, ocean 0.10/210 m.
  A regional weather-model height does not establish its station terrain:
  HomePlanner explicitly labels the open-country weather-reference assumption
  and selected site terrain, with aperture height above ground, not sea level.
- LBL's [Buildings 12 Orifice](https://simulationresearch.lbl.gov/modelica/releases/v12.0.0/help/Buildings_Airflow_Multizone.html#Buildings.Airflow.Multizone.Orifice)
  documents a default discharge coefficient of 0.65 and turbulent exponent 0.5.
  HomePlanner uses only that generic reviewed unscreened-orifice preset for
  missing/managed coefficients. It is not a manufacturer rating or evidence for
  screened/louvered/slanted openings or bidirectional exchange.

The actual current-weather fetch and density computation preserve
[Open-Meteo](https://open-meteo.com/en/docs) unit/reference/provenance fields and
the existing real PsychroLib engine. Historical saved records keep their actual
timestamps. Missing physical heights, adjacency, operation or atmospheric values
remain unknown; applicable manual overrides survive. See the current
[workbench contract](../../../../docs/analysis/airflow/airflow-workbench.md)
and the numerical/controller/native-browser tests for implementation evidence.

The current `HomePlannerAirflowField.run` contract supplies an optional
finite-volume potential-flow estimate driven by the solved opening fluxes.
Its depth is declared clear volume divided by usable area. It does not resolve
receiver height, viscosity/no-slip layers, turbulence, buoyancy, vertical mixing,
jet entrainment, furniture drag, or single-sided exchange.

Use `docs\analysis\airflow\airflow-field.md`, `docs\analysis\airflow\airflow-visualizer.md`,
`docs\analysis\building-physics.md` and their named tests as local implementation evidence.
Re-read current source before changing the actively evolving visual/field APIs.
Independent physical measurements or a separately verified expert solver would
be required for stronger real-building claims; none is implied by these sources.
