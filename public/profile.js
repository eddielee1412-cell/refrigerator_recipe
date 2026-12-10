import { openDetail } from './detail.js';
import { applyOptions, readOptions, renderCards } from './recipes.js';
import { createStore, MAX_BACKUP_BYTES, StoreError } from './storage.js';
import { $, el, metaText, confirmDialog, splitList, toast } from './ui.js';

let browserStorage = null;
try {
  browserStorage = window.localStorage;
} catch {
  // 저장소 접근이 막힌 환경
}
const store = createStore(browserStorage);
let pendingProfile = null; // 닉네임 입력을 기다리는 곳의 resolve

/** 저장소 작업을 실행하고, 실패하면 이유를 알려준다. */
function attempt(action) {
  try {
    action();
    return true;
  } catch (error) {
    if (!(error instanceof StoreError)) console.error(error);
    toast(error instanceof StoreError ? error.message : '저장 중 오류가 발생했어요.');
    return false;
  }
}

/* ---------- 헤더 ---------- */

function renderHeader() {
  const current = store.current();
  $('profile-select').replaceChildren(
    ...store.profiles().map((profile) => {
      const option = el('option', profile.nickname);
      option.value = profile.id;
      option.selected = profile.id === current?.id;
      return option;
    }),
  );
  $('profile-picker').hidden = !current;
  $('open-settings').hidden = !current;
  $('create-profile').hidden = Boolean(current);
  $('import-header').hidden = Boolean(current);
  if (store.takeDamaged()) toast('손상된 저장 데이터를 발견해 읽을 수 있는 항목만 복구했어요.');
}

/** 현재 프로필이 바뀌었을 때 화면 전체를 맞춘다. */
function profileChanged({ apply = true } = {}) {
  renderHeader();
  if (apply) applyOptions(store.current());
  renderCards();
  renderLibrary();
}

/* ---------- 프로필 만들기 ---------- */

function askNickname() {
  if (!store.available) {
    toast('이 브라우저 환경에서는 저장할 수 없어요. 추천 기능은 계속 쓸 수 있어요.');
    return Promise.resolve(null);
  }
  $('nickname').value = '';
  $('nickname-error').textContent = '';
  $('nickname-dialog').showModal();
  return new Promise((resolve) => { pendingProfile = resolve; });
}

function submitNickname(event) {
  event.preventDefault();
  const first = !store.current();
  let profile;
  try {
    // 첫 프로필은 지금 화면에 입력한 조건을 그대로 이어받는다.
    profile = store.createProfile($('nickname').value, first ? readOptions() : {});
  } catch (error) {
    $('nickname-error').textContent = error.message;
    return;
  }
  const resolve = pendingProfile;
  pendingProfile = null;
  $('nickname-dialog').close();
  profileChanged({ apply: !first });
  resolve?.(profile);
}

/* ---------- 저장 ---------- */

export const library = {
  isSaved(recipe) {
    const profile = store.current();
    return Boolean(profile) && store.isSaved(profile.id, recipe);
  },
  async save(recipe, sourceIngredients) {
    const profile = store.current() ?? (await askNickname());
    if (!profile) return false;
    const saved = attempt(() => store.saveRecipe(profile.id, recipe, sourceIngredients));
    if (saved) {
      toast(`'${recipe.title}'을(를) 저장했어요. 이 브라우저에만 보관돼요.`);
      renderLibrary();
    }
    return saved;
  },
};

/* ---------- 설정 ---------- */

function fillSettings() {
  const profile = store.current();
  $('set-nickname').value = profile.nickname;
  $('set-servings').value = String(profile.defaultServings);
  $('set-minutes').value = String(profile.preferredMaxMinutes ?? '');
  $('set-difficulty').value = profile.preferredDifficulty ?? '';
  $('set-excluded').value = profile.excluded.join(', ');
}

function saveSettings() {
  const profile = store.current();
  const ok = attempt(() => store.updateProfile(profile.id, {
    nickname: $('set-nickname').value,
    defaultServings: Number($('set-servings').value),
    preferredMaxMinutes: Number($('set-minutes').value) || null,
    preferredDifficulty: $('set-difficulty').value || null,
    excluded: splitList($('set-excluded').value),
  }));
  fillSettings();
  if (ok) {
    profileChanged();
    toast('설정을 저장했어요.');
  }
}

async function removeProfile() {
  const profile = store.current();
  const count = store.recipes(profile.id).length;
  if (!(await confirmDialog(`'${profile.nickname}' 프로필과 저장한 레시피 ${count}개를 삭제할까요?`))) return;
  if (attempt(() => store.deleteProfile(profile.id))) {
    $('settings').close();
    profileChanged();
  }
}

/* ---------- 백업과 복원 ---------- */

