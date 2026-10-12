/* 여러 부품이 같이 쓰는 작은 도구 함수. 상태를 갖지 않는다. */

/**
 * id 로 요소를 찾는다.
 * @param {string} id
 * @returns {any}
 */
export const $ = id => document.getElementById(id);

/** 숫자를 한국어 자릿수 표기로 바꾼다. 값이 없으면 '미제공'. */
export const fmt = n => (n == null ? '미제공' : n.toLocaleString('ko-KR'));

/** HTML 에 넣어도 안전하게 특수 문자를 바꾼다. */
export const esc = s =>
  String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
