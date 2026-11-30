import { el, icon, toast, clear } from '../ui.js';
import { api } from '../api.js';
import { navigate } from '../store.js';
import { optimizeImage, MAX_UPLOAD_BYTES } from '../img.js';
import { t } from '../i18n.js';

export async function renderCreate(mount) {
  const wrap = el('div', { class: 'container' });
  wrap.appendChild(el('h1', { class: 'page-title' }, icon('imagePlus'), t('create.title')));
  mount.appendChild(wrap);

  const tabs = el('div', { class: 'tabs' });
  const photoTab = el('button', { type: 'button' }, icon('image', 'sm'), ' ', t('create.photo'));
  const noteTab = el('button', { type: 'button' }, icon('pencil', 'sm'), ' ', t('create.note'));
  tabs.append(photoTab, noteTab);

  const stage = el('div', { class: 'frame', style: { padding: '1rem' } });
  wrap.append(tabs, stage);

  let mode = 'photo';
  let selected = null;

  /* ---- shared bits ---- */
  const errorBox = el('div');

  /* ---- photo mode ---- */
  const fileInput = el('input', { type: 'file', accept: 'image/*', class: 'sr-only' });
  fileInput.addEventListener('change', () => handleFile(fileInput.files[0]));

  const caption = el('textarea', { maxlength: '500', placeholder: t('create.captionPlaceholder') });
  const photoShareBtn = el('button', { class: 'btn btn-primary lg', type: 'button', disabled: true }, icon('send', 'sm'), t('create.share'));

  const drop = el('div', {
    class: 'dropzone', role: 'button', tabindex: '0', 'aria-label': t('create.chooseAria'),
  },
    icon('image'),
    el('strong', { text: t('create.choose') }),
    el('small', { text: t('create.hint') }),
  );
  drop.addEventListener('click', () => fileInput.click());
  drop.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      fileInput.click();
    }
  });
  ['dragenter', 'dragover'].forEach((type) =>
    drop.addEventListener(type, (event) => { event.preventDefault(); drop.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((type) =>
    drop.addEventListener(type, (event) => { event.preventDefault(); drop.classList.remove('drag'); }));
  drop.addEventListener('drop', (event) => {
    const file = event.dataTransfer?.files?.[0];
    if (file) handleFile(file);
  });

  const preview = el('div', { class: 'preview-frame', style: { display: 'none' } });

  /* ---- note mode ---- */
  const noteInput = el('textarea', { class: 'note-input', maxlength: '280', placeholder: t('create.notePlaceholder') });
  const noteCount = el('span', { class: 'note-count' });
  const noteError = el('div');
  const noteShareBtn = el('button', { class: 'btn btn-primary lg', type: 'button', disabled: true }, icon('send', 'sm'), t('action.post'));
  let noteBusy = false;

  const syncNote = () => {
    const length = [...noteInput.value].length;
    noteCount.textContent = `${length}/280`;
    if (!noteBusy) noteShareBtn.disabled = !noteInput.value.trim();
  };
  noteInput.addEventListener('input', syncNote);

  photoTab.addEventListener('click', () => { if (mode !== 'photo') { mode = 'photo'; paint(); } });
  noteTab.addEventListener('click', () => { if (mode !== 'note') { mode = 'note'; paint(); } });

  /* ---- rendering ---- */
  function paint() {
    photoTab.classList.toggle('active', mode === 'photo');
    noteTab.classList.toggle('active', mode === 'note');
    clear(stage);
    if (mode === 'note') paintNote(); else paintPhoto();
  }

  function paintPhoto() {
    if (!selected) {
      preview.style.display = 'none';
      stage.append(drop, fileInput);
      photoShareBtn.disabled = true;
      return;
    }
    clear(preview);
    const url = URL.createObjectURL(selected.blob);
    preview.append(
      el('img', { src: url, alt: t('create.previewAlt') }),
      el('button', {
        class: 'btn sm btn-danger clear-preview', type: 'button',
        onClick: () => { selected = null; paint(); },
      }, icon('close', 'sm'), t('action.remove')),
    );
    preview.style.display = '';
    stage.append(
      preview,
      el('div', { class: 'field mt' }, el('label', { text: t('create.caption') }), caption),
      errorBox,
      el('div', { class: 'row' },
        photoShareBtn,
        el('button', {
          class: 'btn btn-ghost', type: 'button',
          onClick: () => { selected = null; paint(); },
        }, t('action.cancel')),
      ),
    );
    photoShareBtn.disabled = false;
    setTimeout(() => caption.focus(), 0);
  }

  function paintNote() {
    syncNote();
    stage.append(
      el('div', { class: 'field' },
        el('label', { text: t('create.note') }),
        noteInput,
        noteCount,
      ),
      noteError,
      el('div', { class: 'note-foot' },
        el('span', { class: 'hint', text: t('create.noteHint') }),
        noteShareBtn,
      ),
    );
    setTimeout(() => noteInput.focus(), 0);
  }

  /* ---- photo handling ---- */
  async function handleFile(file) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast(t('create.notImage'), 'error');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      toast(t('create.tooLarge'), 'error');
      return;
    }
    try {
      const optimized = await optimizeImage(file);
      if (optimized.blob.size > MAX_UPLOAD_BYTES) {
        toast(t('create.tooLarge'), 'error');
        return;
      }
      selected = { ...optimized, name: file.name };
      errorBox.replaceChildren();
      paint();
    } catch (error) {
      toast(error.message, 'error');
    }
  }

  photoShareBtn.addEventListener('click', async () => {
    if (!selected) return;
    photoShareBtn.disabled = true;
    clear(photoShareBtn);
    photoShareBtn.append(el('span', { class: 'spinner' }), t('create.sharing'));
    const type = selected.blob.type;
    const ext = type === 'image/png' ? 'png' : type === 'image/gif' ? 'gif' : type === 'image/webp' ? 'webp' : 'jpg';
    const form = new FormData();
    form.append('image', selected.blob, `upload.${ext}`);
    form.append('caption', caption.value);
    if (selected.width) form.append('width', String(selected.width));
    if (selected.height) form.append('height', String(selected.height));

    try {
      await api.createPost(form);
      toast(t('create.posted'), 'success');
      navigate('/');
    } catch (error) {
      errorBox.replaceChildren(el('div', { class: 'form-error', text: error.message }));
      clear(photoShareBtn);
      photoShareBtn.append(icon('send', 'sm'), t('create.share'));
      photoShareBtn.disabled = false;
    }
  });

  /* ---- note handling ---- */
  noteShareBtn.addEventListener('click', async () => {
    const text = noteInput.value.trim();
    if (!text || noteBusy) {
      if (!text) noteError.replaceChildren(el('div', { class: 'form-error', text: t('err.noteEmpty') }));
      return;
    }
    noteBusy = true;
    noteShareBtn.disabled = true;
    clear(noteShareBtn);
    noteShareBtn.append(el('span', { class: 'spinner' }), t('create.sharing'));
    try {
      await api.createNote(text);
      toast(t('create.notePosted'), 'success');
      noteInput.value = '';
      syncNote();
      navigate('/');
    } catch (error) {
      noteError.replaceChildren(el('div', { class: 'form-error', text: error.message }));
      clear(noteShareBtn);
      noteShareBtn.append(icon('send', 'sm'), t('action.post'));
    } finally {
      noteBusy = false;
      syncNote();
    }
  });

  paint();
}