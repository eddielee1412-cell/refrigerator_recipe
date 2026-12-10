import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIngredients } from '../lib/ingredients.js';

test('코드블록으로 감싼 응답에서 배열을 추출한다', () => {
  assert.deepEqual(parseIngredients('```json\n["달걀","우유"]\n```'), ['달걀', '우유']);
});

test('공백, 중복, 문자열이 아닌 값, 긴 값을 제거한다', () => {
  const input = JSON.stringify([' 대파 ', '대 파', '', 3, null, '가'.repeat(21), '두부']);
  assert.deepEqual(parseIngredients(input), ['대파', '두부']);
});

test('최대 50개로 제한한다', () => {
  const input = JSON.stringify(Array.from({ length: 60 }, (_, i) => `재료${i}`));
  assert.equal(parseIngredients(input).length, 50);
});

test('빈 배열은 빈 목록, 형식 오류는 null', () => {
  assert.deepEqual(parseIngredients('[]'), []);
  assert.equal(parseIngredients('재료를 찾을 수 없습니다'), null);
  assert.equal(parseIngredients('[달걀, 우유]'), null);
  assert.equal(parseIngredients(null), null);
});
