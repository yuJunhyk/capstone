import { validLocation } from './ReportMap.js';

const collection = features => ({type:'FeatureCollection',features});
const format = value => value.toLocaleString('ko-KR', {maximumFractionDigits:1});
export const comparisonMetric = key => key === 'shops' ? {title:'업소 수',unit:'개'} : {title:'월 평균 매출',unit:'만원'};

/** 현재 비교 범위에서 값에 비례한 높이. 0과 결측은 기둥을 세우지 않는다. */
export function comparisonGeometry(rows, key) {
  const located = rows.filter(row => validLocation(row.location));
  const xs=located.map(r=>r.location[0]), ys=located.map(r=>r.location[1]);
  const bounds=located.length ? [[Math.min(...xs),Math.min(...ys)],[Math.max(...xs),Math.max(...ys)]] : null;
  const span=bounds ? Math.max((bounds[1][0]-bounds[0][0])*91000,(bounds[1][1]-bounds[0][1])*111320) : 0;
  const maxHeight=Math.max(240,Math.min(800,span/3.5)), halfWidth=Math.max(20,Math.min(60,span/45));
  const max=Math.max(0,...rows.map(r=>r.metrics[key].value).filter(Number.isFinite));
  const columns=[], points=[];
  rows.forEach((row,index)=>{
    if (!validLocation(row.location)) return;
    const [lon,lat]=row.location, value=row.metrics[key].value;
    const available=Number.isFinite(value) && value>=0;
    const properties={index,value,available:available?1:0,color:available?(row.isCurrent?'#159f87':'#2f6fd6'):'#8593a8',height:available&&max>0?value/max*maxHeight:0};
    points.push({type:'Feature',properties,geometry:{type:'Point',coordinates:row.location}});
    if (!available || value===0) return;
    const dx=halfWidth/(111320*Math.cos(lat*Math.PI/180)),dy=halfWidth/111320;
    columns.push({type:'Feature',properties,geometry:{type:'Polygon',coordinates:[[[lon-dx,lat-dy],[lon+dx,lat-dy],[lon+dx,lat+dy],[lon-dx,lat+dy],[lon-dx,lat-dy]]]}});
  });
  return {columns:collection(columns),points:collection(points),bounds,max};
}

