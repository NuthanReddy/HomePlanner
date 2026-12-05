import { aiFeet, aiSquareFeet, type AIPlan } from './ai-plans'

export interface AIPlanPreviewCardProps {
  plan: AIPlan
  index: number
  selected: boolean
  showVastu: boolean
  onSelect(): void
}

export function AIPlanPreviewCard({ plan, index, selected, showVastu, onSelect }: AIPlanPreviewCardProps) {
  return (
    <article data-selected={selected}>
      <div className="ai-option-head">
        <div>
          <h3>Option {index + 1}</h3>
          <p className="ai-option-sub">
            {plan.accessChecked ? 'Geometry and modeled door connections checked.' : 'Conceptual packing: door access was not checked.'} Not construction or code approval.
          </p>
        </div>
        {plan.metrics.fillRatio !== undefined && (
          <span className="ai-fill-badge">{Math.round(plan.metrics.fillRatio * 100)}% filled</span>
        )}
      </div>
      <div className="ai-preview-frame">
        <svg
          viewBox={`${plan.core.x - .35} ${plan.core.y - .55} ${plan.core.w + .7} ${plan.core.h + .9}`}
          role="img"
          aria-label={`Option ${index + 1} clear room layout`}
        >
          <line x1={plan.core.x} y1={plan.core.y - .18} x2={plan.core.x + plan.core.w} y2={plan.core.y - .18} className="ai-road-line" />
          <text x={plan.core.x + plan.core.w / 2} y={plan.core.y - .34} className="ai-road-label">
            FRONT / ROAD ({plan.directions?.N ?? 'N'})
          </text>
          <rect x={plan.core.x} y={plan.core.y} width={plan.core.w} height={plan.core.h} className="ai-core" />
          {plan.passageRegions?.map((region, i) => (
            <g key={`passage-${i}`}>
              <rect
                x={region.x}
                y={region.y}
                width={region.w}
                height={region.h}
                className={plan.corridorRole === 'edge' ? 'ai-corridor ai-corridor-edge' : 'ai-corridor'}
              />
              <text
                x={region.x + region.w / 2}
                y={region.y + region.h / 2}
                transform={region.h > region.w * 1.6 ? `rotate(-90 ${region.x + region.w / 2} ${region.y + region.h / 2})` : undefined}
                className="ai-corridor-label"
              >
                {plan.corridorRole === 'edge' ? 'Open corridor' : 'Passage'}
              </text>
            </g>
          ))}
          {plan.rooms.map(room => {
            const cx = room.rect.x + room.rect.w / 2
            const cy = room.rect.y + room.rect.h / 2
            const short = room.label
              .replace(' Room', '')
              .replace('Master Bedroom', 'Bed 1')
              .replace('Other Bedroom', 'Bed')
              .replace('Bathroom', 'Bath')
              .replace('Staircase', 'Stair')
            const dim = `${aiFeet(room.rect.w).toFixed(0)}×${aiFeet(room.rect.h).toFixed(0)}'`
            const horizStair = room.type === 'staircase' && room.rect.w >= room.rect.h
            const treads = room.type === 'staircase'
              ? [1, 2, 3, 4, 5].map(step => {
                  const t = step / 6
                  return horizStair
                    ? { x1: room.rect.x + room.rect.w * t, y1: room.rect.y + .06, x2: room.rect.x + room.rect.w * t, y2: room.rect.y + room.rect.h - .06 }
                    : { x1: room.rect.x + .06, y1: room.rect.y + room.rect.h * t, x2: room.rect.x + room.rect.w - .06, y2: room.rect.y + room.rect.h * t }
                })
              : []
            return (
              <g key={room.id}>
                <rect
                  x={room.rect.x}
                  y={room.rect.y}
                  width={room.rect.w}
                  height={room.rect.h}
                  className={`ai-room ai-room-${room.type}${room.liftEnclosure === 'open' ? ' ai-room-lift-open' : ''}`}
                />
                {treads.map((line, idx) => <line key={`t-${idx}`} {...line} className="ai-stair-tread" />)}
                {room.type === 'lift' && (
                  <>
                    <line x1={room.rect.x} y1={room.rect.y} x2={room.rect.x + room.rect.w} y2={room.rect.y + room.rect.h} className="ai-lift-x" />
                    <line x1={room.rect.x + room.rect.w} y1={room.rect.y} x2={room.rect.x} y2={room.rect.y + room.rect.h} className="ai-lift-x" />
                  </>
                )}
                <text x={cx} y={cy - .14} className="ai-room-name">{short}</text>
                <text x={cx} y={cy + .20} className="ai-room-dim">{dim}</text>
              </g>
            )
          })}
          {plan.doors?.map(door => (
            <line
              key={door.id}
              className="ai-door-line"
              x1={door.start.x}
              y1={door.start.y}
              x2={door.end.x}
              y2={door.end.y}
              stroke="#0f766e"
              strokeWidth=".13"
              strokeLinecap="round"
            >
              <title>Door: {door.roomId} → {door.targetRoomId ?? 'outside'}</title>
            </line>
          ))}
        </svg>
      </div>
      <dl className="ai-metrics-grid">
        <div><dt>Room area</dt><dd>{aiSquareFeet(plan.metrics.usableAreaM2).toFixed(1)} ft²</dd></div>
        <div><dt>Outer wall</dt><dd>{aiFeet(plan.metrics.exteriorExposureM).toFixed(1)} ft</dd></div>
        <div><dt>Outer rooms</dt><dd>{plan.metrics.exteriorRoomCount}</dd></div>
        <div><dt>Tier</dt><dd>Pareto {(plan.paretoRank ?? 0) + 1}</dd></div>
      </dl>
      {plan.directions && (
        <p className="ai-meta-line">
          Geographic directions: top {plan.directions.N}, right {plan.directions.E}, bottom {plan.directions.S}, left {plan.directions.W}.
        </p>
      )}
      <p className="ai-meta-line">
        {aiSquareFeet(plan.metrics.usableAreaM2).toFixed(1)} ft² room area; {aiFeet(plan.metrics.exteriorExposureM).toFixed(1)} ft exterior-wall exposure.{' '}
        {plan.corridorRole === 'none'
          ? 'Direct Living frontage entry; green spans: actual hosted door openings.'
          : plan.corridorRole === 'edge'
            ? 'Ochre dashed: open front-edge corridor; green spans: actual hosted door openings.'
            : 'Ochre: connected internal passage; green spans: actual hosted door openings.'}
      </p>
      <p className="ai-meta-line">
        Kitchen/bath centre-distance proxy:{' '}
        {plan.metrics.plumbingDistanceM === null ? 'unknown (no kitchen)' : `${aiFeet(plan.metrics.plumbingDistanceM).toFixed(1)} ft`}. Seed {plan.seed}.
      </p>
      {showVastu && (
        <p className="ai-meta-line">
          Vastu direction penalty: {plan.metrics.vastuPenalty?.toFixed(3)} (lower is preferred; geographic placement guidance only).
        </p>
      )}
      <button
        type="button"
        className={selected ? 'primary ai-select-btn' : 'ai-select-btn'}
        aria-pressed={selected}
        onClick={onSelect}
      >
        Select option {index + 1}
      </button>
      <details className="ai-schedule">
        <summary>Room schedule and assumptions</summary>
        <ol>
          {plan.rooms.map(room => (
            <li key={room.id}>
              {room.label}: {aiFeet(room.rect.w).toFixed(2)} × {aiFeet(room.rect.h).toFixed(2)} ft, {aiSquareFeet(room.areaM2).toFixed(2)} ft²
            </li>
          ))}
        </ol>
        <ul>{plan.warnings.map((warning, i) => <li key={i}>{warning}</li>)}</ul>
        <p>
          Preview shows clear room rectangles, not a construction drawing. Exterior exposure and centre distances are geometric proxies; no measured ventilation, lighting or pipe route follows.
        </p>
      </details>
    </article>
  )
}
