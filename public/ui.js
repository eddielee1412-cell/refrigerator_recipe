// 화면 공통 도우미. 사용자·AI 텍스트는 항상 textContent로만 넣는다.
export const $ = (id) => document.getElementById(id);
export const LEVELS = { easy: '쉬움', medium: '보통', hard: '어려움' };

export function el(tag, text, className) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

export const metaText = (recipe) =>
  `${recipe.minutes}분 · ${LEVELS[recipe.difficulty]} · ${recipe.servings}인분`;

export const splitList = (value) => value.split(/[,，]/).map((item) => item.trim()).filter(Boolean);

let toastTimer;
export function toast(message) {
  const box = $('toast');
  // 열린 대화상자 위에도 보이도록 그 안으로 옮긴다.
  const dialogs = document.querySelectorAll('dialog[open]');
  (dialogs[dialogs.length - 1] ?? document.body).append(box);
  box.textContent = message;
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 4000);
}

export function confirmDialog(message, okLabel = '삭제') {
  $('confirm-text').textContent = message;
  $('confirm-ok').textContent = okLabel;
  const dialog = $('confirm');
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
  });
}
