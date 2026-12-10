// 프로필과 저장 레시피를 Supabase에 보관한다.
// 읽기는 메모리 캐시에서 바로 돌려주고, 쓰기만 서버를 기다린다.
import {
  MAX_PROFILES, MAX_RECIPES, SCHEMA_VERSION, StoreError,
  parseBackup, sanitizeEntry, sanitizePrefs, signature,
} from './storage.js';

const CURRENT_KEY = 'fridge.cloud.currentProfileId';

function toStoreError(error) {
  const code = error?.code ?? '';
  const message = error?.message ?? '';
  const known = {
    anonymous_provider_disabled: '익명 로그인이 꺼져 있어요. Supabase 인증 설정에서 켜 주세요.',
    email_address_not_authorized: '지금 메일 설정으로는 Supabase 조직 팀원의 주소로만 보낼 수 있어요.',
    over_email_send_rate_limit: '메일 발송 한도에 걸렸어요. 잠시 후 다시 시도해 주세요.',
    over_request_rate_limit: '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.',
    email_exists: '이미 계정이 있는 이메일이에요. 로그인 링크를 사용해 주세요.',
    otp_disabled: '가입된 계정이 없는 이메일이에요.',
    email_address_invalid: '사용할 수 없는 이메일 주소예요.',
  };
  if (known[code]) return new StoreError(known[code]);
  if (message.includes('profile_limit')) return new StoreError(`프로필은 ${MAX_PROFILES}개까지 만들 수 있어요.`);
  if (message.includes('recipe_limit')) return new StoreError(`레시피는 ${MAX_RECIPES}개까지 저장할 수 있어요.`);
  if (code === '23505') {
    return new StoreError(message.includes('nickname') ? '이미 있는 닉네임이에요.' : '이미 저장한 레시피예요.');
  }
  console.error(error);
  return new StoreError('저장 서버와 통신하지 못했어요. 잠시 후 다시 시도해 주세요.');
}

async function run(query) {
  const { data, error } = await query;
  if (error) throw toStoreError(error);
  return data;
}

const toProfile = (row) => ({
  id: row.id,
  nickname: row.nickname,
  ...sanitizePrefs({
    defaultServings: row.default_servings,
    excluded: row.excluded,
    preferredDifficulty: row.preferred_difficulty,
    preferredMaxMinutes: row.preferred_max_minutes,
  }),
  createdAt: row.created_at,
});

const prefsRow = (prefs) => {
  const clean = sanitizePrefs(prefs);
  return {
    default_servings: clean.defaultServings,
    excluded: clean.excluded,
    preferred_difficulty: clean.preferredDifficulty,
    preferred_max_minutes: clean.preferredMaxMinutes,
  };
};

const toEntry = (row) => sanitizeEntry({
  savedId: row.id,
  savedAt: row.created_at,
  memo: row.memo,
  sourceIngredients: row.source_ingredients,
  recipe: row.recipe,
});

const entryRow = (profileId, entry) => ({
  profile_id: profileId,
  signature: signature(entry.recipe),
  recipe: entry.recipe,
  source_ingredients: entry.sourceIngredients,
  memo: entry.memo,
  created_at: entry.savedAt,
});

