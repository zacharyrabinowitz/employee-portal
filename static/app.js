function renderSlideCaptionFields(input, containerId) {
  var container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = '';
  Array.prototype.forEach.call(input.files, function (file) {
    var group = document.createElement('div');
    group.className = 'form-group';

    var label = document.createElement('label');
    label.textContent = 'Caption for "' + file.name + '" (optional)';

    var textarea = document.createElement('textarea');
    textarea.name = 'slide_captions';
    textarea.className = 'textarea-caption-inline';
    textarea.placeholder = 'Add a caption for this slide...';
    textarea.maxLength = 4000;
    textarea.setAttribute('aria-label', label.textContent);

    group.appendChild(label);
    group.appendChild(textarea);
    container.appendChild(group);
    setupCaptionEditor(textarea, 'slide_rich_captions');
  });
}

function setupCaptionEditor(textarea, richName) {
  var wrapper = document.createElement('div');
  var toolbar = document.createElement('div');
  toolbar.className = 'rich-text-toolbar';
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', 'Caption formatting');
  var editor = document.createElement('div');
  editor.className = 'rich-text-editor caption-rich-editor';
  editor.contentEditable = 'true';
  editor.setAttribute('role', 'textbox');
  editor.setAttribute('aria-multiline', 'true');
  var label = document.querySelector('label[for="' + textarea.id + '"]');
  editor.setAttribute('aria-label', textarea.getAttribute('aria-label') || (label ? label.textContent : 'Caption'));
  var initial = textarea.parentNode.querySelector('.caption-initial');
  if (initial) {
    editor.appendChild(initial.content.cloneNode(true));
  } else {
    editor.textContent = textarea.value;
  }

  var selectionRange = null;
  function rememberSelection() {
    var selection = window.getSelection();
    if (selection.rangeCount && editor.contains(selection.anchorNode) && editor.contains(selection.focusNode)) {
      selectionRange = selection.getRangeAt(0).cloneRange();
    }
  }
  editor.addEventListener('keyup', rememberSelection);
  editor.addEventListener('mouseup', rememberSelection);
  editor.addEventListener('touchend', rememberSelection);
  editor.addEventListener('paste', function (event) {
    event.preventDefault();
    document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
    rememberSelection();
  });
  editor.addEventListener('drop', function (event) { event.preventDefault(); });
  [
    ['bold', 'Bold'], ['italic', 'Italic'], ['underline', 'Underline'],
    ['insertUnorderedList', 'Bullets'], ['insertOrderedList', 'Numbered'],
    ['removeFormat', 'Clear formatting']
  ].forEach(function (item) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-secondary btn-small';
    button.textContent = item[1];
    button.addEventListener('mousedown', function (event) { event.preventDefault(); });
    button.addEventListener('click', function () {
      editor.focus();
      if (selectionRange) {
        var selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(selectionRange);
      }
      document.execCommand(item[0], false, null);
      rememberSelection();
    });
    toolbar.appendChild(button);
  });
  var hint = document.createElement('p');
  hint.className = 'form-hint';
  hint.textContent = 'Select text to format it. Press Enter for a new line.';
  var richInput = document.createElement('input');
  richInput.type = 'hidden';
  richInput.name = richName;
  wrapper.appendChild(toolbar);
  wrapper.appendChild(editor);
  wrapper.appendChild(hint);
  wrapper.appendChild(richInput);
  textarea.insertAdjacentElement('afterend', wrapper);
  textarea.hidden = true;
  var form = textarea.form;
  if (!form.dataset.captionEditorsReady) {
    form.dataset.captionEditorsReady = 'true';
    form.addEventListener('submit', function (event) {
      form.querySelectorAll('.caption-rich-editor').forEach(function (captionEditor) {
        var richWrapper = captionEditor.parentNode;
        var plainInput = richWrapper.previousElementSibling;
        var htmlInput = richWrapper.querySelector('input[type="hidden"]');
        plainInput.value = captionEditor.innerText;
        htmlInput.value = captionEditor.innerHTML;
        if (plainInput.value.length > 4000 || htmlInput.value.length > 40000) {
          event.preventDefault();
          alert('Caption is too long. Use at most 4,000 characters.');
          captionEditor.focus();
        }
      });
    });
  }
}

document.querySelectorAll('textarea[data-caption-editor]').forEach(function (textarea) {
  setupCaptionEditor(textarea, 'rich_caption');
});

var navToggle = document.getElementById('navbar-toggle');
if (navToggle) {
  navToggle.addEventListener('click', function () {
    var navbar = navToggle.closest('.navbar');
    var open = navbar.classList.toggle('navbar-open');
    navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  document.querySelectorAll('.navbar-links a').forEach(function (link) {
    link.addEventListener('click', function () {
      var navbar = navToggle.closest('.navbar');
      navbar.classList.remove('navbar-open');
      navToggle.setAttribute('aria-expanded', 'false');
    });
  });
}

document.querySelectorAll('.tabs').forEach(function (root) {
  var buttons = root.querySelectorAll('.tab-btn');
  var panels = root.querySelectorAll('.tab-panel');

  function activate(name) {
    buttons.forEach(function (b) { b.classList.toggle('active', b.dataset.tab === name); });
    panels.forEach(function (p) { p.classList.toggle('active', p.dataset.tab === name); });
  }

  buttons.forEach(function (b) {
    b.addEventListener('click', function () {
      activate(b.dataset.tab);
      if (history.replaceState) history.replaceState(null, '', '#' + b.dataset.tab);
    });
  });

  var hashTab = window.location.hash ? window.location.hash.slice(1) : null;
  var hasHashTab = hashTab && root.querySelector('.tab-btn[data-tab="' + hashTab + '"]');
  if (hasHashTab) activate(hashTab);
});
