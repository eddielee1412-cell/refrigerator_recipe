// 프로필과 저장 레시피를 브라우저 저장소에 보관한다. 화면 코드와 분리해 테스트할 수 있다.
export const MAX_PROFILES = 5;
export const MAX_RECIPES = 100;
export const MAX_BACKUP_BYTES = 2 * 1024 * 1024;

const SCHEMA_VERSION = 1;
const PROFILES_KEY = 'fridge.profiles';
const CURRENT_KEY = 'fridge.currentProfileId';
const recipesKey = (profileId) => `fridge.recipes.${profileId}`;

export class StoreError extends Error {}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const textList = (value, maxItems, maxLength) =>
  (Array.isArray(value) ? value : []).map((item) => text(item, maxLength)).filter(Boolean).slice(0, maxItems);
const compact = (value) => value.replace(/\s+/g, '').toLowerCase();
const newId = () => globalThis.crypto.randomUUID();

/** 같은 레시피 판단 기준: 제목 + 재료 구성 */
export const signature = (recipe) =>
  `${compact(recipe.title)}|${recipe.ingredients.map((item) => compact(item.name)).sort().join(',')}`;

function sanitizeRecipe(raw) {
  if (!isObject(raw)) return null;
  const ingredients = (Array.isArray(raw.ingredients) ? raw.ingredients : [])
    .filter(isObject)
    .map((item) => ({
      name: text(item.name, 30),
      amount: text(item.amount, 30),
      have: item.have === true,
      seasoning: item.seasoning === true,
    }))
    .filter((item) => item.name)
    .slice(0, 30);
  const recipe = {
    id: text(raw.id, 40) || newId(),
    title: text(raw.title, 40),
    summary: text(raw.summary, 120),
    servings: Number.isInteger(raw.servings) && raw.servings > 0 ? raw.servings : 2,
    minutes: Math.round(Number(raw.minutes)),
    difficulty: ['easy', 'medium', 'hard'].includes(raw.difficulty) ? raw.difficulty : null,
    ingredients,
    missing: ingredients.filter((item) => !item.have).map((item) => item.name),
    steps: textList(raw.steps, 15, 300),
    tips: textList(raw.tips, 5, 300),
    substitutes: Object.fromEntries(
      Object.entries(isObject(raw.substitutes) ? raw.substitutes : {})
        .map(([name, value]) => [text(name, 30), text(value, 60)])
        .filter(([name, value]) => name && value)
        .slice(0, 30),
    ),
  };
  const valid = recipe.title && ingredients.length && recipe.steps.length && recipe.minutes > 0 && recipe.difficulty;
  return valid ? recipe : null;
}

function sanitizeEntry(raw) {
  const recipe = sanitizeRecipe(raw?.recipe);
  if (!recipe) return null;
  return {
    savedId: text(raw.savedId, 40) || newId(),
    savedAt: Number.isNaN(Date.parse(raw.savedAt)) ? new Date().toISOString() : raw.savedAt,
    memo: typeof raw.memo === 'string' ? raw.memo.slice(0, 500) : '',
    sourceIngredients: textList(raw.sourceIngredients, 50, 20),
    recipe,
  };
}

function sanitizePrefs(raw) {
  const servings = Number(raw?.defaultServings);
  return {
    defaultServings: Number.isInteger(servings) && servings >= 1 && servings <= 6 ? servings : 2,
    excluded: [...new Set(textList(raw?.excluded, 20, 20))],
    preferredDifficulty: ['easy', 'medium'].includes(raw?.preferredDifficulty) ? raw.preferredDifficulty : null,
    preferredMaxMinutes: [15, 30].includes(raw?.preferredMaxMinutes) ? raw.preferredMaxMinutes : null,
  };
}

function sanitizeProfile(raw) {
  const id = text(raw?.id, 40);
  const nickname = text(raw?.nickname, 20);
  if (!id || !nickname) return null;
  return { id, nickname, ...sanitizePrefs(raw), createdAt: text(raw.createdAt, 30) };
}

