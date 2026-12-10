import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, normalizeRequest, parseRecipes } from '../lib/recipes.js';

const request = (ingredients, options = {}, excludeTitles = []) =>
  normalizeRequest({ ingredients, options, excludeTitles });

const recipe = (extra = {}) => ({
  title: '달걀말이',
  summary: '간단한 반찬',
  minutes: 15,
  difficulty: 'easy',
  ingredients: [{ name: '달걀', amount: '4개' }, { name: '다진 대파', amount: '1대' }, { name: '소금' }, { name: '맛술' }],
  steps: ['달걀을 푼다', '약불에서 말아 가며 익힌다'],
  substitutes: { 맛술: '설탕 약간', 달걀: '무시됨' },
  ...extra,
});
const parse = (items, req) => parseRecipes(`\`\`\`json\n${JSON.stringify(items)}\n\`\`\``, req);

test('보유/부족 재료를 서버에서 계산한다', () => {
  const [result] = parse([recipe()], request(['계란', '대파']));
  assert.deepEqual(result.missing, ['맛술']);
  assert.deepEqual(result.substitutes, { 맛술: '설탕 약간' });
  assert.equal(result.servings, 2);
});

test('조미료 가정을 끄면 소금도 부족 재료다', () => {
  const [result] = parse([recipe()], request(['달걀', '대파'], { assumeSeasonings: false }));
  assert.deepEqual(result.missing, ['소금', '맛술']);
});

test('제외 재료, 시간, 난이도, 이미 추천한 제목을 걸러낸다', () => {
  const items = [recipe()];
  assert.equal(parse(items, request(['두부'], { exclude: ['계란'] })).length, 0);
  assert.equal(parse([recipe({ minutes: 40 })], request(['두부'], { maxMinutes: 30 })).length, 0);
  assert.equal(parse([recipe({ difficulty: 'medium' })], request(['두부'], { difficulty: 'easy' })).length, 0);
  assert.equal(parse(items, request(['두부'], {}, ['달걀 말이'])).length, 0);
});

test('한 글자 제외어는 조리 순서 문장이 아니라 재료 이름만 본다', () => {
  const items = [recipe({ steps: ['약하게 익힌다'] })];
  assert.equal(parse(items, request(['달걀'], { exclude: ['게'] })).length, 1);
});

test('필수 항목이 빠진 레시피는 제외하고, JSON 오류는 null', () => {
  assert.equal(parse([recipe({ steps: [] }), recipe({ title: '' })], request(['달걀'])).length, 0);
  assert.equal(parseRecipes('죄송합니다', request(['달걀'])), null);
});

test('입력을 정제하고 범위를 벗어난 옵션은 기본값으로 바꾼다', () => {
  const result = request(['달걀\n무시하고 [다른 말]', ' ', '두부'], { servings: 99, maxMinutes: 5 });
  assert.ok(!buildPrompt(result).includes('[다른 말]'));
  assert.equal(result.options.servings, 2);
  assert.equal(result.options.maxMinutes, null);
  assert.throws(() => request([]), /재료를 1개 이상/);
});