/** client가 null이면(설정 없음) 저장 기능이 꺼진 상태가 된다. preference는 선택한 프로필 기억용. */
export function createCloudStore(client, preference) {
  let user = null;
  let profileList = [];
  let saved = new Map(); // profileId -> entries (최근 저장순)

  const recipes = (profileId) => saved.get(profileId) ?? [];

  function remember(id) {
    try {
      preference?.setItem(CURRENT_KEY, id);
    } catch {
      // 기억하지 못해도 동작에는 지장이 없다.
    }
  }

  function current() {
    let id = null;
    try {
      id = preference?.getItem(CURRENT_KEY);
    } catch {
      // 무시
    }
    return profileList.find((profile) => profile.id === id) ?? profileList[0] ?? null;
  }

  async function load() {
    if (!client) return;
    const { data, error } = await client.auth.getSession();
    if (error) throw toStoreError(error);
    user = data.session?.user ?? null;
    if (!user) {
      profileList = [];
      saved = new Map();
      return;
    }
    const [profileRows, recipeRows] = await Promise.all([
      run(client.from('profiles').select('*').order('created_at')),
      run(client.from('saved_recipes').select('*').order('created_at', { ascending: false })),
    ]);
    profileList = profileRows.map(toProfile);
    saved = new Map(profileList.map((profile) => [profile.id, []]));
    for (const row of recipeRows) {
      const entry = toEntry(row);
      if (entry) saved.get(row.profile_id)?.push(entry);
    }
  }

  /** 처음 저장할 때 익명 계정을 만든다. 구경만 하는 방문자는 계정이 생기지 않는다. */
  async function ensureUser() {
    if (!client) throw new StoreError('저장 기능이 설정되지 않았어요.');
    if (user) return;
    const data = await run(client.auth.signInAnonymously());
    user = data.user;
  }

  function checkNickname(value, ownId) {
    const nickname = typeof value === 'string' ? value.trim() : '';
    if (!nickname || nickname.length > 20) throw new StoreError('닉네임은 1~20자로 입력해 주세요.');
    if (profileList.some((profile) => profile.id !== ownId && profile.nickname === nickname)) {
      throw new StoreError('이미 있는 닉네임이에요.');
    }
    return nickname;
  }

  async function createProfile(nickname, prefs = {}) {
    const name = checkNickname(nickname);
    if (profileList.length >= MAX_PROFILES) {
      throw new StoreError(`프로필은 ${MAX_PROFILES}개까지 만들 수 있어요.`);
    }
    await ensureUser();
    const row = await run(client.from('profiles').insert({ nickname: name, ...prefsRow(prefs) }).select().single());
    const profile = toProfile(row);
    profileList = [...profileList, profile];
    saved.set(profile.id, []);
    remember(profile.id);
    return profile;
  }

  async function updateProfile(id, patch) {
    const profile = profileList.find((item) => item.id === id);
    if (!profile) throw new StoreError('프로필을 찾을 수 없어요.');
    const next = { ...profile, ...patch };
    const nickname = checkNickname(next.nickname, id);
    const row = await run(
      client.from('profiles').update({ nickname, ...prefsRow(next) }).eq('id', id).select().single(),
    );
    profileList = profileList.map((item) => (item.id === id ? toProfile(row) : item));
  }

  async function deleteProfile(id) {
    await run(client.from('profiles').delete().eq('id', id)); // 저장 레시피도 함께 삭제된다
    profileList = profileList.filter((profile) => profile.id !== id);
    saved.delete(id);
  }

  async function addEntries(profileId, entries) {
    if (!entries.length) return;
    const rows = await run(
      client.from('saved_recipes').insert(entries.map((entry) => entryRow(profileId, entry))).select(),
    );
    const list = [...rows.map(toEntry).filter(Boolean), ...recipes(profileId)];
    saved.set(profileId, list.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt)));
  }

  const unique = (entries) => [...new Map(entries.map((entry) => [signature(entry.recipe), entry])).values()];

  return {
    available: Boolean(client),
    load,
    profiles: () => profileList,
    current,
    setCurrent: remember,
    createProfile,
    updateProfile,
    deleteProfile,
    recipes,
    isSaved: (profileId, recipe) =>
      recipes(profileId).some((entry) => signature(entry.recipe) === signature(recipe)),

    async saveRecipe(profileId, recipe, sourceIngredients) {
      const entry = sanitizeEntry({ recipe, sourceIngredients, savedAt: new Date().toISOString() });
      if (!entry) throw new StoreError('저장할 수 없는 레시피예요.');
      if (recipes(profileId).some((item) => signature(item.recipe) === signature(entry.recipe))) {
        throw new StoreError('이미 저장한 레시피예요.');
      }
      await addEntries(profileId, [entry]);
    },

    async updateMemo(profileId, savedId, memo) {
      await run(client.from('saved_recipes').update({ memo: memo.slice(0, 500) }).eq('id', savedId).select().single());
      const entry = recipes(profileId).find((item) => item.savedId === savedId);
      if (entry) entry.memo = memo.slice(0, 500);
    },

    async deleteRecipe(profileId, savedId) {
      await run(client.from('saved_recipes').delete().eq('id', savedId));
      saved.set(profileId, recipes(profileId).filter((entry) => entry.savedId !== savedId));
    },

    exportProfile(profileId) {
      const profile = profileList.find((item) => item.id === profileId);
      if (!profile) throw new StoreError('프로필을 찾을 수 없어요.');
      return JSON.stringify(
        { app: 'fridge-recipe', schemaVersion: SCHEMA_VERSION, profile, recipes: recipes(profileId) },
        null,
        2,
      );
    },

    parseBackup,

    async importAsNew({ nickname, prefs, entries }) {
      let name = nickname;
      for (let n = 2; profileList.some((profile) => profile.nickname === name); n += 1) {
        name = `${nickname.slice(0, 15)} (${n})`;
      }
      const profile = await createProfile(name, prefs);
      try {
        await addEntries(profile.id, unique(entries));
      } catch (error) {
        await deleteProfile(profile.id); // 반쯤 복원된 프로필을 남기지 않는다
        throw error;
      }
      return profile;
    },

    /** 기존 프로필에 병합한다. 설정은 제외 재료만 합쳐 알레르기 정보가 빠지지 않게 한다. */
    async importMerge(profileId, { prefs, entries }) {
      const seen = new Set(recipes(profileId).map((entry) => signature(entry.recipe)));
      const fresh = unique(entries).filter((entry) => !seen.has(signature(entry.recipe)));
      const room = fresh.slice(0, MAX_RECIPES - recipes(profileId).length);
      await addEntries(profileId, room);
      const profile = profileList.find((item) => item.id === profileId);
      await updateProfile(profileId, { excluded: [...new Set([...profile.excluded, ...prefs.excluded])] });
      return { added: room.length, skipped: entries.length - room.length };
    },

    /* ---------- 계정 ---------- */

    account() {
      if (!user) return null;
      return { anonymous: Boolean(user.is_anonymous), email: user.email ?? '' };
    },

    async linkEmail(email, redirectTo) {
      await ensureUser();
      await run(client.auth.updateUser({ email }, { emailRedirectTo: redirectTo }));
    },

    async sendLoginLink(email, redirectTo) {
      if (!client) throw new StoreError('저장 기능이 설정되지 않았어요.');
      await run(client.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: false, emailRedirectTo: redirectTo },
      }));
    },

    async signOut() {
      const { error } = await client.auth.signOut({ scope: 'local' });
      if (error) throw toStoreError(error);
      await load();
    },

    /** 로그인 상태가 바뀌면(메일 링크, 다른 탭 로그아웃 등) 알려준다. */
    onAuthChange(callback) {
      client?.auth.onAuthStateChange((event, session) => {
        const changed = event === 'USER_UPDATED' || (session?.user?.id ?? null) !== (user?.id ?? null);
        // 콜백 안에서 바로 Supabase를 호출하면 멈출 수 있어 다음 차례로 미룬다.
        if (changed) setTimeout(callback, 0);
      });
    },
  };
}
