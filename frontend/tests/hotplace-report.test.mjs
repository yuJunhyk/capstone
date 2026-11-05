import test from 'node:test';
import assert from 'node:assert/strict';
import { HotplaceComparison } from '../js/report/HotplaceComparison.js';
import { ReportRenderer } from '../js/report/ReportRenderer.js';

const metrics = ['sales', 'shops'].map(key => ({key,period:'2026.06'}));
const place = (id, lon = 129, sales = 100, period = '2026.07') => ({
  id, name:id, lon, lat:35, values:{sales:200,shops:10},
  industries:[{code:'cafe',sales,shops:3,period}],
});
const compare = (places, code = 'cafe') => HotplaceComparison.build(places,'a',code,metrics,code ? '카페' : '전체 업종');
test('주변 5곳을 먼저 선정해 결측을 유지하고 먼 유효값으로 채우지 않는다', () => {
  const places=[place('a'),...Array.from({length:6},(_,i)=>place(String(i),129+(i+1)/100,i===0?null:100))];
  const before=JSON.stringify(places), result=compare(places);
  assert.deepEqual(result.rows.map(r=>r.id),['a','0','1','2','3','4']);
  assert.equal(result.rows[1].metrics.sales.status,'미제공');
  assert.ok(Math.abs(result.rows[1].distanceKm-0.9108568)<0.0001);
  assert.equal(JSON.stringify(places),before);
});
test('0·다른 달·없는 업종·없는 기준월을 구분하고 2026-07과 2026.07은 같은 달이다', () => {
  const places=[place('a'),place('b',129.01,0),place('c',129.02,80,'2026.08'),place('d',129.03),place('e',129.04,50,'2026-07')];
  places[3].industries=[];
  const rows=compare(places).rows;
  assert.equal(rows[1].metrics.sales.value,0);
  assert.equal(rows[2].metrics.sales.status,'기준월 다름');
  assert.equal(rows[2].metrics.sales.value,null);
  assert.equal(rows[3].metrics.sales.value,null);
  assert.equal(rows[4].metrics.sales.value,50);
  assert.equal(compare([place('a',129,10,null)]).rows[0].metrics.sales.status,'기준월 미제공');
});
test('거리 동률은 ID순이며 잘못된 좌표는 제외한다', () => {
  const result=compare([place('a'),place('c',129.01),place('b',129.01),place('z',null)]);
  assert.deepEqual(result.rows.map(r=>r.id),['a','b','c']);
  assert.equal(result.excludedCoordinates,1);
  const missing=compare([place('a',null),place('b')]);
  assert.equal(missing.coordinateAvailable,false);
  assert.equal(missing.rows.length,1);
});
test('전체 업종은 원래 전체 값과 지표 기준월을 유지한다', () => {
  const r=compare([place('a'),place('b',129.01)],null);
  assert.equal(r.rows[0].metrics.sales.value,200);
  assert.equal(r.rows[0].metrics.sales.period,'2026.06');
});

const sample = () => ({unit:'hotplace',industry:'카페',records:[{id:'a',name:'<가&상권>',address:'시험',indicators:[]}],
  nearbyComparison:compare([place('a'),place('b',129.01,0)]),
  hotplaceDetails:[{name:'<가&상권>',floating:{period:'2026.07',days:[0,null,20,15,15,25,25],hours:[10,20,20,20,20,10],weekday:50,weekend:50}}],
  hotplaceDays:[['월','mon'],['화','tues'],['수','wed'],['목','thur'],['금','fri'],['토','sat'],['일','sun']],
  hotplaceHours:[['05~09시','firstHour'],['09~12시','secondHour'],['12~14시','thirdHour'],['14~18시','fourthHour'],['18~23시','fifthHour'],['23~05시','sixthHour']],
  hotplaceMeta:{sample:false},hotplaceVisitPeriod:'2025.07~2026.06', mainAreas:[{name:'참고동',area:{living:{visit:[0,null,10],visit_avg:3,peak:2}}}]
});
test('주요상권: 빈 12개월·성별 그림 제거, 상권명/행정동 출처/요일 이름 유지', () => {
  const html=new ReportRenderer().render(sample());
  assert.ok(!html.includes('최근 12개월 방문활동'));
  assert.ok(!html.includes('선택지역'));
  assert.ok(!html.includes('mr-donut-empty'));
  assert.ok(!html.includes('mr-age-empty'));
  assert.ok(html.includes('&lt;가&amp;상권&gt;'));
  assert.ok(html.includes('참고동'));
  assert.ok(html.includes('2025.07~2026.06'));
  assert.ok(!html.includes('firstHour'));
  assert.ok(html.includes('성별·연령별 방문객 자료는 미제공'));
  assert.ok(html.includes('유동인구 비중 0%'));
  assert.ok(html.includes('유동인구 비중 미제공'));
  assert.ok(!html.includes('<b>가상 자료</b>'));
  assert.ok(html.includes('선택업종'));
  assert.ok(html.includes('상권 안 전체 업종'));
  assert.ok(!html.includes('비중이 큰 상권입니다'));
});
test('가상 자료는 안내 유지, 누락·유효범위 밖 비중은 0으로 바꾸지 않는다', () => {
  const report=sample();report.hotplaceMeta.sample=true;
  report.hotplaceDetails[0].floating.days=[101,-1];
  const html=new ReportRenderer().render(report);
  assert.ok(html.includes('<b>가상 자료</b>'));
  assert.ok(!html.includes('width:101%'));
  assert.ok(!html.includes('width:-1%'));
});