export function createStore(storage) {
  let available = false;
  try {
    storage.setItem('fridge.probe', '1');
    storage.removeItem('fridge.probe');
    available = true;
  } catch {
    // 저장이 막힌 환경: 읽기는 빈 값, 쓰기는 오류를 돌려준다.
  }
  let damaged = false;

  const get = (key) => {
    try {
      return storage.getItem(key);
    } catch {
      return null;
    }
  };

  const set = (key, value) => {
    if (!available) throw new StoreError('이 브라우저 환경에서는 저장할 수 없어요.');
    try {
      storage.setItem(key, value);
    } catch {
      throw new StoreError('저장 공간이 부족해요. 백업(내보내기) 후 저장한 레시피를 정리해 주세요.');
    }
  };

  /** 손상된 데이터는 따로 보관하고, 읽을 수 있는 항목만 돌려준다. */
  function readList(key, sanitize) {
    const raw = get(key);
    if (raw === null) return [];
    let items = null;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.data)) items = parsed.data;
    } catch {
      // 아래에서 손상으로 처리
    }
    const clean = (items ?? []).map(sanitize).filter(Boolean);
    if (!items || clean.length !== items.length) {
      damaged = true;
      try {
        storage.setItem(`${key}.corrupt`, raw);
        storage.setItem(key, JSON.stringify({ schemaVersion: SCHEMA_VERSION, data: clean }));
      } catch {
        // 보관에 실패해도 앱은 계속 동작해야 한다.
      }
    }
    return clean;
  }

  const writeList = (key, data) => set(key, JSON.stringify({ schemaVersion: SCHEMA_VERSION, data }));
  const profiles = () => readList(PROFILES_KEY, sanitizeProfile);
  const recipes = (profileId) => readList(recipesKey(profileId), sanitizeEntry);

  function current() {
    const list = profiles();
    return list.find((profile) => profile.id === get(CURRENT_KEY)) ?? list[0] ?? null;
  }

  function checkNickname(value, list, ownId) {
    const nickname = typeof value === 'string' ? value.trim() : '';
    if (!nickname || nickname.length > 20) throw new StoreError('닉네임은 1~20자로 입력해 주세요.');
    if (list.some((profile) => profile.id !== ownId && profile.nickname === nickname)) {
      throw new StoreError('이미 있는 닉네임이에요.');
    }
    return nickname;
  }

  function checkRoom(list) {
    if (list.length >= MAX_PROFILES) throw new StoreError(`프로필은 ${MAX_PROFILES}개까지 만들 수 있어요.`);
  }

  function addProfile(nickname, prefs, entries) {
    const list = profiles();
    checkRoom(list);
    const profile = {
      id: newId(),
      nickname: checkNickname(nickname, list),
      ...sanitizePrefs(prefs),
      createdAt: new Date().toISOString(),
    };
    if (entries.length) writeList(recipesKey(profile.id), entries);
    writeList(PROFILES_KEY, [...list, profile]);
    set(CURRENT_KEY, profile.id);
    return profile;
  }

  return {
    available,
    /** 손상된 데이터를 발견했으면 한 번만 true */
    takeDamaged() {
      const result = damaged;
      damaged = false;
      return result;
    },
    profiles,
    current,
    setCurrent: (id) => set(CURRENT_KEY, id),
    createProfile: (nickname, prefs = {}) => addProfile(nickname, prefs, []),

    updateProfile(id, patch) {
      const list = profiles();
      const profile = list.find((item) => item.id === id);
      if (!profile) throw new StoreError('프로필을 찾을 수 없어요.');
      const next = { ...profile, ...patch };
      Object.assign(profile, sanitizePrefs(next), { nickname: checkNickname(next.nickname, list, id) });
      writeList(PROFILES_KEY, list);
      return profile;
    },

    deleteProfile(id) {
      writeList(PROFILES_KEY, profiles().filter((profile) => profile.id !== id));
      storage.removeItem(recipesKey(id));
      storage.removeItem(`${recipesKey(id)}.corrupt`);
    },

    recipes,
    isSaved: (profileId, recipe) =>
      recipes(profileId).some((entry) => signature(entry.recipe) === signature(recipe)),

    saveRecipe(profileId, recipe, sourceIngredients) {
      const list = recipes(profileId);
      const entry = sanitizeEntry({ recipe, sourceIngredients, savedAt: new Date().toISOString() });
      if (!entry) throw new StoreError('저장할 수 없는 레시피예요.');
      if (list.some((item) => signature(item.recipe) === signature(entry.recipe))) {
        throw new StoreError('이미 저장한 레시피예요.');
      }
      if (list.length >= MAX_RECIPES) {
        throw new StoreError(`레시피는 ${MAX_RECIPES}개까지 저장할 수 있어요. 일부를 삭제해 주세요.`);
      }
      writeList(recipesKey(profileId), [entry, ...list]);
      return entry;
    },

    updateMemo(profileId, savedId, memo) {
      const list = recipes(profileId);
      const entry = list.find((item) => item.savedId === savedId);
      if (!entry) throw new StoreError('저장한 레시피를 찾을 수 없어요.');
      entry.memo = memo.slice(0, 500);
      writeList(recipesKey(profileId), list);
    },

    deleteRecipe(profileId, savedId) {
      writeList(recipesKey(profileId), recipes(profileId).filter((entry) => entry.savedId !== savedId));
    },

    exportProfile(profileId) {
      const profile = profiles().find((item) => item.id === profileId);
      if (!profile) throw new StoreError('프로필을 찾을 수 없어요.');
      return JSON.stringify(
        { app: 'fridge-recipe', schemaVersion: SCHEMA_VERSION, profile, recipes: recipes(profileId) },
        null,
        2,
      );
    },

    /** 백업 파일 내용을 검증한다. 하나라도 잘못되면 전체를 거부한다. */
    parseBackup(content) {
      const invalid = new StoreError('백업 파일 형식이 올바르지 않아요.');
      let data;
      try {
        data = JSON.parse(content);
      } catch {
        throw invalid;
      }
      const nickname = text(data?.profile?.nickname, 20);
      if (data?.app !== 'fridge-recipe' || data.schemaVersion !== SCHEMA_VERSION) throw invalid;
      if (!nickname || !Array.isArray(data.recipes) || data.recipes.length > MAX_RECIPES) throw invalid;
      const entries = data.recipes.map(sanitizeEntry);
      if (entries.includes(null)) throw invalid;
      return { nickname, prefs: sanitizePrefs(data.profile), entries };
    },

    importAsNew({ nickname, prefs, entries }) {
      const list = profiles();
      let name = nickname;
      for (let n = 2; list.some((profile) => profile.nickname === name); n += 1) {
        name = `${nickname.slice(0, 15)} (${n})`;
      }
      const unique = [...new Map(entries.map((entry) => [signature(entry.recipe), entry])).values()];
      return addProfile(name, prefs, unique.map((entry) => ({ ...entry, savedId: newId() })));
    },

    /** 기존 프로필에 병합한다. 설정은 제외 재료만 합쳐 알레르기 정보가 빠지지 않게 한다. */
    importMerge(profileId, { prefs, entries }) {
      const list = recipes(profileId);
      const seen = new Set(list.map((entry) => signature(entry.recipe)));
      let added = 0;
      let skipped = 0;
      for (const entry of entries) {
        const key = signature(entry.recipe);
        if (seen.has(key) || list.length >= MAX_RECIPES) {
          skipped += 1;
          continue;
        }
        seen.add(key);
        list.push({ ...entry, savedId: newId() });
        added += 1;
      }
      list.sort((a, b) => b.savedAt.localeCompare(a.savedAt));
      writeList(recipesKey(profileId), list);
      const profile = profiles().find((item) => item.id === profileId);
      this.updateProfile(profileId, { excluded: [...new Set([...profile.excluded, ...prefs.excluded])] });
      return { added, skipped };
    },
  };
}