function exportBackup() {
  const profile = store.current();
  attempt(() => {
    const url = URL.createObjectURL(new Blob([store.exportProfile(profile.id)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `fridge-recipe-${profile.nickname.replace(/[\\/:*?"<>|]/g, '_')}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

async function importBackup(file) {
  if (!file) return;
  if (file.size > MAX_BACKUP_BYTES) {
    toast('백업 파일은 2MB 이하만 가져올 수 있어요.');
    return;
  }
  if (!store.available) {
    toast('이 브라우저 환경에서는 저장할 수 없어요.');
    return;
  }
  let backup;
  const content = await file.text();
  if (!attempt(() => { backup = store.parseBackup(content); })) return;

  const current = store.current();
  const merge = current && await confirmDialog(
    `백업(${backup.nickname}, 레시피 ${backup.entries.length}개)을 현재 프로필 '${current.nickname}'에 합칠까요? `
      + '취소하면 새 프로필로 추가할지 다시 물어요.',
    '합치기',
  );
  if (!merge && current && !(await confirmDialog(`새 프로필 '${backup.nickname}'(으)로 추가할까요?`, '새로 추가'))) return;

  let message = '';
  const ok = attempt(() => {
    if (merge) {
      const { added, skipped } = store.importMerge(current.id, backup);
      message = `레시피 ${added}개를 합쳤어요. (건너뜀 ${skipped}개)`;
    } else {
      message = `'${store.importAsNew(backup).nickname}' 프로필을 복원했어요.`;
    }
  });
  if (!ok) return;
  profileChanged();
  if ($('settings').open) fillSettings();
  toast(message);
}

/* ---------- 내 레시피 ---------- */

function showLibrary(show) {
  $('library').hidden = !show;
  document.querySelector('main').hidden = show;
  $('open-library').textContent = show ? '← 추천 화면' : '내 레시피';
  if (show) renderLibrary();
}

function matches(entry) {
  const { recipe } = entry;
  const query = $('search').value.replace(/\s+/g, '').toLowerCase();
  const haystack = [recipe.title, ...recipe.ingredients.map((item) => item.name)]
    .map((value) => value.replace(/\s+/g, '').toLowerCase());
  if (query && !haystack.some((value) => value.includes(query))) return false;
  if ($('filter-difficulty').value && recipe.difficulty !== $('filter-difficulty').value) return false;
  const time = $('filter-minutes').value;
  if (time === '15') return recipe.minutes <= 15;
  if (time === '30') return recipe.minutes <= 30;
  if (time === 'long') return recipe.minutes > 30;
  return true;
}

function openSaved(profileId, entry) {
  openDetail(entry.recipe, {
    memo: entry.memo,
    onMemo(memo) {
      const ok = attempt(() => store.updateMemo(profileId, entry.savedId, memo));
      if (ok) {
        renderLibrary();
        toast('메모를 저장했어요.');
      }
      return ok;
    },
    async onDelete() {
      if (!(await confirmDialog(`'${entry.recipe.title}'을(를) 삭제할까요?`))) return false;
      const ok = attempt(() => store.deleteRecipe(profileId, entry.savedId));
      if (ok) {
        renderLibrary();
        renderCards();
      }
      return ok;
    },
  });
}

function renderLibrary() {
  if ($('library').hidden) return;
  const profile = store.current();
  const all = profile ? store.recipes(profile.id) : [];
  const shown = all.filter(matches);

  $('library-title').textContent = profile ? `${profile.nickname}의 레시피 (${all.length})` : '내 레시피';
  $('library-empty').hidden = all.length > 0;
  $('library-filters').hidden = all.length === 0;
  $('library-none').hidden = all.length === 0 || shown.length > 0;
  $('library-cards').replaceChildren(
    ...shown.map((entry) => {
      const button = el('button', '', 'card');
      button.type = 'button';
      button.append(
        el('strong', entry.recipe.title),
        el('span', entry.recipe.summary),
        el('span', metaText(entry.recipe)),
        el('span', `${new Date(entry.savedAt).toLocaleDateString('ko-KR')} 저장`),
      );
      if (entry.memo) button.append(el('span', `📝 ${entry.memo.slice(0, 40)}`));
      button.addEventListener('click', () => openSaved(profile.id, entry));
      const item = document.createElement('li');
      item.append(button);
      return item;
    }),
  );
  if (store.takeDamaged()) toast('손상된 저장 데이터를 발견해 읽을 수 있는 항목만 복구했어요.');
}

/* ---------- 초기화 ---------- */

export function initProfile() {
  $('create-profile').addEventListener('click', askNickname);
  $('profile-select').addEventListener('change', (event) => {
    if (attempt(() => store.setCurrent(event.target.value))) profileChanged();
  });
  $('nickname-form').addEventListener('submit', submitNickname);
  $('nickname-cancel').addEventListener('click', () => $('nickname-dialog').close());
  $('nickname-dialog').addEventListener('close', () => {
    pendingProfile?.(null);
    pendingProfile = null;
  });

  $('open-settings').addEventListener('click', () => {
    fillSettings();
    $('settings').showModal();
  });
  for (const id of ['set-nickname', 'set-servings', 'set-minutes', 'set-difficulty', 'set-excluded']) {
    $(id).addEventListener('change', saveSettings);
  }
  $('close-settings').addEventListener('click', () => $('settings').close());
  $('add-profile').addEventListener('click', async () => {
    $('settings').close();
    await askNickname();
  });
  $('delete-profile').addEventListener('click', removeProfile);

  $('export').addEventListener('click', exportBackup);
  for (const id of ['import', 'import-header']) {
    $(id).addEventListener('click', () => $('import-input').click());
  }
  $('import-input').addEventListener('change', (event) => {
    importBackup(event.target.files[0]);
    event.target.value = '';
  });

  $('open-library').addEventListener('click', () => showLibrary($('library').hidden));
  $('start').addEventListener('click', () => {
    showLibrary(false);
    ($('dropzone').hidden ? $('reselect') : $('dropzone')).focus();
  });
  $('search').addEventListener('input', renderLibrary);
  $('filter-difficulty').addEventListener('change', renderLibrary);
  $('filter-minutes').addEventListener('change', renderLibrary);

  // 다른 탭에서 바꾼 내용을 반영한다.
  window.addEventListener('storage', () => {
    renderHeader();
    renderCards();
    renderLibrary();
  });

  renderHeader();
  if (store.current()) applyOptions(store.current());
}
