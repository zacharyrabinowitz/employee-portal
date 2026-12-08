(function () {
  var canvas = document.getElementById('editorCanvas');
  if (!canvas) return;

  var slideId = canvas.dataset.slideId;
  var selected = null;

  var panel = {
    noSelection: document.getElementById('noSelectionMsg'),
    props: document.getElementById('elementProps'),
    textGroup: document.getElementById('textContentGroup'),
    fontSizeGroup: document.getElementById('fontSizeGroup'),
    colorGroup: document.getElementById('colorGroup'),
    boldGroup: document.getElementById('boldGroup'),
    alignGroup: document.getElementById('alignGroup'),
    text: document.getElementById('elText'),
    fontSize: document.getElementById('elFontSize'),
    color: document.getElementById('elColor'),
    bold: document.getElementById('elBold'),
    alignBtns: document.querySelectorAll('.align-btn'),
    bringToFront: document.getElementById('bringToFrontBtn'),
    deleteBtn: document.getElementById('deleteElementBtn')
  };

  var saveStatus = document.getElementById('saveStatus');
  var saveNowBtn = document.getElementById('saveNowBtn');
  var saveStatusTimer = null;

  function setSaveStatus(state) {
    if (!saveStatus) return;
    clearTimeout(saveStatusTimer);
    if (state === 'saving') {
      saveStatus.textContent = 'Saving…';
      saveStatus.className = 'save-status saving';
    } else if (state === 'error') {
      saveStatus.textContent = 'Not saved — check your connection and try again';
      saveStatus.className = 'save-status error';
    } else {
      saveStatus.textContent = 'Saved';
      saveStatus.className = 'save-status saved';
      saveStatusTimer = setTimeout(function () {
        saveStatus.className = 'save-status';
      }, 2000);
    }
  }

  function postJSON(url, body) {
    setSaveStatus('saving');
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      if (!r.ok) throw new Error('Request failed: ' + r.status);
      return r.json();
    }).then(function (res) {
      setSaveStatus(res && res.ok === false ? 'error' : 'saved');
      return res;
    }).catch(function (err) {
      console.error(err);
      setSaveStatus('error');
      return null;
    });
  }

  function postForm(url, formData) {
    setSaveStatus('saving');
    return fetch(url, { method: 'POST', body: formData }).then(function (r) {
      if (!r.ok) throw new Error('Request failed: ' + r.status);
      return r.json();
    }).then(function (res) {
      setSaveStatus(res && res.ok === false ? 'error' : 'saved');
      return res;
    }).catch(function (err) {
      console.error(err);
      setSaveStatus('error');
      return null;
    });
  }

  function updateElementUrl(id) {
    return '/admin/training/slides/elements/' + id + '/update';
  }

  // ---------------- Selection / properties panel ----------------

  function selectElement(el) {
    if (selected === el) return;
    if (selected && selected.dataset.type === 'text') flushTextSave(selected);
    if (selected) selected.classList.remove('selected');
    selected = el;
    if (!selected) {
      panel.noSelection.style.display = '';
      panel.props.style.display = 'none';
      return;
    }
    selected.classList.add('selected');
    panel.noSelection.style.display = 'none';
    panel.props.style.display = '';

    var isText = selected.dataset.type === 'text';
    panel.textGroup.style.display = isText ? '' : 'none';
    panel.fontSizeGroup.style.display = isText ? '' : 'none';
    panel.colorGroup.style.display = isText ? '' : 'none';
    panel.boldGroup.style.display = isText ? '' : 'none';
    panel.alignGroup.style.display = isText ? '' : 'none';

    if (isText) {
      var contentEl = selected.querySelector('.el-text-content');
      panel.text.innerHTML = contentEl ? contentEl.innerHTML : '';
      panel.fontSize.value = selected.dataset.fontSize || 18;
      panel.color.value = selected.dataset.color || '#1f2430';
      panel.bold.checked = selected.dataset.bold === '1';
      var align = selected.dataset.align || 'left';
      panel.alignBtns.forEach(function (btn) {
        btn.classList.toggle('active', btn.dataset.align === align);
      });
    }
  }

  // NOTE: clicking anywhere outside the canvas used to deselect immediately —
  // including clicks INTO the properties panel itself (the text box, font size,
  // color picker, etc. all live outside #editorCanvas). That meant clicking the
  // "Text" field to type wiped `selected` before you could type a single
  // character, so nothing you typed there ever got attributed to an element
  // and saved. Exclude the panel from the "click outside" deselect check.
  var propsPanel = document.querySelector('.slide-editor-panel');
  document.addEventListener('click', function (e) {
    if (!canvas.contains(e.target) && !(propsPanel && propsPanel.contains(e.target))) {
      selectElement(null);
    }
  });

  // ---------------- Click-to-edit text directly on the slide ----------------
  // Clicking a text element only outlined it before, with the actual textbox
  // tucked away in the side panel — easy to miss and feel like nothing happened.
  // Now a plain click (not a drag) turns the text on the canvas itself into an
  // editable box, so typing right there just works.

  function startEditingText(el) {
    if (selected !== el) selectElement(el);
    panel.text.focus();
    var range = document.createRange();
    range.selectNodeContents(panel.text);
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  var textDebounceTimers = {};
  var pendingText = {};
  var textRequests = {};
  var textRevisions = {};
  var activeTextRequests = 0;
  function scheduleTextSave(el) {
    var id = el.dataset.elementId;
    clearTimeout(textDebounceTimers[id]);
    var content = el.querySelector('.el-text-content');
    content.innerHTML = panel.text.innerHTML;
    textRevisions[id] = (textRevisions[id] || 0) + 1;
    pendingText[id] = {
      revision: textRevisions[id],
      body: { content: panel.text.innerText, rich_content: panel.text.innerHTML }
    };
    setSaveStatus('saving');
    textDebounceTimers[id] = setTimeout(function () { flushTextSave(el); }, 500);
  }

  function flushTextSave(el) {
    var id = el.dataset.elementId;
    clearTimeout(textDebounceTimers[id]);
    textDebounceTimers[id] = null;
    var pending = pendingText[id];
    if (!pending) return;
    delete pendingText[id];
    var previous = textRequests[id] || Promise.resolve();
    activeTextRequests++;
    textRequests[id] = previous.then(function () {
      return postJSON(updateElementUrl(id), pending.body).then(function (res) {
        activeTextRequests--;
        if (!res || !res.ok) {
          if (el.isConnected && textRevisions[id] === pending.revision && !pendingText[id]) {
            pendingText[id] = pending;
          }
        }
        if (Object.keys(pendingText).length && (!res || !res.ok)) setSaveStatus('error');
        else if (activeTextRequests || Object.keys(pendingText).length) setSaveStatus('saving');
      });
    });
  }

  // ---------------- Drag + resize ----------------

  function attachElementHandlers(el) {
    el.addEventListener('mousedown', function (e) {
      if (e.target.classList.contains('resize-handle')) return;
      e.preventDefault();
      var wasSelected = selected === el;
      selectElement(el);

      var rect = canvas.getBoundingClientRect();
      var startX = e.clientX;
      var startY = e.clientY;
      var startLeft = parseFloat(el.dataset.posX);
      var startTop = parseFloat(el.dataset.posY);
      var moved = false;

      function onMove(ev) {
        var dxPct = ((ev.clientX - startX) / rect.width) * 100;
        var dyPct = ((ev.clientY - startY) / rect.height) * 100;
        if (Math.abs(dxPct) > 0.5 || Math.abs(dyPct) > 0.5) moved = true;
        var newLeft = Math.max(0, Math.min(100, startLeft + dxPct));
        var newTop = Math.max(0, Math.min(100, startTop + dyPct));
        el.style.left = newLeft + '%';
        el.style.top = newTop + '%';
        el.dataset.posX = newLeft;
        el.dataset.posY = newTop;
      }

      function onUp() {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        if (moved) {
          postJSON(updateElementUrl(el.dataset.elementId), {
            pos_x: parseFloat(el.dataset.posX),
            pos_y: parseFloat(el.dataset.posY)
          });
        } else if (wasSelected && el.dataset.type === 'text') {
          // A plain click on an already-selected text element: start typing right on the slide.
          startEditingText(el);
        }
      }

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });

    var handle = el.querySelector('.resize-handle');
    if (handle) {
      handle.addEventListener('mousedown', function (e) {
        e.preventDefault();
        e.stopPropagation();
        selectElement(el);

        var rect = canvas.getBoundingClientRect();
        var startX = e.clientX;
        var startY = e.clientY;
        var startWidth = parseFloat(el.dataset.width);
        var startHeight = parseFloat(el.dataset.height);

        function onMove(ev) {
          var dwPct = ((ev.clientX - startX) / rect.width) * 100;
          var dhPct = ((ev.clientY - startY) / rect.height) * 100;
          var newWidth = Math.max(4, Math.min(100, startWidth + dwPct));
          var newHeight = Math.max(4, Math.min(100, startHeight + dhPct));
          el.style.width = newWidth + '%';
          el.style.height = newHeight + '%';
          el.dataset.width = newWidth;
          el.dataset.height = newHeight;
        }

        function onUp() {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          postJSON(updateElementUrl(el.dataset.elementId), {
            width: parseFloat(el.dataset.width),
            height: parseFloat(el.dataset.height)
          });
        }

        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
    }

    if (el.dataset.type === 'text') {
      var content = el.querySelector('.el-text-content');
      if (content) {
        content.addEventListener('dblclick', function (e) {
          e.stopPropagation();
          if (el.classList.contains('editing')) return;
          selectElement(el);
          startEditingText(el);
        });
      }
    }
  }

  canvas.querySelectorAll('.canvas-el').forEach(attachElementHandlers);

  // ---------------- Properties panel -> element ----------------

  panel.text.addEventListener('input', function () {
    if (selected && selected.dataset.type === 'text') scheduleTextSave(selected);
  });

  panel.text.addEventListener('paste', function (event) {
    event.preventDefault();
    document.execCommand('insertText', false, event.clipboardData.getData('text/plain'));
  });
  panel.text.addEventListener('drop', function (event) {
    event.preventDefault();
  });

  var textSelection = null;
  document.addEventListener('selectionchange', function () {
    var selection = window.getSelection();
    if (selection.rangeCount && panel.text.contains(selection.anchorNode) &&
        panel.text.contains(selection.focusNode)) {
      textSelection = selection.getRangeAt(0).cloneRange();
    }
  });

  document.querySelectorAll('.rich-command').forEach(function (button) {
    button.addEventListener('mousedown', function (event) { event.preventDefault(); });
    button.addEventListener('click', function () {
      if (!selected || selected.dataset.type !== 'text') return;
      panel.text.focus();
      if (textSelection && panel.text.contains(textSelection.commonAncestorContainer)) {
        var selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(textSelection);
      }
      document.execCommand(button.dataset.command, false, null);
      scheduleTextSave(selected);
    });
  });

  panel.fontSize.addEventListener('change', function () {
    if (!selected) return;
    var val = parseInt(panel.fontSize.value, 10) || 18;
    selected.style.fontSize = val + 'px';
    selected.dataset.fontSize = val;
    postJSON(updateElementUrl(selected.dataset.elementId), { font_size: val });
  });

  panel.color.addEventListener('input', function () {
    if (!selected) return;
    selected.style.color = panel.color.value;
    selected.dataset.color = panel.color.value;
    postJSON(updateElementUrl(selected.dataset.elementId), { color: panel.color.value });
  });

  panel.bold.addEventListener('change', function () {
    if (!selected) return;
    selected.style.fontWeight = panel.bold.checked ? 'bold' : 'normal';
    selected.dataset.bold = panel.bold.checked ? '1' : '0';
    postJSON(updateElementUrl(selected.dataset.elementId), { bold: panel.bold.checked });
  });

  panel.alignBtns.forEach(function (btn) {
    btn.addEventListener('click', function () {
      if (!selected) return;
      var align = btn.dataset.align;
      selected.style.textAlign = align;
      selected.dataset.align = align;
      panel.alignBtns.forEach(function (b) { b.classList.toggle('active', b === btn); });
      postJSON(updateElementUrl(selected.dataset.elementId), { align: align });
    });
  });

  panel.bringToFront.addEventListener('click', function () {
    if (!selected) return;
    postJSON('/admin/training/slides/elements/' + selected.dataset.elementId + '/bring-to-front', {})
      .then(function (res) {
        if (res && res.ok) {
          selected.style.zIndex = res.z_index;
          selected.dataset.zIndex = res.z_index;
        }
      });
  });

  panel.deleteBtn.addEventListener('click', function () {
    if (!selected) return;
    if (!confirm('Delete this element?')) return;
    var id = selected.dataset.elementId;
    var node = selected;
    postJSON('/admin/training/slides/elements/' + id + '/delete', {}).then(function (res) {
      if (res && res.ok) {
        clearTimeout(textDebounceTimers[id]);
        delete pendingText[id];
        textRevisions[id] = (textRevisions[id] || 0) + 1;
        node.remove();
        selectElement(null);
      }
    });
  });

  // ---------------- Explicit Save button ----------------

  if (saveNowBtn) {
    saveNowBtn.addEventListener('click', function () {
      if (selected && selected.dataset.type === 'text') {
        flushTextSave(selected);
      } else {
        if (Object.keys(pendingText).length) setSaveStatus('error');
      }
    });
  }

  // ---------------- Toolbar: add text / add image ----------------

  document.getElementById('addTextBtn').addEventListener('click', function () {
    postJSON('/admin/training/slides/' + slideId + '/elements/text', {}).then(function (res) {
      if (!res || !res.ok) return;
      var el = res.element;
      var div = document.createElement('div');
      div.className = 'canvas-el canvas-el-text';
      div.dataset.elementId = el.id;
      div.dataset.type = 'text';
      div.dataset.posX = el.pos_x;
      div.dataset.posY = el.pos_y;
      div.dataset.width = el.width;
      div.dataset.height = el.height;
      div.dataset.zIndex = el.z_index;
      div.dataset.fontSize = el.font_size;
      div.dataset.color = el.color;
      div.dataset.bold = el.bold;
      div.dataset.align = el.align;
      div.style.left = el.pos_x + '%';
      div.style.top = el.pos_y + '%';
      div.style.width = el.width + '%';
      div.style.height = el.height + '%';
      div.style.zIndex = el.z_index;
      div.style.fontSize = el.font_size + 'px';
      div.style.color = el.color;
      div.style.fontWeight = el.bold ? 'bold' : 'normal';
      div.style.textAlign = el.align;

      var content = document.createElement('div');
      content.className = 'el-text-content';
      content.textContent = el.content;
      var handle = document.createElement('span');
      handle.className = 'resize-handle';

      div.appendChild(content);
      div.appendChild(handle);
      canvas.appendChild(div);
      attachElementHandlers(div);
      selectElement(div);
      startEditingText(div);
    });
  });

  var imageFileInput = document.getElementById('imageFileInput');
  document.getElementById('addImageBtn').addEventListener('click', function () {
    imageFileInput.click();
  });

  imageFileInput.addEventListener('change', function () {
    if (!imageFileInput.files.length) return;
    var formData = new FormData();
    formData.append('image_file', imageFileInput.files[0]);
    postForm('/admin/training/slides/' + slideId + '/elements/media', formData).then(function (res) {
      imageFileInput.value = '';
      if (!res || !res.ok) {
        alert((res && res.error) ? res.error : 'Could not add that file.');
        return;
      }
      var el = res.element;
      var isVideo = el.element_type === 'video';
      var div = document.createElement('div');
      div.className = 'canvas-el';
      div.dataset.elementId = el.id;
      div.dataset.type = isVideo ? 'video' : 'image';
      div.dataset.posX = el.pos_x;
      div.dataset.posY = el.pos_y;
      div.dataset.width = el.width;
      div.dataset.height = el.height;
      div.dataset.zIndex = el.z_index;
      div.style.left = el.pos_x + '%';
      div.style.top = el.pos_y + '%';
      div.style.width = el.width + '%';
      div.style.height = el.height + '%';
      div.style.zIndex = el.z_index;

      var mediaEl = document.createElement(isVideo ? 'video' : 'img');
      mediaEl.src = res.element.media_url;
      if (isVideo) mediaEl.controls = true;
      var handle = document.createElement('span');
      handle.className = 'resize-handle';

      div.appendChild(mediaEl);
      div.appendChild(handle);
      canvas.appendChild(div);
      attachElementHandlers(div);
      selectElement(div);
    });
  });

  // ---------------- Slide background ----------------

  var bgInput = document.getElementById('bgColorInput');
  bgInput.addEventListener('input', function () {
    canvas.style.backgroundColor = bgInput.value;
  });
  bgInput.addEventListener('change', function () {
    postJSON('/admin/training/slides/' + slideId + '/background', { background_color: bgInput.value });
  });

  // ---------------- Filmstrip drag-to-reorder ----------------

  var filmstrip = document.getElementById('filmstrip');
  var dragged = null;

  if (filmstrip) {
    filmstrip.querySelectorAll('.filmstrip-thumb').forEach(function (thumb) {
      thumb.addEventListener('dragstart', function () {
        dragged = thumb;
        thumb.classList.add('dragging');
      });
      thumb.addEventListener('dragend', function () {
        thumb.classList.remove('dragging');
        dragged = null;
        var order = Array.prototype.map.call(
          filmstrip.querySelectorAll('.filmstrip-thumb'),
          function (t) { return t.dataset.slideId; }
        );
        var moduleId = filmstrip.dataset.moduleId;
        postJSON('/admin/training/' + moduleId + '/slides/reorder', { order: order });
      });
      thumb.addEventListener('dragover', function (e) {
        e.preventDefault();
        if (!dragged || dragged === thumb) return;
        var rect = thumb.getBoundingClientRect();
        var before = (e.clientX - rect.left) < rect.width / 2;
        filmstrip.insertBefore(dragged, before ? thumb : thumb.nextSibling);
      });
    });
  }

  // Warn before leaving with a pending debounced save still in flight.
  window.addEventListener('beforeunload', function (e) {
    var pending = activeTextRequests || Object.keys(pendingText).length;
    if (pending) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
})();
