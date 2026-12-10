import { openDetail } from './detail.js';
import { $, el, metaText, splitList } from './ui.js';

let recipes = [];
let lastRequest = null; // 화면의 결과를 만든 조건
let loading = false;
let retryMore = false;
let getIngredients = () => [];
let library = null; // { isSaved(recipe), save(recipe, sourceIngredients) }

function currentRequest() {
  return {
    ingredients: getIngredients(),
    options: {
      servings: Number($('opt-servings').value),
      maxMinutes: Number($('opt-minutes').value) || null,
      difficulty: $('opt-difficulty').value || null,
      exclude: splitList($('opt-exclude').value),
      assumeSeasonings: $('opt-seasonings').checked,
    },
  };
}

/** 프로필 설정 형식의 현재 추천 조건 */
export function readOptions() {
  const { options } = currentRequest();
  return {
    defaultServings: options.servings,
    excluded: options.exclude,
    preferredDifficulty: options.difficulty,
    preferredMaxMinutes: options.maxMinutes,
  };
}

/** 프로필 설정을 추천 조건의 초기값으로 채운다. */
export function applyOptions(profile) {
  $('opt-servings').value = String(profile?.defaultServings ?? 2);
  $('opt-minutes').value = String(profile?.preferredMaxMinutes ?? '');
  $('opt-difficulty').value = profile?.preferredDifficulty ?? '';
  $('opt-exclude').value = (profile?.excluded ?? []).join(', ');
  refresh();
}

function refresh() {
  const request = currentRequest();
  $('next').disabled = loading || request.ingredients.length === 0;
  $('next').textContent = recipes.length ? '다시 추천받기' : '이 재료로 레시피 추천받기';
  $('more').disabled = loading;
  $('retry').disabled = loading;
  $('recipe-loading').hidden = !loading;
  $('results').hidden = recipes.length === 0;
  $('stale').hidden = !lastRequest || JSON.stringify(request) === JSON.stringify(lastRequest);
}

async function load(more) {
  if (loading) return;
  const request = more ? lastRequest : currentRequest();
  if (!request?.ingredients.length) return;

  loading = true;
  retryMore = more;
  $('recipe-error').hidden = true;
  refresh();

  try {
    const response = await fetch('/api/recipes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...request,
        excludeTitles: more ? recipes.map((recipe) => recipe.title).slice(-20) : [],
      }),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok || !Array.isArray(data?.recipes)) {
      showError(data?.error?.message ?? '서버 오류가 발생했어요.');
      return;
    }
    // 저장할 때 쓸 수 있도록 각 레시피를 만든 재료 목록을 함께 기억한다.
    const fresh = data.recipes.map((recipe) => ({ ...recipe, sourceIngredients: request.ingredients }));
    recipes = more ? [...recipes, ...fresh] : fresh;
    lastRequest = request;
    renderCards();
  } catch {
    showError('네트워크 오류가 발생했어요. 서버가 켜져 있는지 확인해 주세요.');
  } finally {
    loading = false;
    refresh();
  }
}

function showError(message) {
  $('recipe-error-text').textContent = message;
  $('recipe-error').hidden = false;
}

async function save(recipe) {
  const saved = await library.save(recipe, recipe.sourceIngredients);
  if (saved) renderCards();
  return saved;
}

export function renderCards() {
  const by = $('sort').value === 'minutes'
    ? (a, b) => a.minutes - b.minutes
    : (a, b) => a.missing.length - b.missing.length;

  $('cards').replaceChildren(
    ...[...recipes].sort(by).map((recipe) => {
      const total = recipe.ingredients.length;
      const lack = recipe.missing.length;
      const saved = library.isSaved(recipe);

      const open = el('button', '', 'card');
      open.type = 'button';
      open.append(
        el('strong', recipe.title),
        el('span', recipe.summary),
        el('span', metaText(recipe)),
        el('span', `보유 ${total - lack} / 필요 ${total}`, lack ? 'badge lack' : 'badge'),
      );
      open.addEventListener('click', () =>
        openDetail(recipe, { saved: library.isSaved(recipe), onSave: () => save(recipe) }));

      const keep = el('button', saved ? '저장됨' : '저장', 'secondary save');
      keep.type = 'button';
      keep.disabled = saved;
      keep.setAttribute('aria-label', `${recipe.title} ${keep.textContent}`);
      keep.addEventListener('click', () => save(recipe));

      const item = document.createElement('li');
      item.append(open, keep);
      return item;
    }),
  );
}

export function initRecipes(ingredientSource, librarySource) {
  getIngredients = ingredientSource;
  library = librarySource;
  $('next').addEventListener('click', () => load(false));
  $('more').addEventListener('click', () => load(true));
  $('retry').addEventListener('click', () => load(retryMore));
  $('sort').addEventListener('change', renderCards);
  for (const id of ['opt-servings', 'opt-minutes', 'opt-difficulty', 'opt-exclude', 'opt-seasonings']) {
    $(id).addEventListener('input', refresh);
  }
  document.addEventListener('ingredientschange', refresh);
}
