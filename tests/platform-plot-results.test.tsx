import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {PlotResults} from '../src/platform/PlotResults'

test('plot results use legacy area units, named groups and preserve source values',()=>{
  const value={status:'computed' as const,messages:[],gross_area_m2:83.612736,net_area_m2:41.806368,
    built_up_m2:92.90304,usable_m2:9.290304,parking_required_m2:0,coverage_percent:50,
    floors:3,road_height_cap_m:24,effective_road_m:12.19,non_compliant:true}
  const before=structuredClone(value)
  const html=renderToStaticMarkup(createElement(PlotResults,{value}))
  for(const title of ['Plot Area','Buildable Area','Floors &amp; Height','Roads &amp; Adjustments'])
    assert.ok(html.includes(`<h3>${title}</h3>`))
  assert.match(html,/Gross Plot Area<\/dt><dd>100<span class="result-unit"> sq yd/)
  assert.match(html,/Net Plot Area<\/dt><dd>50<span class="result-unit"> sq yd/)
  assert.match(html,/Total Built-Up Area<\/dt><dd>1,000<span class="result-unit"> sq ft/)
  assert.match(html,/Usable Footprint<\/dt><dd>100<span class="result-unit"> sq ft/)
  assert.match(html,/Required Parking Area<\/dt><dd>0<span class="result-unit"> sq ft/)
  assert.match(html,/Plot Coverage<\/dt><dd>50<span class="result-unit"> %/)
  assert.match(html,/Non-compliant custom setbacks/)
  assert.doesNotMatch(html,/gross_area_m2|built_up_m2/)
  assert.deepEqual(value,before)
})
test('unknown areas remain unknown and prerequisite messages stay visible',()=>{
  const html=renderToStaticMarkup(createElement(PlotResults,{value:{
    status:'prerequisites',messages:['Supply plot dimensions.'],built_up_m2:null,gross_area_m2:null,
  }}))
  assert.match(html,/Plot Inputs Needed/)
  assert.match(html,/Gross Plot Area<\/dt><dd>Unknown/)
  assert.match(html,/Total Built-Up Area<\/dt><dd>Unknown/)
  assert.match(html,/Supply plot dimensions/)
})
