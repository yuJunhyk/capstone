/* '이 자리 어때요?' 페이지의 상세 자료(/data/commercial_context.json). 기존 화면의 ContextStore 는 기존 화면 요소(업종 선택칸 등)를
   함께 채우므로 이 페이지에서는 같은 파일을 읽어 SpotAnalyzer·SpotPanel 이 쓰는 부분(data·area·hotplace)만 내놓는다. */

/** commercial_context.json 을 읽어 갖고 있는 작은 자료 상자. 메서드 이름과 뜻은 ContextStore 와 같다. */
export class SpotContext {
  /** @type {object|null} commercial_context.json 전체(읽기 전에는 null) */
  data = null;

  /** 파일을 읽는다. 실패하면 오류를 던진다. */
  async load() {
    const r = await fetch('/data/commercial_context.json');
    if (!r.ok) throw Error('commercial_context.json ' + r.status);
    this.data = await r.json();
    return this.data;
  }
  /** 행정동 한 곳의 상세 자료(업종별 점포 수·인구·시간대 방문인구 등). */
  area(id) {
    return this.data?.areas.find(x => x.id === id);
  }
  /** 주요상권 묶음(경계 안 점포·유동인구·도시철도). */
  hotplaces() {
    return this.data?.hotplaces;
  }
  /** 주요상권 한 곳. */
  hotplace(id) {
    return this.hotplaces()?.places.find(p => p.id === id);
  }
}
