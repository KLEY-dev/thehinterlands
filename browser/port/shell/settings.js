(() => {
  const $ = (id) => document.getElementById(id);
  const panel = $('settings'),
    form = $('transfer'),
    link = $('download');
  const message = (text) => ($('feedback').textContent = text);
  let restoring,
    busy = false,
    verified;
  function slider(name, initial, apply) {
    const input = $(name);
    const key = 'hinterlands.' + name;
    input.value = initial;
    try {
      input.value = localStorage.getItem(key) ?? initial;
    } catch {}
    function update() {
      $(name + 'Value').textContent =
        input.value === '0' ? 'Muted' : input.value + '%';
      apply(input.valueAsNumber / 100);
    }
    update();
    input.oninput = () => {
      update();
      try {
        localStorage.setItem(key, input.value);
      } catch {
        message('Settings apply to this tab only.');
      }
    };
  }
  slider(
    'scale',
    navigator.maxTouchPoints ? 80 : 100,
    (n) => (window.hlScale = n),
  );
  slider('volume', 100, (n) => (window.hlVolume = n));
  // WebInput listens on document, including for password keystrokes.
  for (const type of [
    'keydown',
    'keypress',
    'keyup',
    'wheel',
    'mousedown',
    'mouseup',
  ])
    panel.addEventListener(type, (e) => e.stopPropagation());
  function reset() {
    verified = null;
    form.reset();
    form.hidden = true;
    $('preferences').hidden = false;
    $('settings-title').textContent = 'Game settings';
    if (!link.hidden) URL.revokeObjectURL(link.href);
    link.hidden = true;
    message('');
  }
  $('options').onclick = () => panel.showModal();
  $('done').onclick = () => panel.close();
  panel.oncancel = (e) => {
    if (busy) e.preventDefault();
  };
  panel.onclose = () => {
    reset();
    $('options').blur();
  };
  $('back').onclick = reset;
  function transfer(load) {
    restoring = load;
    $('settings-title').textContent = load
      ? 'Restore backup'
      : 'Back up to file';
    $('preferences').hidden = true;
    form.hidden = false;
    $('choose').hidden = $('archive').disabled = !load;
    $('repeat').hidden = $('confirm').disabled = load;
    $('password').autocomplete = load ? 'current-password' : 'new-password';
    $('warning').textContent = load
      ? 'Only open trusted files. Restoring replaces ALL local saves and your Cloud login. Back up first and close other game tabs.'
      : 'Keep your password separate from the file. Anyone with both can use your Cloud login. There is no password reset.';
    $('submit').textContent = load ? 'Verify file' : 'Create backup';
  }
  $('export').onclick = () => transfer(false);
  $('import').onclick = () => transfer(true);
  form.oninput = () => {
    if (verified) $('submit').textContent = 'Verify file';
    verified = null;
    message('');
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const password = $('password').value;
    if (password.length < 12) return message('Use at least 12 characters.');
    if (!restoring && password !== $('confirm').value)
      return message('Passwords do not match.');
    busy = $('done').disabled = form.querySelector('fieldset').disabled = true;
    try {
      if (restoring && verified) {
        message('Restoring…');
        await hlSaves.replace(verified);
        location.reload();
      } else if (restoring) {
        message('Verifying file and login…');
        verified = await hlArchive.read(password, $('archive').files[0]);
        message(
          'Verified Cloud login and ' +
            Object.keys(verified.files).length +
            ' local files. Replace current data and reload?',
        );
        $('submit').textContent = 'Replace & reload';
      } else {
        message('Saving progress…');
        const files = await hlSaves.snapshot();
        message('Encrypting backup…');
        const file = await hlArchive.write(password, files, hlSaves.extras);
        reset();
        link.href = URL.createObjectURL(file);
        link.download =
          'HinterLands-' +
          new Date().toISOString().replaceAll(':', '-') +
          '.hlb';
        link.hidden = false;
        message('Ready. Download and keep the file somewhere safe.');
        link.focus();
      }
    } catch {
      message(
        verified
          ? 'Restore failed. Check free space and reopen the game.'
          : restoring
            ? 'Cannot verify. Check the password and .hlb file (128 MiB max). Nothing was replaced.'
            : 'Backup failed. Exit to the main menu, check browser storage and try again (128 MiB max).',
      );
    } finally {
      busy =
        $('done').disabled =
        form.querySelector('fieldset').disabled =
          false;
    }
  };
})();
