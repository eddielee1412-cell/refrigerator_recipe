import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, MAX_RECIPES } from '../public/storage.js';

function fakeStorage(limit = Infinity) {
  const map = new Map();
  return {
    map,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      if (value.length > limit) throw new Error('QuotaExceededError');
      map.set(key, String(value));
    },
    removeItem: (key) => map.delete(key),
  };
}

const recipe = (title = '달걀말이') => ({
  id: title,
  title,
  minutes: 15,
  difficulty: 'easy',
  ingredients: [{ name: '달걀', have: true }, { name: '맛술', have: false }],
  steps: ['익힌다'],
});

test('프로필별로 레시피를 분리해 저장하고 다시 열어도 유지된다', () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  const a = store.createProfile('민수', { excluded: ['땅콩'] });
  const b = store.createProfile('지영');
  store.saveRecipe(a.id, recipe(), ['달걀']);
  const reopened = createStore(storage);
  assert.equal(reopened.recipes(a.id).length, 1);
  assert.equal(reopened.recipes(b.id).length, 0);
  assert.equal(reopened.current().id, b.id);
  assert.deepEqual(reopened.profiles()[0].excluded, ['땅콩']);
});

test('중복 저장, 레시피 100개, 프로필 5개 한도', () => {
  const store = createStore(fakeStorage());
  const { id } = store.createProfile('a');
  for (let i = 0; i < MAX_RECIPES; i += 1) store.saveRecipe(id, recipe(`요리${i}`), []);
  assert.throws(() => store.saveRecipe(id, recipe('요리 0'), []), /이미 저장/);
  assert.throws(() => store.saveRecipe(id, recipe('새 요리'), []), /100개까지/);
  for (const name of ['b', 'c', 'd', 'e']) store.createProfile(name);
  assert.throws(() => store.createProfile('f'), /5개까지/);
});

test('메모, 삭제, 프로필 삭제', () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  const { id } = store.createProfile('a');
  const entry = store.saveRecipe(id, recipe(), []);
  store.updateMemo(id, entry.savedId, '가'.repeat(600));
  assert.equal(store.recipes(id)[0].memo.length, 500);
  store.deleteRecipe(id, entry.savedId);
  assert.equal(store.recipes(id).length, 0);
  store.deleteProfile(id);
  assert.equal(store.current(), null);
  assert.ok(![...storage.map.keys()].some((key) => key.startsWith(`fridge.recipes.${id}`)));
});

test('내보낸 백업을 다른 브라우저에서 복원하고 병합 시 중복은 건너뛴다', () => {
  const source = createStore(fakeStorage());
  const { id } = source.createProfile('민수', { excluded: ['새우'] });
  source.saveRecipe(id, recipe(), ['달걀']);
  const content = source.exportProfile(id);

  const target = createStore(fakeStorage());
  const restored = target.importAsNew(target.parseBackup(content));
  assert.equal(restored.nickname, '민수');
  assert.equal(target.recipes(restored.id)[0].recipe.title, '달걀말이');
  assert.deepEqual(target.importMerge(restored.id, target.parseBackup(content)), { added: 0, skipped: 1 });
  assert.equal(target.importAsNew(target.parseBackup(content)).nickname, '민수 (2)');
});

test('잘못된 백업은 거부한다', () => {
  const store = createStore(fakeStorage());
  for (const content of ['{', '[]', '{"app":"other"}',
    '{"app":"fridge-recipe","schemaVersion":1,"profile":{"nickname":"a"},"recipes":[{}]}']) {
    assert.throws(() => store.parseBackup(content), /형식이 올바르지/);
  }
});

test('손상된 데이터는 보관한 뒤 초기 상태로 복구한다', () => {
  const storage = fakeStorage();
  storage.map.set('fridge.profiles', '{깨짐');
  const store = createStore(storage);
  assert.deepEqual(store.profiles(), []);
  assert.equal(store.takeDamaged(), true);
  assert.equal(storage.map.get('fridge.profiles.corrupt'), '{깨짐');
  assert.equal(store.takeDamaged(), false);
});

test('저장이 막혔거나 가득 차면 안내 오류를 낸다', () => {
  const blocked = createStore(null);
  assert.equal(blocked.available, false);
  assert.deepEqual(blocked.profiles(), []);
  assert.throws(() => blocked.createProfile('a'), /저장할 수 없어요/);
  const full = createStore(fakeStorage(10));
  assert.throws(() => full.createProfile('a'), /저장 공간이 부족/);
});
