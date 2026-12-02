import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildHelpContent, navigationHelp, itemMeaning } from '../src/platform/context-help-content'

test('Every current workspace, section and study tab has specific navigation help', () => {
  for (const title of ['HomePlanner','My projects','Site','Design','Analyze','Compare','Plot','Environment','Regulatory Sources',
    'Layout','Structure','Elevations','Plumbing','Drainage','Electrical','Review','Solar','Wind & windows',
    'Materials','Light','Airflow','Pressure / CFD','Thermal & energy','Costs','Utilization','Rooms','Components','Settings']) {
    assert(navigationHelp[title], `Missing contextual explanation for ${title}`);
    assert.equal(buildHelpContent(title, [], []).purpose, navigationHelp[title]);
  }
})

test('Existing section notes remain the authority and are de-duplicated', () => {
  const content = buildHelpContent(' Site Category ', [
    'Category A requires the local body classification.', 'Keep unknown values blank.',
    'Keep unknown values blank.',
  ], ['Use', 'Site category', 'Use']);
  assert.equal(content.title, 'Site Category');
  assert.equal(content.purpose, 'Category A requires the local body classification.');
  assert.deepEqual(content.instructions, ['Keep unknown values blank.']);
  assert.deepEqual(content.fields, ['Use', 'Site category']);
})

test('Missing explanation never invents a calculation, threshold or measured result', () => {
  const content = buildHelpContent('Future panel', [], ['Width (m)']);
  assert.match(content.purpose, /Opening help does not apply/);
  assert.deepEqual(content.fields, ['Width (m)']);
  assert.match(buildHelpContent('Future chart', [], []).purpose, /does not change inputs, calculate/);
})

test('Plot result help defines individual metrics and the zero-based road rule band', () => {
  const labels = ['Gross Plot Area','Net Plot Area','Open Space','Plot Coverage','Setback & Open-Space Loss',
    'Total Built-Up Area','Usable Footprint','Envelope Footprint','Required Parking Area','Selected Floors',
    'Maximum Floors','Road-Based Floor Limit','Road-Based Height Limit','TDR Extra Floors',
    'Effective Road Width','Road Widening','Road Rule Band','Compounded Footprint','Compounding Gain'];
  for (const label of labels) assert(itemMeaning(label), `Missing meaning for ${label}`);
  const content=buildHelpContent('Roads & Adjustments',[],[],labels.slice(-5));
  assert.equal(content.items.length,5);
  assert.match(content.items.find(item=>item.label==='Road Rule Band')!.meaning,/0 = up to 12 m; 1 = over 12 to 18 m/);
  assert.match(itemMeaning('Plot Coverage')!,/Usable footprint divided by net plot area/);
  assert.match(itemMeaning('East–west dimension (ft)')!,/east–west extent/);
  assert.match(itemMeaning('East road width units')!,/this road only/);
});