test('방문객 형태 변경: 세로 막대·꺾은선·도넛, 시간대 결측 사이를 연결하지 않는다', () => {
  const report=sample();
  report.hotplaceDetails[0].floating.hours=[10,0,null,20,30,40];
  const html=new ReportRenderer().render(report);
  assert.ok(html.includes('hp-plot-column'));
  assert.ok(html.includes('hp-plot-line'));
  assert.ok(html.includes('hp-donut-ring'));
  assert.equal((html.match(/<line class="hp-plot-line"/g)||[]).length,3);
  assert.ok(!/NaN|Infinity|height="-/.test(html));
  assert.ok(html.includes('실제 시간 길이는 서로 다릅니다'));
});

test('주중·주말 도넛: 반올림은 도형만 보정하고 결측·0·불완전 합계는 원형을 만들지 않는다', () => {
  const report=sample(), float=report.hotplaceDetails[0].floating;
  float.weekday=71.5;float.weekend=28.6;
  const html=new ReportRenderer().render(report);
  assert.ok(html.includes('71.5<small>%</small>'));
  assert.ok(html.includes('28.6<small>%</small>'));
  const arcs=[...html.matchAll(/stroke-dasharray="([\d.]+) ([\d.]+)"/g)].map(m=>+m[1]);
  assert.ok(Math.abs(arcs.reduce((a,b)=>a+b,0)-100)<1e-9);
  for (const pair of [[null,50],[0,0],[10,20]]) {
    [float.weekday,float.weekend]=pair;
    assert.ok(!new ReportRenderer().render(report).includes('hp-donut-ring'));
  }
  float.weekday=50;float.weekend=50;
  assert.ok(new ReportRenderer().render(report).includes('주중·주말 동일'));
});

const summaries = html => [...html.matchAll(/<div class="mr-note">([\s\S]*?)<\/div>/g)].map(m=>m[1]);
test('업종 변화: 미확보 패널 제거, 확보한 전년동월 비교와 실제 0만 표시한다', () => {
  const report=sample();
  let html=new ReportRenderer().render(report);
  assert.ok(!html.includes('개·폐업 현황'));
  assert.ok(!html.includes('최근 1년 업종 증감'));
  assert.ok(!html.includes('업종 구성 및 변화'));
  report.industryHistory=[{industry_name:'<카페>',previous_period:'2025.07',current_period:'2026.07',previous:66,current:60}];
  html=new ReportRenderer().render(report);
  assert.ok(html.includes('업종 구성 및 변화'));
  assert.ok(html.includes('&lt;카페&gt; 업소 수 변화'));
  assert.ok(html.includes('6개 감소'));
  assert.ok(html.includes('-9.1%'));
  report.industryHistory[0].previous=0;
  html=new ReportRenderer().render(report);
  assert.ok(html.includes('60개 증가'));
  assert.ok(html.includes('전년 0개'));
  assert.ok(!/NaN|Infinity/.test(html));
});
test('강조 박스: 같은 월 유효 후보만 순위를 요약하며 동률·0·후보 부족을 구분한다', () => {
  const report=sample();
  report.nearbyComparison=compare([place('a'),place('b',129.01,100),place('c',129.02,200),place('d',129.03,999,'2026.08')]);
  let notes=summaries(new ReportRenderer().render(report)).join(' ');
  assert.ok(notes.includes('월 평균 매출은 <b>100만원</b>으로, 비교 가능한 3개 상권 중 <b>공동 2위</b>'));
  assert.ok(!notes.includes('999'));
  report.nearbyComparison=compare([place('a',129,0)]);
  notes=summaries(new ReportRenderer().render(report)).join(' ');
  assert.ok(notes.includes('월 평균 매출은 <b>0만원</b>입니다.'));
  assert.ok(!notes.includes('1개 상권 중'));
});

test('강조 박스: 부가 설명 대신 데이터 요약, 기준은 하단의 접힌 설명에만 둔다', () => {
  const report=sample();
  report.hotplaceDetails[0].floating.days=[10,10,10,10,10,30,20];
  const html=new ReportRenderer().render(report), notes=summaries(html).join(' ');
  assert.ok(notes.includes('토요일 (30%)'));
  assert.ok(!/분모|참고값|기준월|미제공|통신사|현재 파일|실제 시간 길이/.test(notes));
  assert.ok(html.includes('<details class="hp-data-notes"><summary>집계·비교 기준 보기'));
  assert.ok(html.includes('평균의 분모는 미확인'));
  assert.ok(!notes.includes('자료 미제공'));
});

test('요약: 일부 결측은 최대를 단정하지 않고, 전체 0·동률·업종 선택을 정확히 표현한다', () => {
  const report=sample(), float=report.hotplaceDetails[0].floating;
  float.days=[10,null,20,20,10,20,20];float.hours=[null,null,null,null,null,null];
  let notes=summaries(new ReportRenderer().render(report)).join(' ');
  assert.ok(!notes.includes('가장 높습니다'));
  float.days=[0,0,0,0,0,0,0];
  report.mainAreas[0].area.living.visit=[1,2,2];
  report.mainAreas[0].visitBusanAverage=0;
  report.composition=[{name:'<가&상권>',scope:'<카페>',allTotal:20,rows:[{name:'<카페>',value:2}]}];
  notes=summaries(new ReportRenderer().render(report)).join(' ');
  assert.ok(notes.includes('모든 구간에서 <b>0%</b>로 같습니다'));
  assert.ok(notes.includes('1시·2시 (2명)</b>에 공동으로 가장 높습니다'));
  assert.ok(notes.includes('전체 점포의 <b>10%</b>'));
  assert.ok(notes.includes('&lt;카페&gt;'));
  assert.ok(!notes.includes('점포가 가장 많은 업종'));
  assert.ok(!/NaN|Infinity|부산 평균의/.test(notes));
});

test('상권 환경: 4개 공통 지표와 상권 순위, 행정동 참고값을 구분한다', () => {
  const report=sample(), record=report.records[0];
  record.indicators=[{key:'access',value:49.1,rank:44,sample_count:55,period:'2026.07~09'}, {key:'station',value:385}, {key:'walk_slope',value:1.7}];
  report.mainAreas[0].values={stops:8.5,routes:28.2,access:99,station:999,steep:80,route_slope:90};
  const html=new ReportRenderer().render(report);
  const env=html.split('hp-environment-layout')[1].split('</section>')[0];
  assert.equal((env.match(/class="mr-kpi mr-tone-/g)||[]).length,4);
  for (const text of ['정류장','버스 노선','8.5개','28.2개','참고동 참고','385m','1.7%','주요상권 55곳 중','44위','--access-score:49.1']) assert.ok(env.includes(text),text);
  for (const text of ['가파른 길','역까지 경사','999m','--access-score:99','부산 206']) assert.ok(!env.includes(text),text);
  assert.ok(env.includes('&lt;가&amp;상권&gt;'));
});

test('상권 접근성 게이지: 0과 결측·범위 밖 값, 잘못된 순위를 구분한다', () => {
  for (const value of [0,100,null,-1,101]) {
    const report=sample();report.records[0].indicators=[{key:'access',value,rank:99,sample_count:55}];
    const env=new ReportRenderer().render(report).split('hp-environment-layout')[1].split('</section>')[0];
    assert.equal(env.includes('class="hp-access-gauge"'),value===0||value===100);
    assert.ok(env.includes('순위 미제공'));
    assert.ok(!env.includes('99위'));
    assert.ok(!/NaN|Infinity/.test(env));
  }
});
