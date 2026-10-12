/**
 * 화면 부품의 바탕 클래스.
 * 부품은 조립자(App) 하나만 받아서, 다른 부품과 화면 상태를 그 조립자를 거쳐서만 만난다(this.app.<부품>).
 * 부품끼리 서로를 직접 import 하지 않으므로, 한 부품을 고쳐도 다른 부품 파일을 건드릴 일이 줄어든다.
 */
export class Component {
  /** @param {import('../App.js').App} app 부품을 만들고 이어 주는 조립자 */
  constructor(app) {
    this.app = app;
  }

  /** 화면 상태(보는 단위·지표·고른 곳·비교에 담은 곳 등). */
  get state() {
    return this.app.state;
  }
}
