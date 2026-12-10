import { $, el, metaText } from './ui.js';

let actions = {};

/**
 * 레시피 상세 대화상자.
 * 추천 결과: { saved, onSave } / 저장한 레시피: { memo, onMemo, onDelete }
 */
export function openDetail(recipe, next) {
  actions = next;
  const inLibrary = 'memo' in next;

  $('detail-title').textContent = recipe.title;
  $('detail-summary').textContent = recipe.summary;
  $('detail-meta').textContent = metaText(recipe);
  $('detail-ingredients').replaceChildren(
    ...recipe.ingredients.map((item) => {
      const name = [item.name, item.amount].filter(Boolean).join(' ');
      if (item.have) return el('li', `✅ ${name}`);
      const substitute = Object.hasOwn(recipe.substitutes, item.name) ? recipe.substitutes[item.name] : '';
      return el('li', `🛒 ${name} (부족)${substitute ? ` — 대체: ${substitute}` : ''}`, 'lack');
    }),
  );
  $('detail-steps').replaceChildren(...recipe.steps.map((step) => el('li', step.replace(/^\d+[.)]\s*/, ''))));
  $('detail-tips').replaceChildren(...recipe.tips.map((tip) => el('li', tip)));
  $('detail-tips-wrap').hidden = recipe.tips.length === 0;

  $('detail-memo-wrap').hidden = !inLibrary;
  $('detail-memo').value = next.memo ?? '';
  $('detail-delete').hidden = !inLibrary;
  $('edit-ingredients').hidden = inLibrary;
  $('detail-save').hidden = inLibrary;
  setSaved(Boolean(next.saved));

  $('detail').showModal();
  $('detail').scrollTop = 0;
}

function setSaved(saved) {
  $('detail-save').textContent = saved ? '저장됨' : '저장';
  $('detail-save').disabled = saved;
}

function saveMemo() {
  const memo = $('detail-memo').value;
  if (actions.onMemo && memo !== actions.memo) {
    if (actions.onMemo(memo)) actions.memo = memo;
  }
}

export function initDetail() {
  $('detail-save').addEventListener('click', async () => {
    const target = actions;
    if (await target.onSave()) setSaved(true);
  });
  $('detail-memo').addEventListener('change', saveMemo);
  $('detail-delete').addEventListener('click', async () => {
    if (await actions.onDelete()) {
      actions = {};
      $('detail').close();
    }
  });
  $('detail').addEventListener('close', () => {
    saveMemo();
    actions = {};
  });
  $('close-detail').addEventListener('click', () => $('detail').close());
  $('edit-ingredients').addEventListener('click', () => {
    $('detail').close();
    $('add-input').scrollIntoView({ block: 'center' });
    $('add-input').focus();
  });
}
