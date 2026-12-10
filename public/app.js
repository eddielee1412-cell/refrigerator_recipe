import { initDetail } from './detail.js';
import { initProfile, library } from './profile.js';
import { initRecipes } from './recipes.js';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_SIDE = 1280;
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const $ = (id) => document.getElementById(id);

/** @type {{ name: string, source: 'ai' | 'user' }[]} */
let ingredients = [];
let imageData = null;
let previewUrl = null;
let request = null; // 진행 중인 인식 요청
let photoVersion = 0;

const keyOf = (name) => name.replace(/\s+/g, '').toLowerCase();

function showMessage(text) {
  $('message').textContent = text;
  $('message').hidden = !text;
}

function setLoading(loading) {
  $('loading').hidden = !loading;
  $('recognize').disabled = loading || !imageData;
}

/* ---------- 사진 입력 ---------- */

/** 긴 변 1280px 이하의 JPEG data URL로 변환한다. */
async function resize(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff'; // 투명 PNG가 검게 변하지 않도록
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL('image/jpeg', 0.85);
}

async function selectFile(file) {
  if (!file) return;
  if (!ALLOWED_TYPES.includes(file.type)) {
    showMessage('JPEG, PNG, WebP 사진만 올릴 수 있어요.');
    return;
  }
  if (file.size > MAX_FILE_BYTES) {
    showMessage('사진은 10MB 이하만 올릴 수 있어요.');
    return;
  }

  const version = ++photoVersion;
  let data;
  try {
    data = await resize(file);
  } catch {
    showMessage('사진을 읽을 수 없어요. 다른 파일을 선택해 주세요.');
    return;
  }
  if (version !== photoVersion) return; // 그 사이 다른 사진을 골랐다

  request?.abort();
  request = null;
  imageData = data;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  $('preview-image').src = previewUrl;
  $('preview').hidden = false;
  $('photo-actions').hidden = false;
  $('dropzone').hidden = true;
  showMessage('');
  setLoading(false);
}

const openPicker = () => $('file-input').click();
$('dropzone').addEventListener('click', openPicker);
$('reselect').addEventListener('click', openPicker);
$('file-input').addEventListener('change', (event) => {
  selectFile(event.target.files[0]);
  event.target.value = ''; // 같은 파일을 다시 고를 수 있도록
});

// 영역 밖에 떨어뜨려도 브라우저가 사진 파일로 이동하지 않도록 막는다.
window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('drop', (event) => event.preventDefault());

for (const zone of [$('dropzone'), $('preview')]) {
  zone.addEventListener('dragover', () => zone.classList.add('over'));
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (event) => {
    zone.classList.remove('over');
    selectFile(event.dataTransfer.files[0]);
  });
}

/* ---------- 재료 인식 ---------- */

async function recognize() {
  if (!imageData) return;
  const controller = new AbortController();
  request = controller;
  showMessage('');
  setLoading(true);

  try {
    const response = await fetch('/api/recognize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: imageData }),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);
    if (controller.signal.aborted) return;
    if (!response.ok || !Array.isArray(data?.ingredients)) {
      showMessage(data?.error?.message ?? '서버 오류가 발생했어요. 직접 재료를 추가할 수도 있어요.');
      $('add-input').focus();
      return;
    }

    // 직접 입력한 재료는 남기고, 이전 AI 결과만 새 결과로 바꾼다.
    const mine = ingredients.filter((item) => item.source === 'user');
    const seen = new Set(mine.map((item) => keyOf(item.name)));
    const found = data.ingredients
      .filter((name) => !seen.has(keyOf(name)))
      .map((name) => ({ name, source: 'ai' }));
    ingredients = [...found, ...mine];
    render();
    if (data.ingredients.length === 0) {
      showMessage('식재료를 찾지 못했어요. 다른 사진을 올리거나 직접 추가해 주세요.');
    }
  } catch (error) {
    if (error.name !== 'AbortError') {
      showMessage('네트워크 오류가 발생했어요. 서버가 켜져 있는지 확인해 주세요.');
    }
  } finally {
    if (request === controller) {
      request = null;
      setLoading(false);
    }
  }
}

$('recognize').addEventListener('click', recognize);

/* ---------- 재료 편집 ---------- */

function makeButton(text, label, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = text;
  button.setAttribute('aria-label', label);
  button.addEventListener('click', onClick);
  return button;
}

function render() {
  $('chips').replaceChildren(
    ...ingredients.map((item) => {
      const chip = document.createElement('li');
      chip.className = `chip ${item.source}`;
      chip.title = item.source === 'user' ? '직접 입력한 재료' : 'AI가 인식한 재료';
      chip.append(
        makeButton(item.name, `${item.name} 수정`, () => startEdit(chip, item)),
        makeButton('×', `${item.name} 삭제`, () => {
          ingredients = ingredients.filter((other) => other !== item);
          render();
          $('add-input').focus();
        }),
      );
      return chip;
    }),
  );
  $('empty').hidden = ingredients.length > 0;
  $('clear').hidden = ingredients.length === 0;
  document.dispatchEvent(new CustomEvent('ingredientschange'));
}

const getIngredientNames = () => ingredients.map((item) => item.name);

function startEdit(chip, item) {
  const input = document.createElement('input');
  input.value = item.name;
  input.maxLength = 20;
  input.setAttribute('aria-label', `${item.name} 이름 수정`);
  let done = false;

  const finish = (save) => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    if (save && name && name !== item.name) {
      if (ingredients.some((other) => other !== item && keyOf(other.name) === keyOf(name))) {
        showMessage(`'${name}'은(는) 이미 있어요.`);
      } else {
        item.name = name;
        item.source = 'user';
        showMessage('');
      }
    }
    render();
  };

  input.addEventListener('keydown', (event) => {
    if (event.isComposing) return; // 한글 조합 중의 Enter는 무시
    if (event.key === 'Enter') finish(true);
    if (event.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
  chip.replaceChildren(input);
  input.select();
}

$('add-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const names = $('add-input').value.split(/[,，]/).map((name) => name.trim()).filter(Boolean);
  const duplicates = [];
  let tooLong = false;

  for (const name of names) {
    if (name.length > 20) tooLong = true;
    else if (ingredients.some((item) => keyOf(item.name) === keyOf(name))) duplicates.push(name);
    else ingredients.push({ name, source: 'user' });
  }

  const notices = [];
  if (duplicates.length) notices.push(`이미 있는 재료예요: ${duplicates.join(', ')}`);
  if (tooLong) notices.push('재료 이름은 20자까지 쓸 수 있어요.');
  showMessage(notices.join(' '));
  $('add-input').value = '';
  render();
});

$('clear').addEventListener('click', () => {
  ingredients = [];
  showMessage('');
  render();
});

initDetail();
initRecipes(getIngredientNames, library);
initProfile();
render();
