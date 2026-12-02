export interface HelpItem { label: string; meaning: string }
export interface HelpContent { title: string; purpose: string; instructions: string[]; fields: string[]; items: HelpItem[] }

// Definitions describe the implemented Site scenario, not approval criteria.
export const itemHelp: Readonly<Record<string, string>> = {
  'Gross Plot Area': 'The rectangular area from the entered east–west and north–south dimensions, before road-widening land is deducted. Displayed in square yards.',
  'Net Plot Area': 'The plot area remaining after the modelled road-widening strip is removed. This area selects the retained plot-size rule band. Displayed in square yards.',
  'Open Space': 'The organised-open-space area reserved by this scenario and deducted from the envelope footprint. It is not the total outdoor area around the building.',
  'Plot Coverage': 'Usable footprint divided by net plot area, multiplied by 100. This is the application’s scenario metric, not a separate verified statutory coverage assessment.',
  'Setback & Open-Space Loss': 'The percentage of net plot area unavailable to the usable footprint after applied setbacks and organised-open-space deduction: 100 minus Plot Coverage. Road-widening loss is already excluded from net area.',
  'Total Built-Up Area': 'Usable footprint multiplied by the selected number of scenario floors, in square feet. It does not measure the actual rooms or editable storeys in Design.',
  'Usable Footprint': 'Envelope footprint minus the scenario’s organised-open-space deduction, never below zero. This is a site-level estimate, not net room carpet area.',
  'Envelope Footprint': 'The rectangular area inside the applied north, east, south and west setbacks, before organised open space is deducted.',
  'Required Parking Area': 'The retained scenario parking allowance calculated as a percentage of total built-up area for the selected use. It is an area requirement estimate, not a parking-bay or vehicle-access layout.',
  'Selected Floors': 'The number of habitable floors used for this scenario’s built-up area. Blank Floors to plan uses the modelled maximum. This does not create Design storeys.',
  'Maximum Floors': 'The smaller of the selected height-band/floor-height count and the road-based floor cap, plus any modelled qualifying TDR extra floors. It is a scenario ceiling, not permission.',
  'Road-Based Floor Limit': 'The floor cap selected by the entered road width and Site category, before intersecting it with the height-band count. A high cap value is an internal model ceiling, not a recommendation to build that many floors.',
  'Road-Based Height Limit': 'The road/category height cap in metres used to filter height choices. It must also satisfy the plot and height-row constraints. A high cap value is an internal model ceiling, not an approved height.',
  'TDR Extra Floors': 'Additional scenario floors from the implemented road/plot/TDR branch. Zero means this branch adds none. Qualifying development rights and authority acceptance are not verified here.',
  'Effective Road Width': 'The width used for the retained rule lookup. The current model uses at least 9 m after its narrow-road widening assumption; this is not a measured or already-widened road width.',
  'Road Widening': 'The strip depth deducted from the elected road-facing plot edge, in metres. For an entered road below 9 m, the model uses 4.5 m minus half the entered width. This is a centreline assumption, not a surveyed reservation.',
  'Road Rule Band': 'Zero-based index of the front-setback lookup column: 0 = up to 12 m; 1 = over 12 to 18 m; 2 = over 18 to 24 m; 3 = over 24 to 30 m; 4 = over 30 m. It is not Site Category A/B or a floor count.',
  'Compounded Footprint': 'Usable footprint in the separate 10% side/rear-setback reduction comparison. The front setback is unchanged. When this comparison is inactive, it equals the ordinary usable footprint. Compounding is discretionary and post-facto, not design permission.',
  'Compounding Gain': 'Extra footprint in the compounding comparison: compounded footprint minus ordinary usable footprint, never below zero. A zero gain does not establish eligibility or approval.',
  'Plot facing': 'Select the road-facing edge or both abutting road edges for a corner plot. This controls frontage and setback orientation; it is not a surveyed bearing.',
  'Plot units': 'Display/input units for plot dimensions. Changing between feet and metres preserves physical lengths.',
  'East–west dimension': 'The plot’s east–west extent, along its north and south edges, in the selected plot units.',
  'North–south dimension': 'The plot’s north–south extent, along its east and west edges, in the selected plot units.',
  'Site category': 'B models new-area/approved-layout conditions. A requires the authority’s notified old/built-up-area classification. Do not infer category from the road’s appearance.',
  'Building Use': 'Select individual residential, apartment/group housing or commercial use. The scenario uses this for parking and applicability notes; it does not verify land-use permission.',
  'Floor-to-floor height': 'Vertical spacing in metres used to convert the selected height band into a schematic floor count. It is not the room’s clear ceiling height.',
  'Height band': 'The retained regulatory height row used for setbacks and maximum-floor calculation. Choosing fewer floors does not automatically change this row.',
  'Floors to plan': 'Habitable floor count for area/cost scenarios. Blank uses the calculated maximum; the selected count does not create editable Design floors.',
  'Stilt parking floor — separate from Table III habitable height': 'Adds the selected separate stilt-parking assumption to related cost scenarios. It is not counted as a selected habitable floor.',
  'Use TDR — GO 95 relaxations and qualifying extra floors': 'Enables the retained TDR comparison where its plot, road and height conditions are met. The application does not verify acquired rights or entitlement.',
  'Show 10% side/rear compounding — Rule 26(d)': 'Shows the separate side/rear reduction comparison; it does not reduce the front setback. Disabled for high-rise or custom-setback scenarios. It is not permission to construct a deviation.',
  'Allow setback violations — custom what-if scenario only': 'Uses entered front/rear/left/right setbacks while retaining rule minima for comparison. Values below minima remain visibly non-compliant.',
  'Latitude': 'Applied site north–south coordinate in decimal degrees; north is positive. Device detection fills a draft until Apply.',
  'Longitude': 'Applied site east–west coordinate in decimal degrees; east is positive. Applying coordinates determines the IANA time zone offline.',
  'Weather source': 'Choose an explicitly fetched current model sample or an imported weather time series. Fetching a sample does not replace the imported file or automatically share it with Design.',
  'Outdoor Temperature': 'Modelled outdoor dry-bulb temperature in degrees Celsius from the returned weather-grid sample. This is not a measured room temperature.',
  'Relative Humidity': 'Outdoor water-vapour content relative to saturation at the sample temperature, in percent. It is not the water mass fraction or an indoor moisture prediction.',
  'Surface Pressure': 'Modelled absolute surface pressure in pascals, not sea-level-reduced pressure. It is used with temperature and humidity for the air-property estimate.',
  'Estimated Air Density': 'Calculated moist-air mass per cubic metre from the sample temperature, relative humidity and absolute pressure. It is not a measured indoor density or an airflow solution.',
  'Humidity Ratio': 'Calculated kilograms of water vapour per kilogram of dry air. This differs from relative humidity; it does not model indoor moisture transport.',
  'Vapour Pressure': 'Calculated partial pressure of water vapour in pascals. It is one component of total moist-air pressure, not a room condensation assessment.',
  'Object name': 'A descriptive label for this nearby building or canopy. Saving creates or updates this object; names do not imply measured geometry.',
  'Object height': 'The supplied vertical height in metres above the object’s base. Blank remains unknown; a drawn footprint does not determine height.',
  'Absolute base elevation': 'The object’s base elevation in metres in the shared site elevation frame. It is not an automatically inferred ground level; blank remains unknown.',
  'Beam transmission': 'Fraction from 0 to 1 of a direct beam transmitted through the simplified obstruction: 0 blocks it, 1 transmits it. Blank is unknown, not an assumed tree-species value.',
  'Surrounding extent': 'How far beyond the plot the drawing viewport extends, in metres. It changes the view only; saved objects outside it are retained.',
}

