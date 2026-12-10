import test from 'node:test';
import assert from 'node:assert/strict';
import { createCloudStore } from '../public/cloud.js';

/** 필요한 메서드만 흉내 낸 메모리 Supabase 클라이언트 */
function fakeClient() {
  const tables = { profiles: [], saved_recipes: [] };
  const state = { user: null, signIns: 0, fail: null };
  let sequence = 0;

  function from(name) {
    const q = { action: 'select', filters: [], single: false };
    const builder = {
      select: () => builder,
      order: () => builder,
      insert: (rows) => Object.assign(q, { action: 'insert', rows: [rows].flat() }) && builder,
      update: (patch) => Object.assign(q, { action: 'update', patch }) && builder,
      delete: () => Object.assign(q, { action: 'delete' }) && builder,
      eq: (column, value) => q.filters.push([column, value]) && builder,
      single: () => Object.assign(q, { single: true }) && builder,
      then(resolve) {
        if (state.fail && q.action !== 'select') return resolve({ data: null, error: state.fail });
        const match = (row) => q.filters.every(([column, value]) => row[column] === value);
        let result;
        if (q.action === 'insert') {
          result = q.rows.map((row) => ({ id: `id${(sequence += 1)}`, created_at: new Date().toISOString(), ...row }));
          tables[name].push(...result);
        } else {
          result = tables[name].filter(match);
          if (q.action === 'update') result.forEach((row) => Object.assign(row, q.patch));
          if (q.action === 'delete') tables[name] = tables[name].filter((row) => !match(row));
        }
        return resolve({ data: q.single ? result[0] : result, error: null });
      },
    };
    return builder;
  }

  const auth = {
    getSession: async () => ({ data: { session: state.user && { user: state.user } }, error: null }),
    signInAnonymously: async () => {
      state.signIns += 1;
      state.user = { id: 'u1', is_anonymous: true };
      return { data: { user: state.user }, error: null };
    },
  };
  return { from, auth, tables, state };
}

const recipe = (title = '달걀말이') => ({
  title,
  minutes: 15,
  difficulty: 'easy',
  ingredients: [{ name: '달걀', have: true }],
  steps: ['익힌다'],
});

test('처음 저장할 때만 익명 계정을 만들고, 다시 불러와도 유지된다', async () => {
  const client = fakeClient();
  const store = createCloudStore(client, null);
  await store.load();
  assert.equal(client.state.signIns, 0);
  const profile = await store.createProfile('민수', { excluded: ['땅콩'] });
  await store.saveRecipe(profile.id, recipe(), ['달걀']);
  assert.equal(client.state.signIns, 1);

  const reopened = createCloudStore(client, null);
  await reopened.load();
  assert.deepEqual(reopened.current().excluded, ['땅콩']);
  assert.equal(reopened.recipes(profile.id)[0].recipe.title, '달걀말이');
  assert.equal(reopened.account().anonymous, true);
});

test('중복 저장을 막고 메모·삭제·백업 복원이 동작한다', async () => {
  const store = createCloudStore(fakeClient(), null);
  const { id } = await store.createProfile('a');
  await store.saveRecipe(id, recipe(), []);
  await assert.rejects(store.saveRecipe(id, recipe(), []), /이미 저장/);
  await store.updateMemo(id, store.recipes(id)[0].savedId, '메모');
  const backup = store.parseBackup(store.exportProfile(id));
  const copy = await store.importAsNew(backup);
  assert.equal(copy.nickname, 'a (2)');
  assert.equal(store.recipes(copy.id)[0].memo, '메모');
  assert.deepEqual(await store.importMerge(copy.id, backup), { added: 0, skipped: 1 });
  await store.deleteRecipe(id, store.recipes(id)[0].savedId);
  assert.equal(store.recipes(id).length, 0);
  await store.deleteProfile(id);
  assert.equal(store.profiles().length, 1);
});

test('서버 오류는 안내 문구로 바꾸고 캐시를 바꾸지 않는다', async () => {
  const client = fakeClient();
  const store = createCloudStore(client, null);
  const { id } = await store.createProfile('a');
  client.state.fail = { message: 'recipe_limit' };
  await assert.rejects(store.saveRecipe(id, recipe(), []), /100개까지/);
  assert.equal(store.recipes(id).length, 0);
});

test('설정이 없으면 저장 기능이 꺼진다', async () => {
  const store = createCloudStore(null);
  await store.load();
  assert.equal(store.available, false);
  await assert.rejects(store.createProfile('a'), /설정되지 않았어요/);
});
