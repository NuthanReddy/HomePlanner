import type { EvaluationPart } from './native-api'

type Metric = {key:string;label:string;unit?:string;divisor?:number}
const groups:{title:string;tone:string;metrics:Metric[]}[]=[
  {title:'Plot Area',tone:'plot',metrics:[
    {key:'gross_area_m2',label:'Gross Plot Area',unit:'sq yd',divisor:.83612736},
    {key:'net_area_m2',label:'Net Plot Area',unit:'sq yd',divisor:.83612736},
    {key:'open_space_m2',label:'Open Space',unit:'sq yd',divisor:.83612736},
    {key:'coverage_percent',label:'Plot Coverage',unit:'%'},
    {key:'lost_percent',label:'Setback & Open-Space Loss',unit:'%'},
  ]},
  {title:'Buildable Area',tone:'building',metrics:[
    {key:'built_up_m2',label:'Total Built-Up Area',unit:'sq ft',divisor:.09290304},
    {key:'usable_m2',label:'Usable Footprint',unit:'sq ft',divisor:.09290304},
    {key:'footprint_m2',label:'Envelope Footprint',unit:'sq ft',divisor:.09290304},
    {key:'parking_required_m2',label:'Required Parking Area',unit:'sq ft',divisor:.09290304},
  ]},
  {title:'Floors & Height',tone:'floors',metrics:[
    {key:'floors',label:'Selected Floors'},
    {key:'max_floors',label:'Maximum Floors'},
    {key:'road_floor_cap',label:'Road-Based Floor Limit'},
    {key:'road_height_cap_m',label:'Road-Based Height Limit',unit:'m'},
    {key:'tdr_extra_floors',label:'TDR Extra Floors'},
  ]},
  {title:'Roads & Adjustments',tone:'adjustments',metrics:[
    {key:'effective_road_m',label:'Effective Road Width',unit:'m'},
    {key:'widening_m',label:'Road Widening',unit:'m'},
    {key:'road_band',label:'Road Rule Band'},
    {key:'compounded_usable_m2',label:'Compounded Footprint',unit:'sq ft',divisor:.09290304},
    {key:'compounding_gain_m2',label:'Compounding Gain',unit:'sq ft',divisor:.09290304},
  ]},
]

export function PlotResults({value}:{value:EvaluationPart|undefined}) {
  if(!value)return <p role="status">Waiting for the applied Python evaluation.</p>
  return <div className="plot-results">
    <p className="plot-result-status"><strong>{value.status==='computed'?'Computed Scenario — Not Approval':
      value.status==='prerequisites'?'Plot Inputs Needed':'Scenario Cannot Fit'}</strong></p>
    {value.non_compliant===true&&<p role="status" className="plot-result-warning">Non-compliant custom setbacks are active. This scenario is not permission to construct.</p>}
    {groups.map(group=>{
      const metrics=group.metrics.filter(metric=>Object.hasOwn(value,metric.key))
      if(!metrics.length)return null
      return <section key={group.tone} className={`plot-result-group result-${group.tone}`} aria-label={group.title}>
        <h3>{group.title}</h3>
        <dl>{metrics.map(metric=>{
          const raw=value[metric.key]
          const known=typeof raw==='number'&&Number.isFinite(raw)
          return <div key={metric.key}>
            <dt>{metric.label}</dt>
            <dd>{known?(raw/(metric.divisor??1)).toLocaleString(undefined,{maximumFractionDigits:2}):'Unknown'}
              {known&&metric.unit&&<span className="result-unit"> {metric.unit}</span>}
            </dd>
          </div>
        })}</dl>
      </section>
    })}
    {value.messages.map((message,index)=><p key={index}>{message}</p>)}
  </div>
}
