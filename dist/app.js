    // =========================================================================
    // GLOBAL ERROR REPORTING & TAURI BRIDGE
    // =========================================================================
    const RUNNING_IN_TAURI = Boolean(window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function');
    const tauriInvoke = RUNNING_IN_TAURI ? window.__TAURI__.core.invoke : null;

    window.addEventListener('error', function(e) {
      try { showToast('App error: ' + (e.message || 'Unknown error'), 'error'); } catch (_) {}
    });
    window.addEventListener('unhandledrejection', function(e) {
      try {
        var msg = (e && e.reason && e.reason.message) ? e.reason.message : String(e.reason || 'Unknown error');
        showToast('Error: ' + msg, 'error');
      } catch (_) {}
    });

    // Configure PDF.js worker with safe fallback
    if (window.pdfjsLib) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.js';
    }
    var pdfWorkerFailed = false;

    async function loadPdfJsDoc(bytes) {
      var copy1 = new Uint8Array(bytes);
      if (pdfWorkerFailed) {
        return await pdfjsLib.getDocument({ data: copy1, disableWorker: true }).promise;
      }
      try {
        return await pdfjsLib.getDocument({ data: copy1 }).promise;
      } catch (err) {
        pdfWorkerFailed = true;
        var copy2 = new Uint8Array(bytes);
        return await pdfjsLib.getDocument({ data: copy2, disableWorker: true }).promise;
      }
    }

    // Loads files the OS handed to SwiftPDF (right-click > Open in SwiftPDF, Send to, Open with).
    var pendingOpenChain = Promise.resolve();
    function openPendingFiles() {
      pendingOpenChain = pendingOpenChain.then(async function() {
        var paths = await tauriInvoke('take_pending_files');
        if (!paths || paths.length === 0) return;
        var files = [];
        for (var i = 0; i < paths.length; i++) {
          try {
            var opened = await tauriInvoke('read_file_for_open', { path: paths[i] });
            files.push(new File([base64ToUint8(opened.data_base64)], opened.name));
          } catch (err) {
            showToast('Could not open ' + basenameOfPath(paths[i]) + ': ' + err, 'error');
          }
        }
        if (files.length > 0) await ingestFiles(files);
      }).catch(function(err) {
        console.error(err);
        showToast('Could not open files: ' + (err && err.message ? err.message : err), 'error');
      });
      return pendingOpenChain;
    }

    function uint8ToBase64(bytes) {
      var binary = '';
      var chunk = 0x8000;
      for (var i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      return btoa(binary);
    }

    function base64ToUint8(base64) {
      var bin = atob(base64);
      var arr = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return arr;
    }

    function basenameOfPath(p) {
      if (!p) return 'Choose Folder';
      var parts = p.replace(/[\\/]+$/, '').split(/[\\/]/);
      return parts[parts.length - 1] || p;
    }

    // =========================================================================
    // APPLICATION STATE
    // =========================================================================
    var state = {
      documents: new Map(),
      pages: [],
      splitAfterIndices: new Set(),
      segmentNames: {},
      activeView: 'organizer',
      activePageUid: null,
      editorTool: 'select',
      selectedAnnoId: null,
      zoom: 1.0,
      saveFolderPath: null,
      saveFolderName: 'Choose Folder',
      dragSourceIndex: null,
    };

    var GROUP_BADGE_STYLES = [
      'bg-indigo-500/15 text-indigo-400 border-indigo-500/30',
      'bg-amber-500/15 text-amber-400 border-amber-500/30',
      'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
      'bg-sky-500/15 text-sky-400 border-sky-500/30',
      'bg-rose-500/15 text-rose-400 border-rose-500/30',
      'bg-violet-500/15 text-violet-400 border-violet-500/30',
    ];

    // =========================================================================
    // INITIALIZATION
    // =========================================================================
    window.addEventListener('DOMContentLoaded', async function() {
      if (window.lucide) lucide.createIcons();
      setupGlobalDragAndDrop();
      setupKeyboardShortcuts();
      setupAnnotationLayerEvents();

      if (RUNNING_IN_TAURI) {
        document.getElementById('runtimeSubtitle').textContent = 'Native Tauri v2 Desktop';
        try {
          var savedFolder = await tauriInvoke('get_save_folder');
          if (savedFolder) {
            state.saveFolderPath = savedFolder;
            state.saveFolderName = basenameOfPath(savedFolder);
            document.getElementById('saveFolderLabel').textContent = state.saveFolderName;
          }
          var engine = await tauriInvoke('detect_docx_engine');
          document.getElementById('docxEngineBadge').textContent = 'DOCX Engine: ' + engine;
        } catch (err) {
          console.warn('Tauri init warning:', err);
        }
        // Files sent from Explorer / Finder ("Open in SwiftPDF")
        try {
          if (window.__TAURI__.event && typeof window.__TAURI__.event.listen === 'function') {
            await window.__TAURI__.event.listen('files-pending', function() { openPendingFiles(); });
          }
        } catch (err) {
          console.warn('Open-with listener warning:', err);
        }
        openPendingFiles();
      }
    });

    // =========================================================================
    // THEME TOGGLE & TOASTS
    // =========================================================================
    function toggleTheme() {
      var html = document.documentElement;
      var isDark = html.classList.toggle('dark');
      var icon = document.getElementById('themeIcon');
      icon.setAttribute('data-lucide', isDark ? 'sun' : 'moon');
      if (window.lucide) lucide.createIcons();
    }

    function showToast(message, type) {
      type = type || 'info';
      var container = document.getElementById('toastContainer');
      var el = document.createElement('div');
      var styles = {
        info: 'bg-studio-card border-studio-border text-studio-text',
        success: 'bg-emerald-950/90 border-emerald-500/40 text-emerald-200',
        warn: 'bg-amber-950/90 border-amber-500/40 text-amber-200',
        error: 'bg-red-950/90 border-red-500/40 text-red-200',
      };
      var icons = { info: 'info', success: 'check-circle-2', warn: 'alert-triangle', error: 'x-circle' };
      el.className = 'toast-enter pointer-events-auto flex items-center gap-2.5 px-4 py-2.5 rounded-xl border shadow-xl text-xs font-medium max-w-sm ' + (styles[type] || styles.info);
      el.innerHTML = '<i data-lucide="' + (icons[type] || 'info') + '" class="w-4 h-4 shrink-0"></i><span>' + escapeHtml(message) + '</span>';
      container.appendChild(el);
      if (window.lucide) lucide.createIcons();
      setTimeout(function() {
        el.style.opacity = '0';
        el.style.transition = 'opacity 0.25s ease';
        setTimeout(function() { el.remove(); }, 250);
      }, 3600);
    }

    function escapeHtml(str) {
      return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    // =========================================================================
    // PERSISTENT SAVE FOLDER & FILE SAVING
    // =========================================================================
    async function openSaveFolderPicker() {
      if (RUNNING_IN_TAURI) {
        try {
          var chosen = await tauriInvoke('pick_save_folder');
          if (chosen) {
            state.saveFolderPath = chosen;
            state.saveFolderName = basenameOfPath(chosen);
            document.getElementById('saveFolderLabel').textContent = state.saveFolderName;
            var modalFolder = document.getElementById('modalSaveFolderName');
            if (modalFolder) modalFolder.textContent = state.saveFolderName;
            showToast('Save folder set to "' + state.saveFolderName + '" (saved across restarts)', 'success');
          }
          return;
        } catch (err) {
          showToast('Folder picker error: ' + err, 'error');
          return;
        }
      }
      showToast('Desktop folder persistence requires the Tauri app.', 'warn');
    }

    async function saveBytesToDisk(bytes, filename, silent) {
      var safeName = sanitizeFilename(filename) + '.pdf';
      if (RUNNING_IN_TAURI) {
        if (!state.saveFolderPath) {
          var chosen = await tauriInvoke('pick_save_folder');
          if (!chosen) {
            showToast('Export cancelled — choose a save folder first.', 'warn');
            return false;
          }
          state.saveFolderPath = chosen;
          state.saveFolderName = basenameOfPath(chosen);
          document.getElementById('saveFolderLabel').textContent = state.saveFolderName;
        }
        try {
          var b64 = uint8ToBase64(bytes);
          await tauriInvoke('save_pdf_to_folder', {
            folderPath: state.saveFolderPath,
            fileName: safeName,
            dataBase64: b64,
          });
          if (!silent) showToast('Saved "' + safeName + '" to ' + state.saveFolderName, 'success');
          return true;
        } catch (err) {
          showToast('Failed to save ' + safeName + ': ' + err, 'error');
          return false;
        }
      }

      // Browser fallback
      var blob = new Blob([bytes], { type: 'application/pdf' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = safeName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function() { URL.revokeObjectURL(url); }, 1500);
      if (!silent) showToast('Downloaded "' + safeName + '"', 'success');
      return true;
    }

    // =========================================================================
    // FILE INPUT & DRAG-AND-DROP INGESTION
    // =========================================================================
    function triggerFileInput() {
      var input = document.getElementById('fileInput');
      input.value = '';
      input.click();
    }

    document.getElementById('fileInput').addEventListener('change', function(e) {
      if (e.target.files && e.target.files.length > 0) {
        ingestFiles(Array.from(e.target.files));
      }
    });

    function setupGlobalDragAndDrop() {
      var overlay = document.getElementById('globalDropOverlay');
      var dragCounter = 0;

      window.addEventListener('dragenter', function(e) {
        if (state.dragSourceIndex !== null) return;
        e.preventDefault();
        dragCounter++;
        overlay.classList.remove('hidden');
        overlay.classList.add('flex');
      });

      window.addEventListener('dragover', function(e) {
        if (state.dragSourceIndex !== null) return;
        e.preventDefault();
      });

      window.addEventListener('dragleave', function(e) {
        if (state.dragSourceIndex !== null) return;
        e.preventDefault();
        dragCounter = Math.max(0, dragCounter - 1);
        if (dragCounter === 0) {
          overlay.classList.add('hidden');
          overlay.classList.remove('flex');
        }
      });

      window.addEventListener('drop', function(e) {
        if (state.dragSourceIndex !== null) return;
        e.preventDefault();
        dragCounter = 0;
        overlay.classList.add('hidden');
        overlay.classList.remove('flex');
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          ingestFiles(Array.from(e.dataTransfer.files));
        }
      });
    }

    async function ingestFiles(files) {
      var addedPages = 0;
      for (var i = 0; i < files.length; i++) {
        var file = files[i];
        var ext = (file.name.split('.').pop() || '').toLowerCase();
        try {
          if (ext === 'pdf') {
            var bytes = new Uint8Array(await file.arrayBuffer());
            addedPages += await addPdfDocument(file.name, 'pdf', bytes);
          } else if (['png', 'jpg', 'jpeg', 'webp'].indexOf(ext) !== -1) {
            var imgPdf = await convertImageToPdfBytes(file);
            addedPages += await addPdfDocument(file.name, 'image', imgPdf);
          } else if (ext === 'docx') {
            var docxPdf = await convertDocxToPdfBytes(file);
            addedPages += await addPdfDocument(file.name, 'docx', docxPdf);
          } else {
            showToast('Unsupported file: ' + file.name, 'warn');
          }
        } catch (err) {
          console.error(err);
          showToast('Error loading ' + file.name + ': ' + (err.message || err), 'error');
        }
      }

      if (addedPages > 0) {
        showToast('Loaded ' + addedPages + ' page' + (addedPages > 1 ? 's' : ''), 'success');
        renderSidebarFiles();
        renderOrganizerGrid();
        updateSplitSummary();
      }
    }

    async function convertImageToPdfBytes(file) {
      var pdfDoc = await PDFLib.PDFDocument.create();
      var arrayBuf = await file.arrayBuffer();
      var ext = (file.name.split('.').pop() || '').toLowerCase();
      var embedded;

      if (ext === 'png') {
        embedded = await pdfDoc.embedPng(arrayBuf);
      } else if (ext === 'jpg' || ext === 'jpeg') {
        embedded = await pdfDoc.embedJpg(arrayBuf);
      } else {
        var bitmap = await createImageBitmap(file);
        var canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        var pngBuf = await (await fetch(canvas.toDataURL('image/png'))).arrayBuffer();
        embedded = await pdfDoc.embedPng(pngBuf);
      }

      var maxW = 612, maxH = 792;
      var w = embedded.width, h = embedded.height;
      if (w > maxW || h > maxH) {
        var scale = Math.min(maxW / w, maxH / h);
        w *= scale;
        h *= scale;
      }
      var page = pdfDoc.addPage([w, h]);
      page.drawImage(embedded, { x: 0, y: 0, width: w, height: h });
      return await pdfDoc.save();
    }

    async function convertDocxToPdfBytes(file) {
      var arrayBuffer = await file.arrayBuffer();

      // Hybrid Strategy: Try native LibreOffice / Microsoft Word via Rust first
      if (RUNNING_IN_TAURI) {
        try {
          showToast('Converting "' + file.name + '" via desktop DOCX engine...', 'info');
          var res = await tauriInvoke('convert_docx_to_pdf', {
            fileName: file.name,
            dataBase64: uint8ToBase64(new Uint8Array(arrayBuffer)),
          });
          if (res && res.ok && res.pdf_base64) {
            showToast('Converted "' + file.name + '" using ' + res.engine, 'success');
            return base64ToUint8(res.pdf_base64);
          }
        } catch (err) {
          console.warn('Native DOCX conversion fell back to built-in:', err);
        }
      }

      // Built-in Zero-Dependency Fallback (Mammoth + pdf-lib)
      var result = await mammoth.extractRawText({ arrayBuffer: arrayBuffer });
      var rawText = toWinAnsi(result.value || '(Empty Word Document)');
      var pdfDoc = await PDFLib.PDFDocument.create();
      var font = await pdfDoc.embedFont(PDFLib.StandardFonts.Helvetica);
      var fontBold = await pdfDoc.embedFont(PDFLib.StandardFonts.HelveticaBold);
      var pageW = 612, pageH = 792, margin = 54, maxWidth = pageW - margin * 2, fontSize = 11, lineHeight = 16;

      var page = pdfDoc.addPage([pageW, pageH]);
      var y = pageH - margin;
      page.drawText(toWinAnsi(file.name.replace(/\.docx$/i, '')), {
        x: margin, y: y, size: 16, font: fontBold, color: PDFLib.rgb(0.1, 0.12, 0.18)
      });
      y -= 28;

      var paragraphs = rawText.split(/\r?\n/);
      for (var pIdx = 0; pIdx < paragraphs.length; pIdx++) {
        var para = paragraphs[pIdx];
        if (!para.trim()) { y -= lineHeight * 0.6; continue; }
        var words = para.split(/\s+/);
        var line = '';
        for (var wIdx = 0; wIdx < words.length; wIdx++) {
          var word = words[wIdx];
          var test = line ? line + ' ' + word : word;
          if (font.widthOfTextAtSize(test, fontSize) > maxWidth && line) {
            if (y < margin) { page = pdfDoc.addPage([pageW, pageH]); y = pageH - margin; }
            page.drawText(line, { x: margin, y: y, size: fontSize, font: font, color: PDFLib.rgb(0.15, 0.18, 0.24) });
            y -= lineHeight;
            line = word;
          } else {
            line = test;
          }
        }
        if (line) {
          if (y < margin) { page = pdfDoc.addPage([pageW, pageH]); y = pageH - margin; }
          page.drawText(line, { x: margin, y: y, size: fontSize, font: font, color: PDFLib.rgb(0.15, 0.18, 0.24) });
          y -= lineHeight * 1.2;
        }
      }
      return await pdfDoc.save();
    }

    async function addPdfDocument(name, sourceType, pdfBytes) {
      var docId = 'doc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      var pdfjsDoc = await loadPdfJsDoc(pdfBytes);
      state.documents.set(docId, {
        id: docId,
        name: name,
        sourceType: sourceType,
        pdfBytes: pdfBytes,
        pdfjsDoc: pdfjsDoc,
        pageCount: pdfjsDoc.numPages,
      });

      for (var i = 1; i <= pdfjsDoc.numPages; i++) {
        var pdfPage = await pdfjsDoc.getPage(i);
        var baseVp = pdfPage.getViewport({ scale: 1 });
        var thumbScale = 240 / baseVp.width;
        var thumbVp = pdfPage.getViewport({ scale: thumbScale });
        var canvas = document.createElement('canvas');
        canvas.width = thumbVp.width;
        canvas.height = thumbVp.height;
        await pdfPage.render({ canvasContext: canvas.getContext('2d'), viewport: thumbVp }).promise;

        var rawAnnos = await pdfPage.getAnnotations();
        var formFields = [];
        for (var aIdx = 0; aIdx < rawAnnos.length; aIdx++) {
          var a = rawAnnos[aIdx];
          if (a.subtype === 'Widget' && a.fieldName) {
            var isCheck = a.fieldType === 'Btn' && !a.radioButton;
            var isText = a.fieldType === 'Tx';
            if (isText || isCheck) {
              formFields.push({
                name: a.fieldName,
                type: isCheck ? 'checkbox' : 'text',
                rect: a.rect,
                value: isCheck ? (a.fieldValue === 'Yes' || a.fieldValue === 'On') : (a.fieldValue || ''),
                multiline: Boolean(a.multiLine),
              });
            }
          }
        }

        state.pages.push({
          uid: 'pg_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8),
          docId: docId,
          sourcePageIndex: i - 1,
          rotation: 0,
          thumbnailDataUrl: canvas.toDataURL('image/jpeg', 0.82),
          width: baseVp.width,
          height: baseVp.height,
          annotations: [],
          formFields: formFields,
        });
      }
      return pdfjsDoc.numPages;
    }

    // =========================================================================
    // SAMPLE PDF GENERATOR (WITH REAL ACROFORM FIELDS)
    // =========================================================================
    async function loadSamplePdf() {
      var pdfDoc = await PDFLib.PDFDocument.create();
      var font = await pdfDoc.embedFont(PDFLib.StandardFonts.Helvetica);
      var fontBold = await pdfDoc.embedFont(PDFLib.StandardFonts.HelveticaBold);
      var form = pdfDoc.getForm();

      // Page 1: Interactive Intake Form
      var p1 = pdfDoc.addPage([612, 792]);
      p1.drawRectangle({ x: 0, y: 712, width: 612, height: 80, color: PDFLib.rgb(0.08, 0.1, 0.16) });
      p1.drawText('SWIFTPDF CLIENT INTAKE FORM', { x: 48, y: 748, size: 18, font: fontBold, color: PDFLib.rgb(1, 1, 1) });
      p1.drawText('Click directly into the blue fields to type, or use "Add Text" to annotate.', { x: 48, y: 728, size: 10, font: font, color: PDFLib.rgb(0.75, 0.8, 0.9) });

      p1.drawText('Full Name', { x: 48, y: 662, size: 11, font: fontBold, color: PDFLib.rgb(0.15, 0.18, 0.25) });
      var nameField = form.createTextField('client_full_name');
      nameField.setText('Alex Morgan');
      nameField.addToPage(p1, { x: 48, y: 632, width: 245, height: 24 });

      p1.drawText('Email Address', { x: 318, y: 662, size: 11, font: fontBold, color: PDFLib.rgb(0.15, 0.18, 0.25) });
      var emailField = form.createTextField('client_email');
      emailField.setText('alex@swiftpdf.studio');
      emailField.addToPage(p1, { x: 318, y: 632, width: 245, height: 24 });

      p1.drawText('Company / Organization', { x: 48, y: 590, size: 11, font: fontBold, color: PDFLib.rgb(0.15, 0.18, 0.25) });
      var companyField = form.createTextField('client_company');
      companyField.addToPage(p1, { x: 48, y: 560, width: 515, height: 24 });

      p1.drawText('Project Notes', { x: 48, y: 518, size: 11, font: fontBold, color: PDFLib.rgb(0.15, 0.18, 0.25) });
      var notesField = form.createTextField('project_notes');
      notesField.enableMultiline();
      notesField.setText('Try editing this form, adding movable text boxes, and splitting into separate PDFs!');
      notesField.addToPage(p1, { x: 48, y: 425, width: 515, height: 85 });

      var cbAgree = form.createCheckBox('agree_terms');
      cbAgree.check();
      cbAgree.addToPage(p1, { x: 48, y: 382, width: 16, height: 16 });
      p1.drawText('I confirm the information provided above is accurate.', { x: 74, y: 385, size: 11, font: font, color: PDFLib.rgb(0.15, 0.18, 0.25) });

      var cbRush = form.createCheckBox('rush_delivery');
      cbRush.addToPage(p1, { x: 48, y: 352, width: 16, height: 16 });
      p1.drawText('Request priority 24-hour turnaround.', { x: 74, y: 355, size: 11, font: font, color: PDFLib.rgb(0.15, 0.18, 0.25) });

      p1.drawRectangle({ x: 48, y: 120, width: 515, height: 180, borderColor: PDFLib.rgb(0.82, 0.85, 0.9), borderWidth: 1, color: PDFLib.rgb(0.98, 0.985, 1) });
      p1.drawText('FREEHAND ANNOTATION ZONE', { x: 64, y: 274, size: 10, font: fontBold, color: PDFLib.rgb(0.39, 0.4, 0.94) });
      p1.drawText('Switch to "Add Text" in the top bar and click anywhere in this box to add, drag, and resize text.', { x: 64, y: 254, size: 10, font: font, color: PDFLib.rgb(0.4, 0.45, 0.55) });

      // Page 2: Project Scope
      var p2 = pdfDoc.addPage([612, 792]);
      p2.drawRectangle({ x: 0, y: 740, width: 612, height: 52, color: PDFLib.rgb(0.39, 0.4, 0.94) });
      p2.drawText('PAGE 2 — PROJECT SCOPE & TIMELINE', { x: 48, y: 760, size: 14, font: fontBold, color: PDFLib.rgb(1, 1, 1) });
      p2.drawText('Tip: Click the scissors icon between Page 1 and Page 2 to split into two named PDFs.', { x: 48, y: 690, size: 11, font: font, color: PDFLib.rgb(0.2, 0.24, 0.32) });

      // Page 3: Signature Page
      var p3 = pdfDoc.addPage([612, 792]);
      p3.drawRectangle({ x: 0, y: 740, width: 612, height: 52, color: PDFLib.rgb(0.06, 0.58, 0.45) });
      p3.drawText('PAGE 3 — APPROVAL & SIGNATURE', { x: 48, y: 760, size: 14, font: fontBold, color: PDFLib.rgb(1, 1, 1) });
      p3.drawText('Authorized Signatory Name', { x: 48, y: 660, size: 11, font: fontBold, color: PDFLib.rgb(0.15, 0.18, 0.25) });
      var sigField = form.createTextField('signatory_name');
      sigField.addToPage(p3, { x: 48, y: 630, width: 280, height: 24 });

      var bytes = await pdfDoc.save();
      await addPdfDocument('Sample_Client_Packet.pdf', 'pdf', bytes);
      renderSidebarFiles();
      renderOrganizerGrid();
      updateSplitSummary();
      showToast('Loaded 3-page Sample PDF with interactive form fields!', 'success');
    }

    function clearWorkspace() {
      if (state.pages.length === 0) return;
      state.documents.clear();
      state.pages = [];
      state.splitAfterIndices.clear();
      state.segmentNames = {};
      state.activePageUid = null;
      state.selectedAnnoId = null;
      setView('organizer');
      renderSidebarFiles();
      renderOrganizerGrid();
      updateSplitSummary();
      showToast('Workspace cleared', 'info');
    }

    // =========================================================================
    // SIDEBAR & SPLIT SEGMENT HELPERS
    // =========================================================================
    function renderSidebarFiles() {
      var list = document.getElementById('fileList');
      document.getElementById('fileCountBadge').textContent = state.documents.size;
      if (state.documents.size === 0) {
        list.innerHTML = '<div class="text-center py-8 px-3 text-xs text-studio-muted">No files loaded yet.<br/>Drop PDF, Images, or Word docs to begin.</div>';
        return;
      }

      list.innerHTML = '';
      state.documents.forEach(function(doc) {
        var iconName = doc.sourceType === 'image' ? 'image' : doc.sourceType === 'docx' ? 'file-type' : 'file-text';
        var iconColor = doc.sourceType === 'image' ? 'text-emerald-400' : doc.sourceType === 'docx' ? 'text-blue-400' : 'text-red-400';
        var item = document.createElement('div');
        item.className = 'flex items-center gap-2.5 p-2 rounded-lg bg-studio-card/70 border border-studio-border text-xs';
        item.innerHTML =
          '<i data-lucide="' + iconName + '" class="w-4 h-4 ' + iconColor + ' shrink-0"></i>' +
          '<div class="min-w-0 flex-1">' +
            '<div class="font-medium truncate" title="' + escapeHtml(doc.name) + '">' + escapeHtml(doc.name) + '</div>' +
            '<div class="text-[10px] text-studio-muted">' + doc.pageCount + ' page' + (doc.pageCount > 1 ? 's' : '') + ' • ' + doc.sourceType.toUpperCase() + '</div>' +
          '</div>';
        list.appendChild(item);
      });
      if (window.lucide) lucide.createIcons();
    }

    function getSegmentsWithMeta() {
      var segments = [];
      if (state.pages.length === 0) return segments;
      var currentPages = [];
      var startIdx = 0;

      for (var i = 0; i < state.pages.length; i++) {
        currentPages.push(state.pages[i]);
        if (state.splitAfterIndices.has(i) || i === state.pages.length - 1) {
          var segIndex = segments.length;
          var key = 'seg_' + segIndex;
          var defaultName = 'SwiftPDF_Part_' + (segIndex + 1);
          if (!state.segmentNames[key]) state.segmentNames[key] = defaultName;
          segments.push({
            index: segIndex,
            key: key,
            name: state.segmentNames[key],
            startPage: startIdx + 1,
            endPage: i + 1,
            pages: currentPages.slice(),
          });
          currentPages = [];
          startIdx = i + 1;
        }
      }
      return segments;
    }

    function updateSegmentName(segKey, value) {
      state.segmentNames[segKey] = value;
      document.querySelectorAll('[data-seg-name-key="' + segKey + '"]').forEach(function(input) {
        if (input.value !== value) input.value = value;
      });
    }

    function sanitizeFilename(name) {
      var cleaned = String(name || '').replace(/\.pdf$/i, '').replace(/[<>:"/\\|?*]+/g, '_').trim();
      return cleaned || 'SwiftPDF_Document';
    }

    // =========================================================================
    // ORGANIZER GRID (DRAG-TO-REORDER & CUSTOM SPLIT POINTS)
    // =========================================================================
    function renderOrganizerGrid() {
      var emptyZone = document.getElementById('emptyDropZone');
      var gridContainer = document.getElementById('pageGridContainer');
      var toolbar = document.getElementById('organizerToolbar');
      var grid = document.getElementById('pageGrid');

      if (state.pages.length === 0) {
        emptyZone.classList.remove('hidden');
        gridContainer.classList.add('hidden');
        toolbar.classList.add('hidden');
        return;
      }

      emptyZone.classList.add('hidden');
      gridContainer.classList.remove('hidden');
      toolbar.classList.remove('hidden');
      grid.innerHTML = '';

      var segments = getSegmentsWithMeta();
      var hasSplits = segments.length > 1;

      if (hasSplits) {
        grid.className = 'flex flex-col gap-5';
      } else {
        grid.className = 'flex flex-wrap items-start gap-y-6';
      }

      segments.forEach(function(seg) {
        var containerEl = grid;

        if (hasSplits) {
          var badgeStyle = GROUP_BADGE_STYLES[seg.index % GROUP_BADGE_STYLES.length];
          var groupCard = document.createElement('div');
          groupCard.className = 'bg-studio-surface/75 border border-studio-border rounded-2xl p-4 shadow-sm';

          var pageRangeText = seg.startPage === seg.endPage
            ? 'Page ' + seg.startPage
            : 'Pages ' + seg.startPage + '–' + seg.endPage;

          var header = document.createElement('div');
          header.className = 'flex flex-wrap items-center justify-between gap-3 pb-3 mb-4 border-b border-studio-border';
          header.innerHTML =
            '<div class="flex items-center gap-2.5 flex-1 min-w-[240px]">' +
              '<span class="px-2.5 py-1 rounded-md border text-[11px] font-semibold shrink-0 ' + badgeStyle + '">PDF #' + (seg.index + 1) + ' • ' + pageRangeText + '</span>' +
              '<div class="flex items-center flex-1 max-w-sm bg-studio-bg border border-studio-border focus-within:border-accent rounded-lg px-2.5 py-1.5 transition-colors">' +
                '<i data-lucide="file-text" class="w-3.5 h-3.5 text-studio-muted mr-2 shrink-0"></i>' +
                '<input type="text" data-seg-name-key="' + seg.key + '" value="' + escapeHtml(seg.name) + '" placeholder="Enter PDF filename..." data-oninput="updateSegmentName(\'' + seg.key + '\', this.value)" class="w-full bg-transparent text-xs font-medium text-studio-text outline-none" />' +
                '<span class="text-[11px] text-studio-muted font-medium ml-1 shrink-0">.pdf</span>' +
              '</div>' +
            '</div>' +
            '<button data-onclick="exportSingleSegment(' + seg.index + ')" class="px-3 py-1.5 rounded-lg bg-studio-card hover:bg-studio-hover border border-studio-border text-xs font-medium flex items-center gap-1.5 transition-colors shrink-0">' +
              '<i data-lucide="download" class="w-3.5 h-3.5 text-ok"></i>' +
              '<span>Save PDF</span>' +
            '</button>';
          groupCard.appendChild(header);

          var row = document.createElement('div');
          row.className = 'flex flex-wrap items-start gap-y-4';
          groupCard.appendChild(row);
          grid.appendChild(groupCard);
          containerEl = row;
        }

        seg.pages.forEach(function(page, localIdx) {
          var index = (seg.startPage - 1) + localIdx;
          var doc = state.documents.get(page.docId);
          var hasForms = page.formFields.length > 0;
          var hasAnnos = page.annotations.length > 0;

          var card = document.createElement('div');
          card.draggable = true;
          card.dataset.index = index;
          card.className = 'group relative w-44 bg-studio-card border border-studio-border hover:border-accent/60 rounded-xl p-2.5 flex flex-col transition-all shadow-sm cursor-grab active:cursor-grabbing';

          card.innerHTML =
            '<div class="relative w-full aspect-[1/1.28] bg-white rounded-lg overflow-hidden mb-2 flex items-center justify-center border border-black/10" data-onclick="openPageInEditor(\'' + page.uid + '\')">' +
              '<img src="' + page.thumbnailDataUrl + '" class="max-w-full max-h-full object-contain transition-transform duration-200" style="transform: rotate(' + page.rotation + 'deg);" />' +
              '<div class="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-1.5">' +
                '<button data-onclick="event.stopPropagation(); openPageInEditor(\'' + page.uid + '\')" class="p-1.5 rounded-lg bg-accent text-white hover:bg-indigo-500 shadow" title="Preview & Edit"><i data-lucide="edit-3" class="w-3.5 h-3.5"></i></button>' +
                '<button data-onclick="event.stopPropagation(); rotatePage(' + index + ')" class="p-1.5 rounded-lg bg-studio-surface text-studio-text hover:bg-studio-hover shadow" title="Rotate 90°"><i data-lucide="rotate-cw" class="w-3.5 h-3.5"></i></button>' +
                '<button data-onclick="event.stopPropagation(); deletePage(' + index + ')" class="p-1.5 rounded-lg bg-red-500/90 text-white hover:bg-red-500 shadow" title="Delete Page"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>' +
              '</div>' +
              '<div class="absolute top-1.5 left-1.5 flex gap-1">' +
                (hasForms ? '<span class="px-1.5 py-0.5 rounded bg-accent text-white text-[9px] font-semibold shadow">Form</span>' : '') +
                (hasAnnos ? '<span class="px-1.5 py-0.5 rounded bg-ok text-white text-[9px] font-semibold shadow">Text</span>' : '') +
              '</div>' +
            '</div>' +
            '<div class="flex items-center justify-between gap-1 text-[11px]">' +
              '<span class="font-semibold text-studio-text">Page ' + (index + 1) + '</span>' +
              '<span class="text-studio-muted truncate max-w-[95px]" title="' + escapeHtml(doc ? doc.name : '') + '">' + escapeHtml(doc ? doc.name : '') + '</span>' +
            '</div>';

          card.addEventListener('dragstart', function(e) {
            state.dragSourceIndex = index;
            e.dataTransfer.effectAllowed = 'move';
            card.style.opacity = '0.45';
          });
          card.addEventListener('dragend', function() {
            state.dragSourceIndex = null;
            card.style.opacity = '1';
            document.querySelectorAll('.drag-over-card').forEach(function(el) { el.classList.remove('drag-over-card'); });
          });
          card.addEventListener('dragover', function(e) {
            if (state.dragSourceIndex === null) return;
            e.preventDefault();
            card.classList.add('drag-over-card');
          });
          card.addEventListener('dragleave', function() { card.classList.remove('drag-over-card'); });
          card.addEventListener('drop', function(e) {
            if (state.dragSourceIndex === null) return;
            e.preventDefault();
            e.stopPropagation();
            card.classList.remove('drag-over-card');
            var fromIdx = state.dragSourceIndex;
            var toIdx = index;
            if (fromIdx !== toIdx) {
              var moved = state.pages.splice(fromIdx, 1)[0];
              state.pages.splice(toIdx, 0, moved);
              renderOrganizerGrid();
              updateSplitSummary();
            }
          });

          containerEl.appendChild(card);

          if (localIdx < seg.pages.length - 1) {
            var isSplit = state.splitAfterIndices.has(index);
            var divider = document.createElement('div');
            divider.className = 'split-divider h-56 ' + (isSplit ? 'active' : '');
            divider.title = isSplit ? 'Remove split point' : 'Split into separate PDF here';
            divider.onclick = (function(idx) { return function() { toggleSplitAt(idx); }; })(index);
            divider.innerHTML = '<div class="split-line"></div><div class="split-btn"><i data-lucide="scissors" class="w-3 h-3"></i></div>';
            containerEl.appendChild(divider);
          }
        });

        if (hasSplits && seg.index < segments.length - 1) {
          var splitIdx = seg.endPage - 1;
          var removeBar = document.createElement('div');
          removeBar.className = 'flex items-center justify-center gap-3 -my-2';
          removeBar.innerHTML =
            '<div class="h-px flex-1 bg-split/40"></div>' +
            '<button data-onclick="toggleSplitAt(' + splitIdx + ')" class="px-3 py-1 rounded-full bg-split/15 hover:bg-split/25 border border-split/40 text-split text-[11px] font-semibold flex items-center gap-1.5 transition-colors">' +
              '<i data-lucide="scissors" class="w-3 h-3"></i>' +
              '<span>Split Point (Click to Merge Back)</span>' +
            '</button>' +
            '<div class="h-px flex-1 bg-split/40"></div>';
          grid.appendChild(removeBar);
        }
      });

      if (window.lucide) lucide.createIcons();
    }

    function toggleSplitAt(index) {
      if (state.splitAfterIndices.has(index)) state.splitAfterIndices.delete(index);
      else state.splitAfterIndices.add(index);
      renderOrganizerGrid();
      updateSplitSummary();
    }

    function clearAllSplits() {
      state.splitAfterIndices.clear();
      renderOrganizerGrid();
      updateSplitSummary();
    }

    function rotatePage(index) {
      state.pages[index].rotation = (state.pages[index].rotation + 90) % 360;
      renderOrganizerGrid();
    }

    function deletePage(index) {
      var removed = state.pages.splice(index, 1)[0];
      var nextSplits = new Set();
      state.splitAfterIndices.forEach(function(s) {
        if (s < index) nextSplits.add(s);
        else if (s > index) nextSplits.add(s - 1);
      });
      state.splitAfterIndices = nextSplits;
      if (state.activePageUid === removed.uid) {
        state.activePageUid = state.pages[0] ? state.pages[0].uid : null;
      }
      renderOrganizerGrid();
      updateSplitSummary();
    }

    function updateSplitSummary() {
      var count = state.pages.length;
      document.getElementById('pageSummaryText').textContent = count + ' Page' + (count !== 1 ? 's' : '');
      var validSplits = Array.from(state.splitAfterIndices).filter(function(i) { return i < count - 1; });
      var numOutputs = count === 0 ? 0 : validSplits.length + 1;

      var splitText = document.getElementById('splitSummaryText');
      var btnExportSplit = document.getElementById('btnExportSplit');
      var btnClearSplits = document.getElementById('btnClearSplits');

      if (numOutputs > 1) {
        splitText.innerHTML = '<span class="text-split font-semibold">' + numOutputs + ' Separate PDFs</span>';
        btnExportSplit.classList.remove('hidden');
        btnClearSplits.classList.remove('hidden');
        document.getElementById('btnExportSplitLabel').textContent = 'Export Split PDFs (' + numOutputs + ' files)';
      } else {
        splitText.textContent = '1 Output PDF';
        btnExportSplit.classList.add('hidden');
        btnClearSplits.classList.add('hidden');
      }
    }

    // =========================================================================
    // VIEW SWITCHING & EDITOR (CANVAS + FORMS + ANNOTATIONS)
    // =========================================================================
    function setView(view) {
      if (view === 'editor' && state.pages.length === 0) {
        showToast('Load a PDF or image first to open the editor.', 'warn');
        return;
      }
      state.activeView = view;
      var vOrg = document.getElementById('viewOrganizer');
      var vEdit = document.getElementById('viewEditor');
      var bOrg = document.getElementById('btnViewOrganizer');
      var bEdit = document.getElementById('btnViewEditor');

      if (view === 'organizer') {
        vOrg.classList.remove('hidden');
        vEdit.classList.add('hidden');
        bOrg.className = 'px-3 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-all bg-studio-card text-studio-text shadow-sm';
        bEdit.className = 'px-3 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-all text-studio-muted hover:text-studio-text';
        renderOrganizerGrid();
      } else {
        vOrg.classList.add('hidden');
        vEdit.classList.remove('hidden');
        bEdit.className = 'px-3 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-all bg-studio-card text-studio-text shadow-sm';
        bOrg.className = 'px-3 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 transition-all text-studio-muted hover:text-studio-text';
        if (!state.activePageUid && state.pages.length > 0) state.activePageUid = state.pages[0].uid;
        renderActiveEditorPage();
      }
    }

    function openPageInEditor(uid) {
      state.activePageUid = uid;
      setView('editor');
    }

    function getActivePage() {
      return state.pages.find(function(p) { return p.uid === state.activePageUid; }) || state.pages[0] || null;
    }

    function navigateEditorPage(delta) {
      var idx = state.pages.findIndex(function(p) { return p.uid === state.activePageUid; });
      if (idx === -1) return;
      var next = Math.max(0, Math.min(state.pages.length - 1, idx + delta));
      if (next !== idx) {
        state.activePageUid = state.pages[next].uid;
        state.selectedAnnoId = null;
        updateTextFormatBar();
        renderActiveEditorPage();
      }
    }

    function changeZoom(delta) {
      state.zoom = Math.max(0.4, Math.min(2.5, +(state.zoom + delta).toFixed(2)));
      renderActiveEditorPage();
    }

    function fitZoom() {
      var page = getActivePage();
      if (!page) return;
      var viewport = document.getElementById('editorViewport');
      var availW = viewport.clientWidth - 80;
      state.zoom = Math.max(0.5, Math.min(2.0, +(availW / page.width).toFixed(2)));
      renderActiveEditorPage();
    }

    async function renderActiveEditorPage() {
      var page = getActivePage();
      if (!page) return;
      var doc = state.documents.get(page.docId);
      var pageIndex = state.pages.indexOf(page);

      document.getElementById('editorPageIndicator').textContent = 'Page ' + (pageIndex + 1) + ' / ' + state.pages.length;
      document.getElementById('zoomLabel').textContent = Math.round(state.zoom * 100) + '%';

      var pdfPage = await doc.pdfjsDoc.getPage(page.sourcePageIndex + 1);
      var dpr = window.devicePixelRatio || 1;
      var viewport = pdfPage.getViewport({ scale: state.zoom, rotation: page.rotation });

      var canvas = document.getElementById('pdfCanvas');
      var stage = document.getElementById('pageStage');
      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = viewport.width + 'px';
      canvas.style.height = viewport.height + 'px';
      stage.style.width = viewport.width + 'px';
      stage.style.height = viewport.height + 'px';

      var ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      await pdfPage.render({ canvasContext: ctx, viewport: viewport }).promise;

      renderFormFieldsLayer(page, viewport);
      renderAnnotationsLayer(page);
    }

    function renderFormFieldsLayer(page, viewport) {
      var formLayer = document.getElementById('formLayer');
      formLayer.innerHTML = '';

      var badge = document.getElementById('formDetectedBadge');
      if (page.formFields.length > 0) {
        badge.classList.remove('hidden');
        badge.classList.add('flex');
        document.getElementById('formDetectedCount').textContent = page.formFields.length + ' form field' + (page.formFields.length > 1 ? 's' : '');
      } else {
        badge.classList.add('hidden');
        badge.classList.remove('flex');
      }

      page.formFields.forEach(function(field) {
        var r = viewport.convertToViewportRectangle(field.rect);
        var left = Math.min(r[0], r[2]), top = Math.min(r[1], r[3]);
        var width = Math.abs(r[2] - r[0]), height = Math.abs(r[3] - r[1]);

        if (field.type === 'checkbox') {
          var cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = Boolean(field.value);
          cb.className = 'pdf-form-checkbox';
          cb.style.left = left + 'px';
          cb.style.top = top + 'px';
          cb.style.width = width + 'px';
          cb.style.height = height + 'px';
          cb.addEventListener('change', function(e) { field.value = e.target.checked; });
          formLayer.appendChild(cb);
        } else {
          var input = document.createElement(field.multiline ? 'textarea' : 'input');
          if (!field.multiline) input.type = 'text';
          input.value = field.value || '';
          input.placeholder = field.name;
          input.className = 'pdf-form-input';
          input.style.left = left + 'px';
          input.style.top = top + 'px';
          input.style.width = width + 'px';
          input.style.height = height + 'px';
          input.style.fontSize = Math.max(10, Math.min(14, 11.5 * state.zoom)) + 'px';
          input.addEventListener('input', function(e) { field.value = e.target.value; });
          formLayer.appendChild(input);
        }
      });
    }

    function setEditorTool(tool) {
      state.editorTool = tool;
      var btnSel = document.getElementById('toolSelect');
      var btnTxt = document.getElementById('toolText');
      var annoLayer = document.getElementById('annotationLayer');

      if (tool === 'select') {
        btnSel.className = 'px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 bg-studio-card text-studio-text shadow-sm transition-all';
        btnTxt.className = 'px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 text-studio-muted hover:text-studio-text transition-all';
        annoLayer.classList.add('pointer-events-none');
        annoLayer.style.cursor = 'default';
      } else {
        btnTxt.className = 'px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 bg-accent text-white shadow-sm transition-all';
        btnSel.className = 'px-2.5 py-1 rounded-md text-xs font-medium flex items-center gap-1.5 text-studio-muted hover:text-studio-text transition-all';
        annoLayer.classList.remove('pointer-events-none');
        annoLayer.style.cursor = 'crosshair';
      }
    }

    function setupAnnotationLayerEvents() {
      var layer = document.getElementById('annotationLayer');
      var stage = document.getElementById('pageStage');

      stage.addEventListener('mousedown', function(e) {
        if (state.editorTool === 'select' && (e.target === stage || e.target.id === 'pdfCanvas')) {
          if (state.selectedAnnoId) {
            state.selectedAnnoId = null;
            var page = getActivePage();
            if (page) renderAnnotationsLayer(page);
            updateTextFormatBar();
          }
        }
      });

      layer.addEventListener('mousedown', function(e) {
        if (e.target !== layer) return;
        var page = getActivePage();
        if (!page) return;
        if (state.editorTool === 'text') {
          var rect = layer.getBoundingClientRect();
          var newAnno = {
            id: 'anno_' + Math.random().toString(36).slice(2, 9),
            xPct: Math.max(0, Math.min(0.75, (e.clientX - rect.left) / rect.width)),
            yPct: Math.max(0, Math.min(0.9, (e.clientY - rect.top) / rect.height)),
            wPct: 0.28,
            hPct: 0.06,
            text: 'Type here...',
            fontSize: 16,
            color: '#0F172A',
            bold: false,
          };
          page.annotations.push(newAnno);
          state.selectedAnnoId = newAnno.id;
          setEditorTool('select');
          renderAnnotationsLayer(page, true);
          updateTextFormatBar();
        } else {
          state.selectedAnnoId = null;
          renderAnnotationsLayer(page);
          updateTextFormatBar();
        }
      });
    }

    function renderAnnotationsLayer(page, focusSelected) {
      var layer = document.getElementById('annotationLayer');
      layer.innerHTML = '';

      page.annotations.forEach(function(anno) {
        var isSelected = anno.id === state.selectedAnnoId;
        var box = document.createElement('div');
        box.className = 'anno-box ' + (isSelected ? 'selected' : '');
        box.style.left = (anno.xPct * 100) + '%';
        box.style.top = (anno.yPct * 100) + '%';
        box.style.width = (anno.wPct * 100) + '%';
        box.style.height = (anno.hPct * 100) + '%';

        var textarea = document.createElement('textarea');
        textarea.className = 'anno-textarea';
        textarea.value = anno.text;
        textarea.style.fontSize = (anno.fontSize * state.zoom) + 'px';
        textarea.style.color = anno.color;
        textarea.style.fontWeight = anno.bold ? '700' : '400';

        textarea.addEventListener('input', function(e) { anno.text = e.target.value; });
        textarea.addEventListener('focus', function() {
          if (state.selectedAnnoId !== anno.id) {
            state.selectedAnnoId = anno.id;
            renderAnnotationsLayer(page, false);
            updateTextFormatBar();
          }
        });

        box.addEventListener('mousedown', function(e) {
          if (e.target.classList.contains('anno-resize-handle')) return;
          e.stopPropagation();
          if (state.selectedAnnoId !== anno.id) {
            state.selectedAnnoId = anno.id;
            updateTextFormatBar();
            document.querySelectorAll('.anno-box').forEach(function(b) { b.classList.remove('selected'); });
            box.classList.add('selected');
          }
          var layerRect = layer.getBoundingClientRect();
          var startX = e.clientX, startY = e.clientY;
          var origX = anno.xPct, origY = anno.yPct;

          function onMove(mv) {
            anno.xPct = Math.max(0, Math.min(1 - anno.wPct, origX + (mv.clientX - startX) / layerRect.width));
            anno.yPct = Math.max(0, Math.min(1 - anno.hPct, origY + (mv.clientY - startY) / layerRect.height));
            box.style.left = (anno.xPct * 100) + '%';
            box.style.top = (anno.yPct * 100) + '%';
          }
          function onUp() {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
          }
          window.addEventListener('mousemove', onMove);
          window.addEventListener('mouseup', onUp);
        });

        box.appendChild(textarea);

        if (isSelected) {
          var handle = document.createElement('div');
          handle.className = 'anno-resize-handle';
          handle.addEventListener('mousedown', function(e) {
            e.stopPropagation();
            e.preventDefault();
            var layerRect = layer.getBoundingClientRect();
            var startX = e.clientX, startY = e.clientY;
            var origW = anno.wPct, origH = anno.hPct;

            function onResize(mv) {
              anno.wPct = Math.max(0.06, Math.min(1 - anno.xPct, origW + (mv.clientX - startX) / layerRect.width));
              anno.hPct = Math.max(0.03, Math.min(1 - anno.yPct, origH + (mv.clientY - startY) / layerRect.height));
              box.style.width = (anno.wPct * 100) + '%';
              box.style.height = (anno.hPct * 100) + '%';
            }
            function onUp() {
              window.removeEventListener('mousemove', onResize);
              window.removeEventListener('mouseup', onUp);
            }
            window.addEventListener('mousemove', onResize);
            window.addEventListener('mouseup', onUp);
          });
          box.appendChild(handle);
        }

        layer.appendChild(box);
        if (isSelected && focusSelected) {
          setTimeout(function() { textarea.focus(); textarea.select(); }, 10);
        }
      });
    }

    function getSelectedAnnotation() {
      var page = getActivePage();
      if (!page || !state.selectedAnnoId) return null;
      return page.annotations.find(function(a) { return a.id === state.selectedAnnoId; }) || null;
    }

    function updateTextFormatBar() {
      var bar = document.getElementById('textFormatBar');
      var anno = getSelectedAnnotation();
      if (!anno) {
        bar.classList.add('hidden');
        bar.classList.remove('flex');
        return;
      }
      bar.classList.remove('hidden');
      bar.classList.add('flex');
      document.getElementById('annoFontSize').value = String(anno.fontSize);
      document.getElementById('annoColor').value = anno.color;
      var boldBtn = document.getElementById('annoBoldBtn');
      boldBtn.className = anno.bold
        ? 'px-2 py-1 rounded-md bg-accent text-white border border-accent text-xs font-bold'
        : 'px-2 py-1 rounded-md bg-studio-bg border border-studio-border text-xs font-bold hover:bg-studio-hover';
    }

    function updateSelectedAnnotationStyle() {
      var anno = getSelectedAnnotation();
      if (!anno) return;
      anno.fontSize = parseInt(document.getElementById('annoFontSize').value, 10) || 16;
      anno.color = document.getElementById('annoColor').value;
      renderAnnotationsLayer(getActivePage(), false);
    }

    function toggleSelectedAnnotationBold() {
      var anno = getSelectedAnnotation();
      if (!anno) return;
      anno.bold = !anno.bold;
      updateTextFormatBar();
      renderAnnotationsLayer(getActivePage(), false);
    }

    function deleteSelectedAnnotation() {
      var page = getActivePage();
      if (!page || !state.selectedAnnoId) return;
      page.annotations = page.annotations.filter(function(a) { return a.id !== state.selectedAnnoId; });
      state.selectedAnnoId = null;
      updateTextFormatBar();
      renderAnnotationsLayer(page, false);
    }

    function setupKeyboardShortcuts() {
      window.addEventListener('keydown', function(e) {
        var tag = document.activeElement && document.activeElement.tagName;
        var isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
        if (e.key === 'Escape') {
          state.selectedAnnoId = null;
          setEditorTool('select');
          updateTextFormatBar();
          if (state.activeView === 'editor') {
            var p = getActivePage();
            if (p) renderAnnotationsLayer(p, false);
          }
        } else if ((e.key === 'Delete' || e.key === 'Backspace') && !isTyping && state.selectedAnnoId) {
          deleteSelectedAnnotation();
        } else if (state.activeView === 'editor' && !isTyping) {
          if (e.key === 'ArrowLeft') navigateEditorPage(-1);
          if (e.key === 'ArrowRight') navigateEditorPage(1);
        }
      });
    }

    // =========================================================================
    // PDF EXPORT ENGINE (COMBINED + INDIVIDUALLY NAMED SPLIT PDFs)
    // =========================================================================
    function toWinAnsi(str) {
      return String(str || '')
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u201C\u201D]/g, '"')
        .replace(/[\u2013\u2014]/g, '-')
        .replace(/\u2026/g, '...')
        .replace(/\u2022/g, '*')
        .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');
    }

    function hexToPdfRgb(hex) {
      var c = (hex || '#0F172A').replace('#', '');
      return PDFLib.rgb(
        parseInt(c.slice(0, 2), 16) / 255,
        parseInt(c.slice(2, 4), 16) / 255,
        parseInt(c.slice(4, 6), 16) / 255
      );
    }

    async function buildSegmentPdfBytes(segmentPages) {
      var outDoc = await PDFLib.PDFDocument.create();
      var fontRegular = await outDoc.embedFont(PDFLib.StandardFonts.Helvetica);
      var fontBold = await outDoc.embedFont(PDFLib.StandardFonts.HelveticaBold);
      var preparedSrcDocs = new Map();

      for (var pIdx = 0; pIdx < segmentPages.length; pIdx++) {
        var pageObj = segmentPages[pIdx];
        var srcDoc = preparedSrcDocs.get(pageObj.docId);

        if (!srcDoc) {
          srcDoc = await PDFLib.PDFDocument.load(state.documents.get(pageObj.docId).pdfBytes, { ignoreEncryption: true });
          try {
            var form = srcDoc.getForm();
            var srcFont = await srcDoc.embedFont(PDFLib.StandardFonts.Helvetica);
            var docPages = state.pages.filter(function(p) { return p.docId === pageObj.docId; });
            for (var dIdx = 0; dIdx < docPages.length; dIdx++) {
              var dp = docPages[dIdx];
              for (var fIdx = 0; fIdx < dp.formFields.length; fIdx++) {
                var f = dp.formFields[fIdx];
                try {
                  if (f.type === 'text') {
                    form.getTextField(f.name).setText(toWinAnsi(f.value || ''));
                  } else if (f.type === 'checkbox') {
                    var cb = form.getCheckBox(f.name);
                    if (f.value) cb.check(); else cb.uncheck();
                  }
                } catch (_) {}
              }
            }
            form.updateFieldAppearances(srcFont);
          } catch (_) {}
          preparedSrcDocs.set(pageObj.docId, srcDoc);
        }

        var copiedArr = await outDoc.copyPages(srcDoc, [pageObj.sourcePageIndex]);
        var copiedPage = copiedArr[0];
        outDoc.addPage(copiedPage);

        var curRot = copiedPage.getRotation().angle || 0;
        if (pageObj.rotation !== 0) {
          copiedPage.setRotation(PDFLib.degrees((curRot + pageObj.rotation) % 360));
        }

        var size = copiedPage.getSize();
        var pW = size.width, pH = size.height;

        for (var aIdx = 0; aIdx < pageObj.annotations.length; aIdx++) {
          var anno = pageObj.annotations[aIdx];
          var safeText = toWinAnsi(anno.text);
          if (!safeText || !safeText.trim()) continue;
          var font = anno.bold ? fontBold : fontRegular;
          var color = hexToPdfRgb(anno.color || '#0F172A');
          var x = anno.xPct * pW;
          var maxBoxW = anno.wPct * pW;
          var y = pH - (anno.yPct * pH) - anno.fontSize;

          var rawLines = safeText.split(/\r?\n/);
          for (var lIdx = 0; lIdx < rawLines.length; lIdx++) {
            var words = rawLines[lIdx].split(/\s+/);
            var current = '';
            for (var wIdx = 0; wIdx < words.length; wIdx++) {
              var w = words[wIdx];
              var test = current ? current + ' ' + w : w;
              if (font.widthOfTextAtSize(test, anno.fontSize) > maxBoxW && current) {
                copiedPage.drawText(current, { x: x, y: y, size: anno.fontSize, font: font, color: color });
                y -= anno.fontSize * 1.25;
                current = w;
              } else {
                current = test;
              }
            }
            if (current) {
              copiedPage.drawText(current, { x: x, y: y, size: anno.fontSize, font: font, color: color });
              y -= anno.fontSize * 1.25;
            }
          }
        }
      }
      return await outDoc.save();
    }

    async function exportCombinedPdf() {
      if (state.pages.length === 0) return;
      try {
        var bytes = await buildSegmentPdfBytes(state.pages);
        await saveBytesToDisk(bytes, 'SwiftPDF_Combined', false);
      } catch (err) {
        console.error(err);
        showToast('Export failed: ' + (err.message || err), 'error');
      }
    }

    async function exportSingleSegment(segIndex) {
      var seg = getSegmentsWithMeta()[segIndex];
      if (!seg) return;
      try {
        var bytes = await buildSegmentPdfBytes(seg.pages);
        var ok = await saveBytesToDisk(bytes, seg.name, false);
        if (ok) {
          var statusEl = document.getElementById('modal-seg-status-' + segIndex);
          if (statusEl) {
            statusEl.innerHTML = '<i data-lucide="check-circle-2" class="w-4 h-4 text-ok"></i>';
            if (window.lucide) lucide.createIcons();
          }
        }
      } catch (err) {
        console.error(err);
        showToast('Failed to export "' + seg.name + '": ' + (err.message || err), 'error');
      }
    }

    function openSplitExportModal() {
      var segments = getSegmentsWithMeta();
      if (segments.length <= 1) {
        exportCombinedPdf();
        return;
      }

      document.getElementById('modalSaveFolderName').textContent = state.saveFolderName;
      document.getElementById('btnConfirmExportAllLabel').textContent = 'Export All (' + segments.length + ' PDFs)';

      var list = document.getElementById('splitExportList');
      list.innerHTML = '';

      segments.forEach(function(seg) {
        var badgeStyle = GROUP_BADGE_STYLES[seg.index % GROUP_BADGE_STYLES.length];
        var rangeText = seg.startPage === seg.endPage ? 'Page ' + seg.startPage : 'Pages ' + seg.startPage + '–' + seg.endPage;
        var row = document.createElement('div');
        row.className = 'flex items-center gap-2.5 p-3 rounded-xl bg-studio-bg border border-studio-border';
        row.innerHTML =
          '<span class="px-2 py-1 rounded-md border text-[10px] font-semibold shrink-0 ' + badgeStyle + '">' + rangeText + '</span>' +
          '<div class="flex items-center flex-1 bg-studio-surface border border-studio-border focus-within:border-accent rounded-lg px-2.5 py-1.5">' +
            '<input type="text" data-seg-name-key="' + seg.key + '" value="' + escapeHtml(seg.name) + '" data-oninput="updateSegmentName(\'' + seg.key + '\', this.value)" class="w-full bg-transparent text-xs font-medium text-studio-text outline-none" />' +
            '<span class="text-[11px] text-studio-muted font-medium ml-1 shrink-0">.pdf</span>' +
          '</div>' +
          '<button data-onclick="exportSingleSegment(' + seg.index + ')" class="px-2.5 py-1.5 rounded-lg bg-studio-card hover:bg-studio-hover border border-studio-border text-xs font-medium flex items-center gap-1 shrink-0" title="Save this PDF">' +
            '<i data-lucide="download" class="w-3.5 h-3.5 text-ok"></i>' +
            '<span>Save</span>' +
          '</button>' +
          '<div id="modal-seg-status-' + seg.index + '" class="w-5 flex items-center justify-center shrink-0"></div>';
        list.appendChild(row);
      });

      var modal = document.getElementById('splitExportModal');
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      if (window.lucide) lucide.createIcons();
    }

    function closeSplitExportModal() {
      var modal = document.getElementById('splitExportModal');
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }

    async function exportAllSplitPdfs() {
      var segments = getSegmentsWithMeta();
      var btn = document.getElementById('btnConfirmExportAllSplits');
      btn.disabled = true;
      btn.classList.add('opacity-60');

      var savedCount = 0;
      try {
        for (var i = 0; i < segments.length; i++) {
          var seg = segments[i];
          var bytes = await buildSegmentPdfBytes(seg.pages);
          var ok = await saveBytesToDisk(bytes, seg.name, true);
          if (ok) {
            savedCount++;
            var statusEl = document.getElementById('modal-seg-status-' + seg.index);
            if (statusEl) {
              statusEl.innerHTML = '<i data-lucide="check-circle-2" class="w-4 h-4 text-ok"></i>';
              if (window.lucide) lucide.createIcons();
            }
          } else {
            break;
          }
        }
        if (savedCount > 0) {
          showToast('Exported ' + savedCount + ' separate PDFs to "' + state.saveFolderName + '"!', 'success');
        }
      } catch (err) {
        console.error(err);
        showToast('Split export failed: ' + (err.message || err), 'error');
      } finally {
        btn.disabled = false;
        btn.classList.remove('opacity-60');
      }
    }

    // =========================================================================
    // EVENT DISPATCHER (no inline handlers, so it works under Tauri's script policy)
    // =========================================================================
    function parseHandlerArgs(argStr, el) {
      var out = [], re = /\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|this\.value|-?\d+(?:\.\d+)?)\s*(?:,|$)/g, m;
      if (!argStr.trim()) return out;
      while ((m = re.exec(argStr)) && m[0] !== '') {
        var tok = m[1];
        if (tok === 'this.value') out.push(el.value);
        else if (tok[0] === "'" || tok[0] === '"') out.push(tok.slice(1, -1).replace(/\\(.)/g, '$1'));
        else out.push(Number(tok));
      }
      return out;
    }
    function runHandler(code, el, e) {
      var stop = false;
      code.split(';').map(function(x) { return x.trim(); }).filter(Boolean).forEach(function(stmt) {
        if (stmt === 'event.stopPropagation()') { stop = true; return; }
        var m = stmt.match(/^(\w+)\(([\s\S]*)\)$/);
        if (!m || typeof window[m[1]] !== 'function') { console.warn('Unknown handler: ' + stmt); return; }
        window[m[1]].apply(el, parseHandlerArgs(m[2], el));
      });
      return stop;
    }
    ['click', 'input', 'change'].forEach(function(type) {
      document.addEventListener(type, function(e) {
        var el = e.target;
        while (el && el !== document) {
          var code = el.getAttribute && el.getAttribute('data-on' + type);
          if (code && runHandler(code, el, e)) break;
          el = el.parentNode;
        }
      });
    });
