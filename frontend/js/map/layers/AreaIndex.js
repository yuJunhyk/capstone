/**
 * 동네 코드 → 상세 자료의 한 줄(areas). 분석 색칠이 동네마다 값을 찾을 때 쓴다.
 * 상세 자료가 새로 읽히면 찾기표를 다시 만든다.
 */
export class AreaIndex {
  #source = null;
  #byId = new Map();

  /** @param {import('../../App.js').App} app */
  constructor(app) {
    this.app = app;
  }

  /** 상세 자료(commercial_context.json). 아직 읽지 못했으면 null. */
  get data() {
    return this.app.context?.data || null;
  }

  /** 그 동네의 상세 자료. 없으면 null. */
  of(id) {
    const data = this.data;
    if (!data) return null;
    if (this.#source !== data) {
      this.#source = data;
      this.#byId = new Map((data.areas || []).map(a => [a.id, a]));
    }
    return this.#byId.get(id) || null;
  }
}