export function itemMeaning(label: string): string | undefined {
  const normalized = normalizeHelpTitle(label)
  if (itemHelp[normalized]) return itemHelp[normalized]
  const base = normalized.replace(/\s*\([^)]*\)$/, '')
  if (itemHelp[base]) return itemHelp[base]
  if (/^(North|East|South|West) road width$/.test(base)) return 'Entered width of the abutting road on this edge, in its own selected units. Leave unknown widths blank; the elected frontage determines the current rule lookup.'
  if (/^(North|East|South|West) road width units$/.test(base)) return 'Units for this road only. Switching feet/metres preserves its physical width independently of the plot and other roads.'
  if (/^(Front|Rear|Left|Right) setback$/.test(base)) return 'Custom distance in metres from the elected road/front, not a fixed compass edge. Below-rule values remain non-compliant; widening, road limits and open-space deductions still apply.'
  return undefined
}

// Navigation help describes the existing surface, not an engineering method.
export const navigationHelp: Readonly<Record<string, string>> = {
  HomePlanner: 'Open a project to work on its Site, Design and studies. Account sign-in and project selection are separate from editing; opening help does not sign in, create or save a project.',
  'My projects': 'Open an account project or create a new one. Last saved refers to the account record. Sign out is available here rather than inside an editor with pending drafts.',
  Site: 'Set the plot, roads, location and environment at their source. Apply drafts before using the resulting Site in Design or analysis. A site scenario is not legal approval.',
  Design: 'Edit the shared project and its active floor. Layout and discipline workbenches use the same project, selection and Undo history. Account Save is separate from editing.',
  Analyze: 'Choose an explicit study of the current project or applied Site. Opening a tab does not calculate, start a CFD job, locate you or fetch weather.',
  Compare: 'This surface is for alternatives to the current plan. Read the current availability message; opening it does not generate or replace a layout.',
  Plot: 'Enter plot dimensions, abutting roads, category, building scenario and location. Apply plot inputs to commit drafts. The drawing shows the applied Site, not unfinished text.',
  Environment: 'Manage shared time, weather and nearby obstructions. Weather retrieval and device location are explicit actions; navigation does not request them.',
  'Regulatory Sources': 'Inspect the sources and applicability notes for the retained site scenarios. Confirm the current rules and site classification with the competent authority.',
  Layout: 'Add or select rooms and components on the actual floor plan. Use Properties for numeric edits. Escape cancels a gesture or field draft; completed changes use shared Undo.',
  Structure: 'Record and review structural intent on the shared project. Read the workbench limitations; schematic coordination is not an engineered adequacy check.',
  Elevations: 'Inspect source-owned elevations and sections of the current project. Drawing/export settings belong to the source view; unapplied forms are not drawing records.',
  Plumbing: 'Manage fixture nodes and service routes on the shared project. Water, waste and storm systems have distinct intent. Read the workbench findings and unsupported sizing limits.',
  Drainage: 'Manage drainage route and level inputs on the current project. Missing levels and gradients remain unknown; geometric coordination is not hydraulic sizing.',
  Electrical: 'Place and inspect electrical points on actual room and wall hosts. This records spatial intent, not electrical sizing or installation certification.',
  Review: 'Inspect the current floor’s schematic placement findings. Read each finding’s basis and limits before applying a fix. Pending Layout drafts are not included in review.',
  Solar: 'Use the applied Site location and civil time for solar charts. The house sunlight section uses the actual Design project. Read each chart’s scope; a solar path is not a room-light measurement.',
  'Wind & windows': 'Weather and wind inputs now belong to Analyze > Airflow. Sharing historical weather with Design is explicit. A wind distribution is not a solved room airflow field.',
  Materials: 'Supply assembly layers and separate glazing inputs. Apply them before sharing with studies. Supplied properties and example comparisons are not measured indoor conditions.',
  Light: 'Study daylight access on the current Design geometry. Inspect the method, sampling plane and opening inputs. Do not interpret geometric access fractions as calibrated lux.',
  Airflow: 'Weather and wind inputs, whole-house opening controls, ventilation metrics and explicit window comparisons share this page. Historical wind distributions are distinct from current weather. Coverage uses your exploratory speed band; ideal mixed dilution is not actual full flushing. The reduced visualization is not validated CFD.',
  'Pressure / CFD': 'Prepare or run the supported pressure/CFD workflow explicitly. Inspect boundary inputs, job state, provenance and conservation diagnostics. The separate expert pressure-network form is not the CFD solver.',
  'Thermal & energy': 'Inspect the reduced thermal workbench and its required zone inputs. Read the supported method and unknown states; a displayed estimate is not calibrated building performance.',
  Ergonomics: 'Explicitly review whole-house activity flows on the authored plan. Real furniture and reviewed equipment links supply endpoints; missing activities stay unknown. Point-route estimates follow usable regions and apertures, not walls or inferred stairs. No ergonomic score or accessibility certification is claimed.',
  Costs: 'Supply rates and review the applied estimate. Blank means unknown; zero is intentional. Retained schedules are reference estimates, not a current fee demand.',
  Utilization: 'Compare the applied plot’s area and split scenarios. A frontage split comparison does not split the project or move rooms.',
  Rooms: 'Click a room tile to add it, or drag the full tile onto the plan. Only its separate arrow opens quantity and default-size settings. Additions preserve existing placements.',
  Components: 'Choose a component and use either click-to-choose then click-on-a-compatible-host, or drag its tile onto the plan. Placed components retain their own dimensions.',
  Settings: 'Inspect floor, wall and planning defaults. Room defaults use feet; the selected-object inspector uses metres. Whole-layout reset is separate from adding an individual room.',
  Library: 'Rooms, Components and Settings show the same live controls. Switching categories does not apply or discard drafts.',
  Properties: 'Inspect the current selected object or use the object chooser. Numeric edits use the existing commit path. Escape discards that field’s draft, not other project work.',
  'Floor plan editor': 'Edit the current project, not a demonstration plan. Fit, zoom, pan and fullscreen change the view only. Save the Design explicitly to persist committed changes to your account.',
  'Editable Room Planner floor plan': 'Select a room, component or wall; drag a movable object or its resize edge. Use Properties for exact values. Fit resets the camera; Pan view separates camera movement from editing. Escape cancels.',
  'Project files': 'Open or export a Room Planner JSON working copy. Import is validated before replacement. Export includes committed geometry, not unapplied drafts; account Save remains a separate action.',
  'Plot Area': 'Area accounting for the applied rectangular Site scenario. Square yards describe plot/open-space areas; these are not surveyed measurements.',
  'Buildable Area': 'Applied site-level building and parking area estimates in square feet. These are separate from the authored Design’s room areas.',
  'Floors & Height': 'Selected scenario floors and the modelled road/height ceilings. These allowances do not create editable storeys or constitute approval.',
  'Roads & Adjustments': 'Road lookup inputs, modelled widening and the separate compounding comparison. Each item below describes the implemented scenario, not legal approval.',
  'Fetched Weather': 'An explicitly requested current outdoor model sample. The values below describe the sample and derived moist-air properties, not indoor conditions or an imported weather time series.',
  Objects: 'Building and Tree immediately enter footprint-drawing mode. Release a drawn footprint or complete the second corner click to save it with a default name and unknown physical properties. Select returns to object selection; clicking a saved object reveals redraw and delete actions.',
}

export function normalizeHelpTitle(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

export function buildHelpContent(title: string, notes: readonly string[], fields: readonly string[], labels: readonly string[] = []): HelpContent {
  const normalized = normalizeHelpTitle(title)
  const uniqueNotes = [...new Set(notes.map(normalizeHelpTitle).filter(Boolean))]
  const purpose = navigationHelp[normalized] ?? uniqueNotes.shift() ??
    (fields.length ? 'This input group collects the values listed below. Use the units and choices shown beside each field. Opening help does not apply these inputs.'
      : 'Inspect this section together with its current state, source and method notes. Opening help does not change inputs, calculate a result or save the project.')
  return {
    title: normalized,
    purpose,
    instructions: uniqueNotes,
    fields: [...new Set(fields.map(normalizeHelpTitle).filter(Boolean))],
    items: [...new Set([...fields, ...labels].map(normalizeHelpTitle).filter(Boolean))]
      .flatMap(label => {
        const meaning = itemMeaning(label)
        return meaning ? [{ label, meaning }] : []
      }),
  }
}
