import { ClassLayer, hoursText } from './ClassLayer.js';

/** 붐비는 시간대(임시 기준): 저녁 방문인구 ÷ 낮 방문인구로 나눈 종류. */
export class RhythmLayer extends ClassLayer {
  key = 'rhythm';
  name = '붐비는 시간대';
  short = '시간대';
  listKey = 'rhythms';
  countsKey = 'rhythm_counts';
  // 이름표·카드에는 저녁÷낮 비율 대신 종류 이름(낮에 더 붐빔 등)을 적는다. 비율은 범례 설명에만 남긴다.
  areaHelp = '카드에는 그 안에서 가장 많은 붐비는 시간대 종류와 그 동네 수를 적습니다';
  // 낮 쪽 파랑 2단계·비슷(중립 회색)·저녁 쪽 붉은색
  colors = ['#1c5cab', '#86b6ef', '#d9dedf', '#d9604f'];

  get tone() {
    return '#a8405a';
  }

  description() {
    const rule = this.areas.data?.living?.rhythm_rule,
      c = rule?.cuts;
    if (!Array.isArray(c) || c.length !== 3) return '';
    return `저녁${hoursText(rule.evening_hours)} 방문인구 ÷ 낮${hoursText(rule.day_hours)} 방문인구. ${c[0]} 미만은 낮에 크게 몰림, ${c[0]}~${c[1]}은 낮에 더 붐빔, ${c[1]}~${c[2]}은 비슷, ${c[2]} 이상은 저녁에 더 붐빔 · 방문인구는 가게 손님 수가 아님`;
  }
}
