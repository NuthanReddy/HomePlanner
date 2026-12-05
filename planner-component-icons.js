(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.HomePlannerComponentIcons=api;
})(typeof globalThis==='object'?globalThis:this,function(){
  'use strict';
  const groups=[
    {label:'Bedroom',types:['bed','cupboard']},
    {label:'Living',types:['sofa','tv']},
    {label:'Dining',types:['dining-table','chair']},
    {label:'Study & office',types:['study-table','workstation','office-chair','projector','table-rack','stool']},
    {label:'Kitchen & utility',types:['kitchen-counter','sink','refrigerator','washing-machine','dishwasher','cooker','microwave']},
    {label:'Bathroom',types:['wash-basin','commode','shower','shower-head','tap']},
    {label:'Openings & comfort',types:['door','window','wall-opening','fan','ac']},
  ];
  const paths={
    bed:'M3 21V7m18 14V7M3 17h18M3 10h18v7H3Zm3 0V5h12v5M7 12h4m2 0h4',
    cupboard:'M4 3h16v18H4ZM12 3v18M9 10v3m6-3v3',
    sofa:'M5 12V6h14v6M3 12h4v6h10v-6h4v8H3Zm2 8v2m14-2v2',
    'dining-table':'M3 7h18v5H3ZM6 12v9m12-9v9M8 3v4m8-4v4',
    'study-table':'M3 9h18v4H3ZM5 13v8m14-8v8M7 3h10v6H7Z',
    chair:'M6 3h12v9H6Zm0 9h12v4H6Zm1 4v6m10-6v6',
    workstation:'M3 10h18v3H3ZM5 13v8m14-8v8M8 3h8v5H8Zm4 5v2',
    'office-chair':'M7 3h10v9H7Zm-2 9h14v4H5Zm7 4v5m-6 0h12M4 9v5m16-5v5',
    projector:'M3 7h18v10H3Zm3 3h4M15 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4M6 17v3m12-3v3',
    'table-rack':'M4 3h16v18H4ZM4 9h16M4 15h16M9 3v6m6 6v6',
    stool:'M5 8h14v4H5Zm2 4-2 9m12-9 2 9M6 17h12',
    sink:'M3 7h18v14H3Zm3 3h12v8H6Zm6-3V3h4v4',
    'wash-basin':'M3 8h18l-3 8H6Zm9 8v5M12 8V3h4v4',
    commode:'M7 3h10v8H7Zm-2 8h14v4a7 7 0 0 1-14 0Zm4 10h6M10 7h4',
    shower:'M5 21V3h8v3m-3 0h6l2 4H8Zm0 8v3m4-3v3m4-3v3',
    'shower-head':'M3 3h9v4m-4 0h8l3 5H5Zm0 9v3m7-3v3m7-3v3M8 16v3m8-3v3',
    tap:'M4 20V10h7V5h6v3h-3v2h6v4h-6v6M7 5h7m-3-3v6',
    'kitchen-counter':'M3 4h18v17H3ZM3 11h18M11 11v10M6 7h3m6 0h3',
    fan:'M12 10c-5-7-9-4-6 1l4 2m4-1c8-1 8-6 2-6l-4 4m0 4c-3 8 2 10 5 5l-3-5M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
    refrigerator:'M5 2h14v20H5ZM5 10h14M8 5v3m0 5v4',
    'washing-machine':'M3 3h18v18H3ZM3 7h18M6 5h1m3 0h1M12 10a4 4 0 1 0 0 8 4 4 0 0 0 0-8',
    dishwasher:'M3 3h18v18H3ZM3 8h18M6 5h1m3 0h6M7 12v5m5-5v5m5-5v5',
    cooker:'M3 3h18v18H3ZM3 10h18M7 6h2m6 0h2M7 14h10v4H7Z',
    microwave:'M2 5h20v14H2ZM5 8h10v8H5Zm13 0h1m-1 4h1m-1 4h1',
    tv:'M3 3h18v14H3Zm9 14v4m-5 0h10',
    ac:'M2 5h20v9H2ZM5 11h14M6 17v4m6-4v4m6-4v4',
    door:'M4 21V3h16v18M4 3l12 4v14H4Zm9 10v2',
    window:'M3 3h18v18H3ZM12 3v18M3 12h18',
    'wall-opening':'M3 3v18h5V9h8v12h5V3M3 6h18',
    room:'M3 3h18v18H3ZM3 9h6V3M15 21v-6h6',
    balcony:'M3 3h18v18H3ZM3 16h18M7 16v5m5-5v5m5-5v5',
    wall:'M3 5h18v14H3ZM3 12h18M8 5v7m8 0v7',
    electrical:'m13 2-8 12h6l-1 8 9-13h-7Z',
  };
  function appendIcon(document,parent,type){
    if(typeof document.createElementNS!=='function')return;
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    svg.setAttribute('focusable','false');svg.setAttribute('data-component-icon',type);
    const path=document.createElementNS(svg.namespaceURI,'path');
    path.setAttribute('d',paths[type]||paths.room);svg.appendChild(path);parent.prepend(svg);
  }
  return {groups,appendIcon};
});