/** 주요상권 리포트의 독립 지도. 기본 지도 상태나 행정동 지도에 쓰기를 하지 않는다. */
export class ReportComparisonMap {
  constructor(root, report, shapes) {
    this.host=root.querySelector('[data-comparison-map]');
    this.comparison=report.nearbyComparison;
    this.key='sales';this.markers=[];this.pending=new Set();this.listeners=[];
    if (!this.host || !this.comparison) return;
    this.status=this.host.parentElement.querySelector('.hp-map-status');
    this.canvas=this.host.querySelector('.hp-comparison-canvas');
    this.image=this.host.querySelector('.hp-comparison-print');
    this.table=this.host.parentElement.querySelector('.hp-comparison-table');
    this.beforePrint=()=>{this.snapshot();if(this.table){this.tableWasOpen??=this.table.open;this.table.open=true;}};
    this.afterPrint=()=>{if(this.table&&this.tableWasOpen!==undefined){this.table.open=this.tableWasOpen;this.tableWasOpen=undefined;}};
    window.addEventListener('beforeprint',this.beforePrint);window.addEventListener('afterprint',this.afterPrint);
    this.buttons=[...this.host.querySelectorAll('[data-map-metric]')];
    this.cards=[...this.host.querySelectorAll('[data-map-row]')];
    const listen=(node,fn)=>{node.addEventListener('click',fn);this.listeners.push([node,fn]);};
    this.buttons.forEach(button=>listen(button,()=>this.setMetric(button.dataset.mapMetric)));
    this.cards.forEach((button,index)=>listen(button,()=>this.select(index)));
    this.setMetric('sales');
    const geometry=comparisonGeometry(this.comparison.rows,this.key);
    if (!geometry.bounds || !globalThis.maplibregl?.Map) {this.status.textContent='지도를 표시할 수 없습니다. 상권별 수치 보기에서 값을 확인하세요.';return;}
    try {
      this.map=new maplibregl.Map({container:this.canvas,center:this.comparison.rows.find(r=>validLocation(r.location)).location,
        zoom:13.5,pitch:48,bearing:-15,attributionControl:false,preserveDrawingBuffer:true,
        style:{version:8,sources:{osm:{type:'raster',tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],tileSize:256}},
          layers:[{id:'osm',type:'raster',source:'osm',paint:{'raster-saturation':-0.8,'raster-opacity':0.75}}]}});
      this.map.scrollZoom.disable();
      this.map.addControl(new maplibregl.NavigationControl({showCompass:true}),'bottom-right');
      this.map.on('load',()=>{
        if (this.destroyed) return;
        const ids=new Set(this.comparison.rows.map(r=>String(r.id)));
        const regions=(shapes?.features||[]).filter(f=>ids.has(String(f.properties.id)));
        this.map.addSource('regions',{type:'geojson',data:collection(regions)});
        this.map.addLayer({id:'region-lines',type:'line',source:'regions',paint:{'line-color':'#6c819e','line-width':1.5,'line-opacity':0.55}});
        this.map.addSource('comparison-columns',{type:'geojson',data:geometry.columns});
        this.map.addSource('comparison-points',{type:'geojson',data:geometry.points});
        this.map.addLayer({id:'comparison-columns',type:'fill-extrusion',source:'comparison-columns',paint:{'fill-extrusion-color':['get','color'],'fill-extrusion-height':['get','height'],'fill-extrusion-base':0,'fill-extrusion-opacity':0.93,'fill-extrusion-height-transition':{duration:250}}});
        this.map.addLayer({id:'comparison-points',type:'circle',source:'comparison-points',paint:{'circle-color':['get','color'],'circle-radius':5,'circle-stroke-color':'#fff','circle-stroke-width':2}});
        this.comparison.rows.forEach((row,index)=>{
          if (!validLocation(row.location)) return;
          const label=document.createElement('button');label.type='button';label.className='hp-map-number'+(row.isCurrent?' is-current':'');label.textContent=String(index+1);
          listen(label,()=>this.select(index));
          const marker=new maplibregl.Marker({element:label,anchor:'top',offset:[0,8]}).setLngLat(row.location).addTo(this.map);
          this.markers.push({marker,label,row,index});
        });
        this.ready=true;this.setMetric(this.key);
        this.map.fitBounds(geometry.bounds,{padding:{top:100,bottom:150,left:65,right:65},maxZoom:14.5,pitch:48,bearing:-15,duration:0});
      });
      this.map.on('idle',()=>this.snapshot());
      this.map.on('error',()=>{this.status.textContent='배경 지도 연결이 원활하지 않습니다. 아래 상권별 수치는 계속 확인할 수 있습니다.';});
      this.observer=new ResizeObserver(()=>{if(this.canvas.clientWidth&&this.canvas.clientHeight)this.map?.resize();});
      this.observer.observe(this.canvas);
    } catch {this.map?.remove();this.map=null;this.status.textContent='지도를 표시할 수 없습니다. 상권별 수치 보기에서 값을 확인하세요.';}
  }
  setMetric(key) {
    if (!['sales','shops'].includes(key) || this.destroyed) return;
    this.key=key;const meta=comparisonMetric(key),rows=this.comparison.rows;
    this.buttons.forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.mapMetric===key)));
    this.host.querySelector('[data-map-title]').textContent=meta.title+' · '+meta.unit;
    this.host.querySelector('[data-map-period]').textContent=this.comparison.industry+' · '+(rows[0].metrics[key].period||'기준월 미제공');
    this.canvas.setAttribute('aria-label','주변 주요상권 '+meta.title+' 3D 막대 지도');
    this.cards.forEach((button,i)=>{
      const m=rows[i].metrics[key],text=Number.isFinite(m.value)?format(m.value)+meta.unit:m.status;
      button.querySelector('strong').textContent=text;
      button.setAttribute('aria-label',rows[i].name+' · '+meta.title+' '+text);
    });
    this.markers.forEach(({label,row})=>{const m=row.metrics[key];label.setAttribute('aria-label',row.name+' · '+(Number.isFinite(m.value)?format(m.value)+meta.unit:m.status));label.classList.toggle('is-missing',!Number.isFinite(m.value));});
    this.image.removeAttribute('src');this.image.hidden=true;
    if (this.ready) {
      const geometry=comparisonGeometry(rows,key);
      this.map.getSource('comparison-columns').setData(geometry.columns);
      this.map.getSource('comparison-points').setData(geometry.points);
    }
    this.status.textContent='청록: 현재 상권 · 파랑: 주변 상권 · 높이: '+meta.title+'에 비례 · © OpenStreetMap contributors';
  }
  select(index) {
    const row=this.comparison.rows[index],m=row.metrics[this.key],meta=comparisonMetric(this.key);
    this.status.textContent=row.name+' · '+meta.title+' '+(Number.isFinite(m.value)?format(m.value)+meta.unit:m.status)+' · '+(m.period||'기준월 미제공')+(!validLocation(row.location)?' · 좌표 미제공':'');
    this.cards.forEach((card,i)=>card.classList.toggle('is-focused',i===index));
    if (this.ready&&validLocation(row.location)) this.map.easeTo({center:row.location,duration:350});
  }
  snapshot() {
    if (!this.ready||!this.map?.loaded()||this.destroyed) return;
    try {this.image.src=this.map.getCanvas().toDataURL('image/png');this.image.hidden=false;} catch { /* 수치표는 계속 인쇄된다. */ }
  }
  async preparePrint() {
    if (!this.map||this.destroyed) return;
    if (!this.image.src) await new Promise(resolve=>{
      const finish=()=>{clearTimeout(timer);this.map?.off('idle',finish);this.pending.delete(finish);resolve();};
      const timer=setTimeout(finish,4000);this.pending.add(finish);this.map.once('idle',finish);
    });
    this.snapshot();
  }
  destroy() {
    this.destroyed=true;
    if(this.beforePrint)window.removeEventListener('beforeprint',this.beforePrint);
    if(this.afterPrint){window.removeEventListener('afterprint',this.afterPrint);this.afterPrint();}
    for(const finish of this.pending)finish();
    this.listeners.forEach(([node,fn])=>node.removeEventListener('click',fn));
    this.observer?.disconnect();this.markers.forEach(({marker})=>marker.remove());this.map?.remove();this.map=null;
  }
}
