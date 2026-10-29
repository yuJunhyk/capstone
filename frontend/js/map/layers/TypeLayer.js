import { ClassLayer, hoursText } from './ClassLayer.js';

/** 동네 유형(임시 기준): 낮에 그 동네에 있는 사람의 주거·직장·방문 몫으로 나눈 종류. */
export class TypeLayer extends ClassLayer {
  key = 'type';
  name = '동네 유형';
  short = '유형';
  listKey = 'types';
  countsKey = 'type_counts';
  areaHelp = '카드에는 그 안에서 가장 많은 동네 유형과 그 동네 수를 적습니다';
  // 주거·업무·방문·업무와 방문·혼합(중립 회색)
  colors = ['#2a78d6', '#eb6834', '#1baf7a', '#4a3aa7', '#b8c2c8'];

  get tone() {
    return '#0f7f86';
  }

  description() {
    const rule = this.areas.data?.living?.type_rule;
    if (!rule) return '';
    return `낮${hoursText(rule.day_hours)}에 있는 사람 가운데 직장 몫이 ${rule.work_cut}% 이상이면 업무, 방문 몫이 ${rule.visit_cut}% 이상이면 방문, 둘 다면 업무·방문. 둘 다 아니고 주거 몫이 ${rule.res_cut}% 이상이면 주거, 나머지는 혼합 · 2025.07~2026.06 평균`;
  }
}
