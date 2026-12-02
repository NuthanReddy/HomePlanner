# Airflow metrics and what-if boundaries

Reviewed 10 October 2026 against primary sources.

## Evidence

- [ASHRAE Standard 55](https://www.ashrae.org/technical-resources/bookstore/standard-55-thermal-environmental-conditions-for-human-occupancy)
  considers temperature, radiation, humidity, airspeed, activity and clothing.
  There is no universal room-speed band establishing an "optimal home".
  HomePlanner therefore uses explicitly selected exploratory speed targets,
  not comfort certification from a depth-averaged field.
- [ASHRAE 62.2](https://www.ashrae.org/technical-resources/bookstore/standards-62-1-62-2)
  covers dwelling-unit ventilation, local exhaust and source control.
  A natural-wind snapshot is not proof of residential compliance.
- [CDC airborne removal](https://www.cdc.gov/infection-control/hcp/environmental-control/appendix-b-air.html)
  gives source-free, perfectly mixed exponential removal. Its healthcare ACH
  table is not a residential target. At ACH `n`, ideal 90/95/99% dilution times
  are `-60*ln(1-f)/n` minutes. One time constant removes 63.2%, not all air;
  exact 100% removal has no finite time in this model.
- [NIST CONTAM documentation](https://www.nist.gov/publications/contam-user-guide-and-program-documentation-version-34)
  distinguishes airflow from inter-zone contaminant transport and exposure.
  Transfer air is not automatically clean outdoor air.

## Implemented metric interpretation

Use actual usable-cell area, not cell counts, for speed-band fractions and
area-weighted speed percentiles. Show evaluated-area percentage separately.
Unavailable fields are unknown, never zero. Direct outdoor ACH excludes
internal transfer; whole-house outdoor ACH counts exterior inflow once.

An ideal multizone dilution reference can propagate normalized initial excess
`C_i(0)=1` in every included room with outside excess zero and no continuing
sources. Each room is assumed perfectly mixed with constant supplied volume
and the solved steady directed flows:

`V_i*dC_i/dt = sum(Q_j_to_i*C_j) - sum(Q_i_out)*C_i`.

These are declared reference conditions, not measured pollution. The reference
accounts for transfer-air contamination but not turbulent mixing, deposition,
filtration, fans or occupant sources. Report 90/95/99% thresholds, a bounded
time horizon and numerical resolution; never safe re-entry or full flushing.

## Window comparisons

Compare only valid hosted moves/resizes against the same weather, operating
state and boundary assumptions. Re-solve the network and field; keep missing
fields visible and leave the saved design unchanged. A move on one facade
can redistribute the potential field without changing pressure-network flow.
At fixed differential pressure, `Q=Cd*A*sqrt(2*abs(deltaP)/rho)` increases
with area but `abs(Q)/A` does not; network pressure redistribution must be
recomputed. Show geometric and operating areas separately, with
`1 m² = 10.7639104167 ft²`. A sampled improvement is not a global optimum,
manufacturer free-area rating or guaranteed year-round benefit.
