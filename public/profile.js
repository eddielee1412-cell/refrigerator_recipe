import { createCloudStore } from './cloud.js';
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
const local = createStore(browserStorage); // 이전 버전이 브라우저에 남긴 데이터 이전용
let store = createCloudStore(null);
let ready = Promise.resolve();
let pendingProfile = null; // 닉네임 입력을 기다리는 곳의 resolve

function report(error) {
  if (!(error instanceof StoreError)) console.error(error);
  toast(error instanceof StoreError ? error.message : '저장 중 오류가 발생했어요.');
}

/** 저장소 작업을 실행하고, 실패하면 이유를 알려준다. */
async function attempt(action) {
  try {
    await action();
    return true;
  } catch (error) {
    report(error);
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
  $('open-account').hidden = !store.available;
  $('migrate').hidden = !store.available || local.profiles().length === 0;
}

/** 현재 프로필이 바뀌었을 때 화면 전체를 맞춘다. */
function profileChanged({ apply = true } = {}) {
  renderHeader();
  if (apply) applyOptions(store.current());
  renderCards();
  renderLibrary();
}

async function reload() {
  const before = store.current()?.id;
  await attempt(() => store.load());
  profileChanged({ apply: store.current()?.id !== before });
}

/* ---------- 프로필 만들기 ---------- */

async function askNickname() {
  await ready;
  if (!store.available) {
    toast('저장 기능을 사용할 수 없어요. 추천 기능은 계속 쓸 수 있어요.');
    return null;
  }
  $('nickname').value = '';
  $('nickname-error').textContent = '';
  $('nickname-dialog').showModal();
  return new Promise((resolve) => { pendingProfile = resolve; });
}

async function submitNickname(event) {
  event.preventDefault();
  const button = $('nickname-submit');
  if (button.disabled) return;
  const first = !store.current();
  let profile;
  button.disabled = true;
  try {
    // 첫 프로필은 지금 화면에 입력한 조건을 그대로 이어받는다.
    profile = await store.createProfile($('nickname').value, first ? readOptions() : {});
  } catch (error) {
    $('nickname-error').textContent = error.message;
    return;
  } finally {
    button.disabled = false;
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
    await ready;
    const profile = store.current() ?? (await askNickname());
    if (!profile) return false;
    const saved = await attempt(() => store.saveRecipe(profile.id, recipe, sourceIngredients));
    if (saved) {
      toast(`'${recipe.title}'을(를) 저장했어요.`);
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

let settingsQueue = Promise.resolve();

function saveSettings() {
  const { id } = store.current();
  const patch = {
    nickname: $('set-nickname').value,
    defaultServings: Number($('set-servings').value),
    preferredMaxMinutes: Number($('set-minutes').value) || null,
    preferredDifficulty: $('set-difficulty').value || null,
    excluded: splitList($('set-excluded').value),
  };
  // 연달아 바꿔도 순서대로 저장한다.
  settingsQueue = settingsQueue.then(async () => {
    if (await attempt(() => store.updateProfile(id, patch))) {
      profileChanged();
      toast('설정을 저장했어요.');
    } else {
      fillSettings();
    }
  });
}

async function removeProfile() {
  const profile = store.current();
  const count = store.recipes(profile.id).length;
  if (!(await confirmDialog(`'${profile.nickname}' 프로필과 저장한 레시피 ${count}개를 삭제할까요?`))) return;
  if (await attempt(() => store.deleteProfile(profile.id))) {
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
  await ready;
  if (!store.available) {
    toast('저장 기능을 사용할 수 없어요.');
    return;
  }
  let backup;
  const content = await file.text();
  if (!(await attempt(() => { backup = store.parseBackup(content); }))) return;

  const current = store.current();
  const merge = current && await confirmDialog(
    `백업(${backup.nickname}, 레시피 ${backup.entries.length}개)을 현재 프로필 '${current.nickname}'에 합칠까요? `
      + '취소하면 새 프로필로 추가할지 다시 물어요.',
    '합치기',
  );
  if (!merge && current && !(await confirmDialog(`새 프로필 '${backup.nickname}'(으)로 추가할까요?`, '새로 추가'))) return;

  let message = '';
  const ok = await attempt(async () => {
    if (merge) {
      const { added, skipped } = await store.importMerge(current.id, backup);
      message = `레시피 ${added}개를 합쳤어요. (건너뜀 ${skipped}개)`;
    } else {
      message = `'${(await store.importAsNew(backup)).nickname}' 프로필을 복원했어요.`;
    }
  });
  profileChanged();
  if (!ok) return;
  if ($('settings').open) fillSettings();
  toast(message);
}

/** 이전 버전에서 브라우저에 저장한 프로필을 서버로 옮긴다. */
async function migrateLocal() {
  const button = $('migrate');
  button.disabled = true;
  let moved = 0;
  await attempt(async () => {
    for (const profile of local.profiles()) {
      await store.importAsNew(store.parseBackup(local.exportProfile(profile.id)));
      local.deleteProfile(profile.id); // 옮기기에 성공한 것만 지운다
      moved += 1;
    }
  });
  button.disabled = false;
  profileChanged();
  if (moved) toast(`프로필 ${moved}개를 옮겼어요.`);
}

/* ---------- 계정 ---------- */

function renderAccount() {
  const account = store.account();
  const signedIn = account && !account.anonymous;
  $('account-status').textContent = signedIn
    ? `${account.email} 계정으로 로그인했어요. 다른 기기에서도 같은 이메일로 볼 수 있어요.`
    : account
      ? '임시 계정이에요. 이메일을 연결하기 전에는 이 브라우저에서만 볼 수 있고, 사이트 데이터를 지우면 다시 찾을 수 없어요.'
      : '아직 계정이 없어요. 프로필을 만들면 임시 계정이 생겨요.';
  $('account-email-wrap').hidden = signedIn;
  $('link-email').hidden = !account || signedIn;
  $('send-login').hidden = signedIn;
  $('sign-out').hidden = !signedIn;
}

async function emailAction(kind) {
  const input = $('account-email');
  if (!input.value.trim() || !input.checkValidity()) {
    toast('이메일 주소를 확인해 주세요.');
    return;
  }
  const email = input.value.trim();
  if (kind === 'login' && store.profiles().length && !(await confirmDialog(
    '다른 계정으로 로그인하면 지금 임시 계정의 레시피는 보이지 않게 돼요. 필요하면 먼저 내보내기로 백업하세요.',
    '로그인 메일 받기',
  ))) return;

  const ok = await attempt(() => (kind === 'link'
    ? store.linkEmail(email, location.origin)
    : store.sendLoginLink(email, location.origin)));
  if (ok) toast(`${email}(으)로 메일을 보냈어요. 메일의 링크를 눌러 주세요.`);
}

async function signOut() {
  if (!(await confirmDialog('로그아웃할까요? 저장한 레시피는 계정에 남아 있어요.', '로그아웃'))) return;
  if (await attempt(() => store.signOut())) {
    $('account').close();
    profileChanged();
  }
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
      attempt(() => store.updateMemo(profileId, entry.savedId, memo)).then((ok) => {
        if (ok) {
          renderLibrary();
          toast('메모를 저장했어요.');
        }
      });
      return true;
    },
    async onDelete() {
      if (!(await confirmDialog(`'${entry.recipe.title}'을(를) 삭제할까요?`))) return false;
      const ok = await attempt(() => store.deleteRecipe(profileId, entry.savedId));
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
}

/* ---------- 초기화 ---------- */

async function connect() {
  try {
    const config = await fetch('/api/config').then((response) => response.json());
    if (!config.supabaseUrl || !window.supabase) return;
    const client = window.supabase.createClient(config.supabaseUrl, config.supabaseKey);
    store = createCloudStore(client, browserStorage);
    store.onAuthChange(reload);
    await store.load();
  } catch (error) {
    report(error);
  } finally {
    renderHeader();
    if (store.current()) applyOptions(store.current());
    renderCards();
    renderLibrary();
  }
}

export function initProfile() {
  $('create-profile').addEventListener('click', askNickname);
  $('profile-select').addEventListener('change', (event) => {
    store.setCurrent(event.target.value);
    profileChanged();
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
  $('migrate').addEventListener('click', migrateLocal);

  $('open-account').addEventListener('click', () => {
    renderAccount();
    $('account').showModal();
  });
  $('close-account').addEventListener('click', () => $('account').close());
  $('link-email').addEventListener('click', () => emailAction('link'));
  $('send-login').addEventListener('click', () => emailAction('login'));
  $('sign-out').addEventListener('click', signOut);

  $('open-library').addEventListener('click', () => showLibrary($('library').hidden));
  $('start').addEventListener('click', () => {
    showLibrary(false);
    ($('dropzone').hidden ? $('reselect') : $('dropzone')).focus();
  });
  $('search').addEventListener('input', renderLibrary);
  $('filter-difficulty').addEventListener('change', renderLibrary);
  $('filter-minutes').addEventListener('change', renderLibrary);

  // 다른 기기나 탭에서 바꾼 내용을 화면으로 돌아올 때 반영한다.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && store.account() && !document.querySelector('dialog[open]')) reload();
  });

  renderHeader();
  ready = connect();
}
