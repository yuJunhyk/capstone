import test from 'node:test';
import assert from 'node:assert/strict';
import { comparisonGeometry, ReportComparisonMap } from '../js/report/ReportComparisonMap.js';

const row=(id,location,sales,shops,isCurrent=false)=>({id,name:id,location,isCurrent,metrics:{sales:{value:sales,period:'2026.06',status:'미제공'},shops:{value:shops,period:'2026.06',status:'미제공'}}});
const rows=[row('현재',[129,35],100,0,true),row('주변',[129.01,35.01],200,50),row('결측',[129.02,35.02],null,null),row('좌표없음',null,0,0)];

test('3D 기둥은 원값 비례 높이이며 0·결측·좌표 없음은 구별한다',()=>{
  const before=JSON.stringify(rows),sales=comparisonGeometry(rows,'sales'),shops=comparisonGeometry(rows,'shops');
  assert.equal(sales.columns.features.length,2);
  assert.equal(sales.columns.features[1].properties.height/sales.columns.features[0].properties.height,2);
  assert.equal(shops.columns.features.length,1);
  assert.equal(shops.points.features[0].properties.available,1);
  assert.equal(shops.points.features[0].properties.height,0);
  assert.equal(shops.points.features[2].properties.available,0);
  assert.notEqual(shops.points.features[0].properties.color,shops.points.features[2].properties.color);
  assert.deepEqual(sales.bounds,[[129,35],[129.02,35.02]]);
  assert.equal(comparisonGeometry([row('없음',null,null,null)],'sales').bounds,null);
  assert.equal(JSON.stringify(rows),before);
});

class Node extends EventTarget {
  constructor(dataset={}) {super();this.dataset=dataset;this.attributes={};this.classList={toggle(){}};this.strong={};this.open=false;}
  setAttribute(key,value){this.attributes[key]=value;}
  removeAttribute(key){delete this[key];}
  querySelector(){return this.strong;}
}
function fixture() {
  const status=new Node(),image=new Node(),canvas=new Node(),title=new Node(),period=new Node(),table=new Node();
  const buttons=['sales','shops'].map(mapMetric=>new Node({mapMetric})),cards=rows.map((_,i)=>new Node({mapRow:String(i)}));
  const host={parentElement:{querySelector:s=>s==='.hp-map-status'?status:table},querySelector:s=>({'.hp-comparison-canvas':canvas,'.hp-comparison-print':image,'[data-map-title]':title,'[data-map-period]':period}[s]),querySelectorAll:s=>s==='[data-map-metric]'?buttons:cards};
  return {root:{querySelector:()=>host},status,image,canvas,title,period,table,buttons,cards};
}

test('토글은 지도·표시·인쇄를 같이 바꾸며 닫기는 자원과 대기 작업을 정리한다',async()=>{
  const keys=['window','document','ResizeObserver','maplibregl'],previous=Object.fromEntries(keys.map(k=>[k,globalThis[k]]));
  const maps=[],markers=[],observers=[];
  class MapMock extends EventTarget {
    constructor(){super();this.sources={};this.scrollZoom={disable(){}};maps.push(this);}
    on(t,f){this.addEventListener(t,f);} off(t,f){this.removeEventListener(t,f);} once(t,f){this.addEventListener(t,f,{once:true});}
    addSource(id,s){this.sources[id]={...s,setData(data){this.data=data;}};} getSource(id){return this.sources[id];}
    addLayer(){} addControl(){} fitBounds(){} resize(){} easeTo(options){this.center=options.center;}
    loaded(){return true;} getCanvas(){return {toDataURL:()=>`data:image/png;base64,${this.sources['comparison-columns'].data.features.length}`};}
    remove(){this.removed=true;}
  }
  globalThis.window=new EventTarget();globalThis.document={createElement:()=>new Node()};
  globalThis.ResizeObserver=class {constructor(){observers.push(this);} observe(){} disconnect(){this.disconnected=true;}};
  globalThis.maplibregl={Map:MapMock,NavigationControl:class{},Marker:class {constructor(){markers.push(this);}setLngLat(){return this;}addTo(){return this;}remove(){this.removed=true;}}};
  try {
    const f=fixture(),report={nearbyComparison:{rows,industry:'전체 업종'}},controller=new ReportComparisonMap(f.root,report);
    maps[0].dispatchEvent(new Event('load'));maps[0].dispatchEvent(new Event('idle'));
    assert.equal(f.image.src,'data:image/png;base64,2');
    f.buttons[1].dispatchEvent(new Event('click'));
    assert.equal(f.buttons[1].attributes['aria-pressed'],'true');assert.equal(f.buttons[0].attributes['aria-pressed'],'false');
    assert.equal(f.cards[0].strong.textContent,'0개');assert.equal(f.cards[2].strong.textContent,'미제공');
    assert.equal(f.title.textContent,'업소 수 · 개');assert.equal(f.image.hidden,true);
    assert.equal(maps[0].sources['comparison-columns'].data.features.length,1);
    const printing=controller.preparePrint();maps[0].dispatchEvent(new Event('idle'));await printing;
    assert.equal(f.image.src,'data:image/png;base64,1');
    window.dispatchEvent(new Event('beforeprint'));assert.equal(f.table.open,true);
    window.dispatchEvent(new Event('afterprint'));assert.equal(f.table.open,false);
    f.cards[1].dispatchEvent(new Event('click'));assert.deepEqual(maps[0].center,rows[1].location);
    controller.setMetric('sales');const pendingPrint=controller.preparePrint();controller.destroy();await pendingPrint;
    assert.equal(maps[0].removed,true);assert.equal(observers[0].disconnected,true);assert.ok(markers.every(m=>m.removed));
    f.buttons[1].dispatchEvent(new Event('click'));assert.equal(controller.key,'sales');
    const second=new ReportComparisonMap(fixture().root,report);assert.equal(second.key,'sales');second.destroy();
    delete globalThis.maplibregl;
    const fallback=fixture(),absent=new ReportComparisonMap(fallback.root,report);
    assert.match(fallback.status.textContent,/지도를 표시할 수 없습니다/);
    window.dispatchEvent(new Event('beforeprint'));assert.equal(fallback.table.open,true);absent.destroy();assert.equal(fallback.table.open,false);
  } finally {for(const k of keys){if(previous[k]===undefined)delete globalThis[k];else globalThis[k]=previous[k];}}
});
