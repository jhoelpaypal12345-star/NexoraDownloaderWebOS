(function () {
    'use strict';

    var STORAGE_FAVS = 'nexora_webos_favorites_v1';
    var STORAGE_HISTORY = 'nexora_webos_history_v1';
    var STORAGE_SETTINGS = 'nexora_webos_settings_v1';

    var state = {
        screen: 'home',
        downloads: [],
        files: [],
        downloadDir: '',
        favorites: loadJson(STORAGE_FAVS, []),
        history: loadJson(STORAGE_HISTORY, []),
        settings: loadJson(STORAGE_SETTINGS, { darkTheme: false, maxConcurrent: 3 }),
        numpadCode: ''
    };

    function loadJson(key, fallback) {
        try {
            var raw = localStorage.getItem(key);
            return raw ? JSON.parse(raw) : fallback;
        } catch (e) {
            return fallback;
        }
    }

    function saveJson(key, value) {
        try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
    }

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function formatBytes(bytes) {
        if (!bytes || bytes < 0) return 'Desconocido';
        if (bytes < 1024) return bytes + ' B';
        var kb = bytes / 1024;
        if (kb < 1024) return kb.toFixed(1) + ' KB';
        var mb = kb / 1024;
        if (mb < 1024) return mb.toFixed(2) + ' MB';
        return (mb / 1024).toFixed(2) + ' GB';
    }

    function formatEta(secs) {
        if (secs < 0) return 'Calculando...';
        if (secs === 0) return '< 1s';
        var m = Math.floor(secs / 60);
        var s = secs % 60;
        return m > 0 ? (m + 'm ' + s + 's') : (s + 's');
    }

    var toastTimer = null;
    function showToast(msg) {
        var el = document.getElementById('toast');
        el.textContent = msg;
        el.classList.add('show');
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { el.classList.remove('show'); }, 3800);
    }

    function classifyInput(raw) {
        var cleaned = String(raw || '').trim();
        if (!cleaned) return { type: 'empty' };
        var compact = cleaned.replace(/[\s-]/g, '');
        if (/^\d{4,9}$/.test(compact)) {
            return { type: 'code', value: compact };
        }
        var lower = cleaned.toLowerCase();
        if (/^(javascript|data|file|vbscript):/.test(lower)) {
            return { type: 'invalid' };
        }
        var url = /^https?:\/\//i.test(cleaned) ? cleaned : ('https://' + cleaned);
        if (/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(url)) {
            return { type: 'url', value: url };
        }
        return { type: 'invalid' };
    }

    function switchScreen(name) {
        state.screen = name;
        var screens = document.querySelectorAll('.screen');
        for (var i = 0; i < screens.length; i++) {
            screens[i].classList.toggle('active', screens[i].id === 'screen-' + name);
        }
        var navs = document.querySelectorAll('.nav-item');
        for (var j = 0; j < navs.length; j++) {
            navs[j].classList.toggle('active', navs[j].getAttribute('data-screen') === name);
        }
        if (name === 'files') refreshFiles();
        if (name === 'downloads') pollDownloads();
        if (name === 'history') renderHistory();
        if (name === 'favorites') renderFavorites();
    }

    function applyTheme() {
        document.body.classList.toggle('dark-theme', Boolean(state.settings.darkTheme));
        document.getElementById('btnThemeLight').className = state.settings.darkTheme ? 'btn btn-ghost' : 'btn btn-primary';
        document.getElementById('btnThemeDark').className = state.settings.darkTheme ? 'btn btn-primary' : 'btn btn-ghost';
        document.getElementById('concValue').textContent = String(state.settings.maxConcurrent);
        document.getElementById('downloadsSubtitle').textContent =
            'Hasta ' + state.settings.maxConcurrent + ' descargas simultáneas • Reanudación HTTP Range';
    }

    function updateDetectPill() {
        var input = document.getElementById('homeInput').value;
        var pill = document.getElementById('detectPill');
        var res = classifyInput(input);
        if (res.type === 'code') {
            pill.className = 'pill code';
            pill.textContent = 'Código AFTVnews: ' + res.value;
        } else if (res.type === 'url') {
            pill.className = 'pill';
            pill.textContent = 'URL directa detectada';
        } else if (res.type === 'invalid') {
            pill.className = 'pill warn';
            pill.textContent = 'Formato no reconocido';
        } else {
            pill.className = 'pill';
            pill.textContent = 'Detección automática';
        }
    }

    function submitTarget(rawInput, forceBrowser) {
        var res = classifyInput(rawInput);
        if (res.type === 'empty' || res.type === 'invalid') {
            showToast('Introduce un código numérico (4-9 dígitos) o una URL http/https válida.');
            return;
        }
        var banner = document.getElementById('resolvingBanner');
        banner.style.display = 'block';
        banner.textContent = res.type === 'code'
            ? ('Resolviendo https://go.aftvnews.com/' + res.value + '...')
            : 'Analizando enlace...';

        window.NexoraBridge.resolveCode(res.value, function (info) {
            banner.style.display = 'none';
            if (forceBrowser || info.isWebPage) {
                openInBrowser(info.resolvedUrl);
                showToast('Abierto en el navegador integrado.');
            } else {
                window.NexoraBridge.startDownload({
                    url: info.resolvedUrl,
                    fileName: info.suggestedName,
                    aftvCode: info.aftvCode,
                    totalBytes: info.contentLength
                }, function (dlRes) {
                    showToast('Descarga iniciada: ' + (dlRes.download ? dlRes.download.fileName : info.suggestedName));
                    switchScreen('downloads');
                    pollDownloads();
                }, function (err) {
                    showToast(err);
                });
            }
        }, function (err) {
            banner.style.display = 'none';
            if (forceBrowser && res.type === 'url') {
                openInBrowser(res.value);
            } else {
                showToast(err);
            }
        });
    }

    function openInBrowser(url) {
        document.getElementById('browserUrlInput').value = url;
        document.getElementById('browserFrame').src = url;
        switchScreen('browser');
    }

    function addFavorite(title, rawTarget) {
        var res = classifyInput(rawTarget);
        if (res.type !== 'code' && res.type !== 'url') {
            showToast('Introduce un código o URL válida para guardar en favoritos.');
            return;
        }
        var cleanTitle = String(title || '').trim() || (res.type === 'code' ? ('Código ' + res.value) : res.value);
        state.favorites = state.favorites.filter(function (f) { return f.target !== res.value; });
        state.favorites.unshift({
            id: String(Date.now()),
            title: cleanTitle,
            target: res.value,
            isCode: res.type === 'code'
        });
        saveJson(STORAGE_FAVS, state.favorites);
        renderFavorites();
        renderHomeQuickFavorites();
        showToast('Guardado en favoritos.');
    }

    function renderHomeQuickFavorites() {
        var sec = document.getElementById('homeFavSection');
        var grid = document.getElementById('homeFavGrid');
        if (!state.favorites.length) {
            sec.style.display = 'none';
            return;
        }
        sec.style.display = 'block';
        var html = '';
        var slice = state.favorites.slice(0, 4);
        for (var i = 0; i < slice.length; i++) {
            var f = slice[i];
            html += '<button class="quick-tile" data-quick-target="' + escapeHtml(f.target) + '">' +
                '<div class="item-title" style="font-size:21px;">' + escapeHtml(f.title) + '</div>' +
                '<div class="item-sub" style="font-size:17px;">' + escapeHtml(f.target) + '</div>' +
                '</button>';
        }
        grid.innerHTML = html;
        var tiles = grid.querySelectorAll('.quick-tile');
        for (var j = 0; j < tiles.length; j++) {
            tiles[j].addEventListener('click', function () {
                var t = this.getAttribute('data-quick-target');
                document.getElementById('homeInput').value = t;
                updateDetectPill();
                submitTarget(t, false);
            });
        }
    }

    function pollDownloads() {
        window.NexoraBridge.getDownloads(function (res) {
            state.downloads = res.downloads || [];
            if (res.downloadDir) state.downloadDir = res.downloadDir;

            // Sync terminal items into persistent local history
            var changedHistory = false;
            for (var i = 0; i < state.downloads.length; i++) {
                var d = state.downloads[i];
                if (d.status === 'COMPLETED' || d.status === 'FAILED' || d.status === 'CANCELLED') {
                    var exists = state.history.some(function (h) { return h.id === d.id && h.status === d.status; });
                    if (!exists) {
                        state.history = state.history.filter(function (h) { return h.id !== d.id; });
                        state.history.unshift(d);
                        changedHistory = true;
                    }
                }
            }
            if (changedHistory) {
                state.history = state.history.slice(0, 100);
                saveJson(STORAGE_HISTORY, state.history);
            }
            renderActiveDownloads();
        }, function () {
            renderActiveDownloads();
        });
    }

    function renderActiveDownloads() {
        var active = state.downloads.filter(function (d) {
            return d.status === 'QUEUED' || d.status === 'DOWNLOADING' || d.status === 'PAUSED';
        });
        var badge = document.getElementById('activeBadge');
        badge.style.display = active.length > 0 ? 'inline-block' : 'none';
        badge.textContent = String(active.length);

        var container = document.getElementById('activeDownloadsList');
        if (!active.length) {
            container.innerHTML = '<div class="glass-card empty-state">No hay descargas activas en este momento.</div>';
            return;
        }

        var html = '';
        for (var i = 0; i < active.length; i++) {
            var d = active[i];
            var pct = d.totalBytes > 0 ? Math.min(100, Math.round((d.downloadedBytes / d.totalBytes) * 100)) : 0;
            var sizeStr = d.totalBytes > 0
                ? (formatBytes(d.downloadedBytes) + ' / ' + formatBytes(d.totalBytes))
                : formatBytes(d.downloadedBytes);
            var speedStr = d.status === 'DOWNLOADING'
                ? (' • ' + formatBytes(d.speedBytesPerSec) + '/s • Restante: ' + formatEta(d.etaSeconds))
                : '';

            html += '<div class="glass-card">' +
                '<div class="screen-header">' +
                '<div class="item-meta"><div class="item-title">' + escapeHtml(d.fileName) + '</div>' +
                '<div class="item-sub">' + escapeHtml(d.resolvedUrl) + '</div></div>' +
                '<span class="pill ' + (d.status === 'PAUSED' ? 'warn' : '') + '">' + escapeHtml(d.status) + '</span>' +
                '</div>' +
                '<div class="progress-track"><div class="progress-fill" style="width:' + pct + '%;"></div></div>' +
                '<div class="screen-header">' +
                '<div class="item-sub" style="margin:0;">' + (d.totalBytes > 0 ? (pct + '% • ') : '') + sizeStr + speedStr + '</div>' +
                '<div class="btn-row">' +
                (d.status === 'PAUSED'
                    ? '<button class="btn btn-primary" data-resume="' + d.id + '">Reanudar</button>'
                    : '<button class="btn btn-secondary" data-pause="' + d.id + '">Pausar</button>') +
                '<button class="btn btn-danger" data-cancel="' + d.id + '">Cancelar</button>' +
                '</div></div></div>';
        }
        container.innerHTML = html;

        bindAction('[data-pause]', function (id) { window.NexoraBridge.pauseDownload(id, pollDownloads); });
        bindAction('[data-resume]', function (id) { window.NexoraBridge.resumeDownload(id, pollDownloads); });
        bindAction('[data-cancel]', function (id) { window.NexoraBridge.cancelDownload(id, pollDownloads); });
    }

    function refreshFiles() {
        window.NexoraBridge.listFiles(function (res) {
            state.files = res.files || [];
            if (res.downloadDir) {
                state.downloadDir = res.downloadDir;
                document.getElementById('filesFolderPath').textContent = 'Carpeta: ' + res.downloadDir;
            }
            renderFiles();
        }, function () {
            renderFiles();
        });
    }

    function renderFiles() {
        var container = document.getElementById('filesList');
        if (!state.files.length) {
            container.innerHTML = '<div class="glass-card empty-state">Aún no hay archivos descargados.</div>';
            return;
        }
        var html = '';
        for (var i = 0; i < state.files.length; i++) {
            var f = state.files[i];
            html += '<div class="item-card">' +
                '<div class="item-meta">' +
                '<div class="item-title">' + escapeHtml(f.name) + '</div>' +
                '<div class="item-sub">' + formatBytes(f.sizeBytes) + ' • ' + escapeHtml((f.extension || 'ARCHIVO').toUpperCase()) + ' • ' + escapeHtml(f.path) + '</div>' +
                '</div>' +
                '<div class="btn-row">' +
                '<button class="btn btn-danger" data-del-file="' + escapeHtml(f.path) + '">Eliminar</button>' +
                '</div></div>';
        }
        container.innerHTML = html;
        bindAction('[data-del-file]', function (filePath) {
            window.NexoraBridge.deleteFile(filePath, function () {
                showToast('Archivo eliminado.');
                refreshFiles();
            }, showToast);
        });
    }

    function renderHistory() {
        var container = document.getElementById('historyList');
        if (!state.history.length) {
            container.innerHTML = '<div class="glass-card empty-state">El historial está vacío.</div>';
            return;
        }
        var html = '';
        for (var i = 0; i < state.history.length; i++) {
            var h = state.history[i];
            var cls = h.status === 'COMPLETED' ? 'success' : (h.status === 'FAILED' ? 'danger' : 'warn');
            html += '<div class="item-card">' +
                '<div class="item-meta">' +
                '<div class="item-title">' + escapeHtml(h.fileName) + ' <span class="pill ' + cls + '" style="font-size:15px;margin-left:10px;">' + escapeHtml(h.status) + '</span></div>' +
                '<div class="item-sub">' + formatBytes(h.downloadedBytes) + ' • ' + escapeHtml(h.resolvedUrl) + '</div>' +
                '</div>' +
                '<div class="btn-row">' +
                '<button class="btn btn-secondary" data-retry-url="' + escapeHtml(h.resolvedUrl) + '">Reintentar</button>' +
                '</div></div>';
        }
        container.innerHTML = html;
        bindAction('[data-retry-url]', function (url) { submitTarget(url, false); });
    }

    function renderFavorites() {
        var container = document.getElementById('favoritesList');
        if (!state.favorites.length) {
            container.innerHTML = '<div class="glass-card empty-state">No tienes favoritos guardados.</div>';
            return;
        }
        var html = '';
        for (var i = 0; i < state.favorites.length; i++) {
            var f = state.favorites[i];
            html += '<div class="item-card">' +
                '<div class="item-meta">' +
                '<div class="item-title">' + escapeHtml(f.title) + '</div>' +
                '<div class="item-sub">' + (f.isCode ? 'Código AFTVnews: ' : '') + escapeHtml(f.target) + '</div>' +
                '</div>' +
                '<div class="btn-row">' +
                '<button class="btn btn-primary" data-fav-dl="' + escapeHtml(f.target) + '">Descargar</button>' +
                '<button class="btn btn-danger" data-fav-del="' + escapeHtml(f.id) + '">Eliminar</button>' +
                '</div></div>';
        }
        container.innerHTML = html;
        bindAction('[data-fav-dl]', function (target) { submitTarget(target, false); });
        bindAction('[data-fav-del]', function (id) {
            state.favorites = state.favorites.filter(function (f) { return f.id !== id; });
            saveJson(STORAGE_FAVS, state.favorites);
            renderFavorites();
            renderHomeQuickFavorites();
            showToast('Favorito eliminado.');
        });
    }

    function bindAction(selector, handler) {
        var attr = selector.slice(1, -1);
        var els = document.querySelectorAll(selector);
        for (var i = 0; i < els.length; i++) {
            els[i].addEventListener('click', function () {
                handler(this.getAttribute(attr));
            });
        }
    }

    function openNumpad() {
        state.numpadCode = document.getElementById('homeInput').value.replace(/\D/g, '').slice(0, 9);
        updateNumpadDisplay();
        document.getElementById('numpadModal').classList.add('open');
        document.querySelector('#numpadGrid button').focus();
    }

    function closeNumpad() {
        document.getElementById('numpadModal').classList.remove('open');
        document.getElementById('btnNumpad').focus();
    }

    function updateNumpadDisplay() {
        document.getElementById('numpadDisplay').textContent = state.numpadCode || '----';
    }

    function init() {
        applyTheme();
        renderHomeQuickFavorites();
        window.NexoraBridge.setConfig(state.settings.maxConcurrent);

        var navItems = document.querySelectorAll('.nav-item');
        for (var i = 0; i < navItems.length; i++) {
            navItems[i].addEventListener('click', function () {
                switchScreen(this.getAttribute('data-screen'));
            });
        }

        document.getElementById('homeInput').addEventListener('input', updateDetectPill);
        document.getElementById('homeInput').addEventListener('keydown', function (e) {
            if (e.key === 'Enter') submitTarget(this.value, false);
        });
        document.getElementById('btnDownload').addEventListener('click', function () {
            submitTarget(document.getElementById('homeInput').value, false);
        });
        document.getElementById('btnOpenBrowser').addEventListener('click', function () {
            submitTarget(document.getElementById('homeInput').value, true);
        });
        document.getElementById('btnSaveFav').addEventListener('click', function () {
            addFavorite('', document.getElementById('homeInput').value);
        });
        document.getElementById('btnClearInput').addEventListener('click', function () {
            document.getElementById('homeInput').value = '';
            updateDetectPill();
        });
        document.getElementById('btnNumpad').addEventListener('click', openNumpad);

        // Numpad modal buttons
        var digits = document.querySelectorAll('[data-digit]');
        for (var d = 0; d < digits.length; d++) {
            digits[d].addEventListener('click', function () {
                if (state.numpadCode.length < 9) {
                    state.numpadCode += this.getAttribute('data-digit');
                    updateNumpadDisplay();
                }
            });
        }
        document.getElementById('btnNumpadClear').addEventListener('click', function () {
            state.numpadCode = '';
            updateNumpadDisplay();
        });
        document.getElementById('btnNumpadBack').addEventListener('click', function () {
            state.numpadCode = state.numpadCode.slice(0, -1);
            updateNumpadDisplay();
        });
        document.getElementById('btnNumpadClose').addEventListener('click', closeNumpad);
        document.getElementById('btnNumpadSubmit').addEventListener('click', function () {
            if (state.numpadCode.length < 4) {
                showToast('Introduce al menos 4 dígitos.');
                return;
            }
            var code = state.numpadCode;
            closeNumpad();
            document.getElementById('homeInput').value = code;
            updateDetectPill();
            submitTarget(code, false);
        });

        // Browser buttons
        document.getElementById('btnBrowserGo').addEventListener('click', function () {
            var res = classifyInput(document.getElementById('browserUrlInput').value);
            if (res.type === 'url') openInBrowser(res.value);
            else showToast('URL no válida.');
        });
        document.getElementById('btnBrowserReload').addEventListener('click', function () {
            var f = document.getElementById('browserFrame');
            f.src = f.src;
        });
        document.getElementById('btnBrowserBack').addEventListener('click', function () {
            try { document.getElementById('browserFrame').contentWindow.history.back(); } catch (e) {}
        });
        document.getElementById('btnBrowserDownload').addEventListener('click', function () {
            submitTarget(document.getElementById('browserUrlInput').value, false);
        });
        document.getElementById('btnBrowserFav').addEventListener('click', function () {
            addFavorite('', document.getElementById('browserUrlInput').value);
        });

        // Files, History, Favorites, Settings
        document.getElementById('btnRefreshFiles').addEventListener('click', refreshFiles);
        document.getElementById('btnClearHistory').addEventListener('click', function () {
            state.history = [];
            saveJson(STORAGE_HISTORY, state.history);
            renderHistory();
            showToast('Historial limpiado.');
        });
        document.getElementById('btnAddFav').addEventListener('click', function () {
            var t = document.getElementById('favTitleInput').value;
            var u = document.getElementById('favTargetInput').value;
            addFavorite(t, u);
            document.getElementById('favTitleInput').value = '';
            document.getElementById('favTargetInput').value = '';
        });
        document.getElementById('btnThemeLight').addEventListener('click', function () {
            state.settings.darkTheme = false;
            saveJson(STORAGE_SETTINGS, state.settings);
            applyTheme();
        });
        document.getElementById('btnThemeDark').addEventListener('click', function () {
            state.settings.darkTheme = true;
            saveJson(STORAGE_SETTINGS, state.settings);
            applyTheme();
        });
        document.getElementById('btnConcMinus').addEventListener('click', function () {
            state.settings.maxConcurrent = Math.max(1, state.settings.maxConcurrent - 1);
            saveJson(STORAGE_SETTINGS, state.settings);
            applyTheme();
            window.NexoraBridge.setConfig(state.settings.maxConcurrent);
        });
        document.getElementById('btnConcPlus').addEventListener('click', function () {
            state.settings.maxConcurrent = Math.min(10, state.settings.maxConcurrent + 1);
            saveJson(STORAGE_SETTINGS, state.settings);
            applyTheme();
            window.NexoraBridge.setConfig(state.settings.maxConcurrent);
        });

        // Poll active downloads every 1.2s
        setInterval(function () {
            if (state.screen === 'downloads' || state.downloads.some(function (d) { return d.status === 'DOWNLOADING' || d.status === 'QUEUED'; })) {
                pollDownloads();
            }
        }, 1200);

        document.getElementById('btnDownload').focus();
    }

    window.NexoraApp = {
        handleBack: function () {
            if (document.getElementById('numpadModal').classList.contains('open')) {
                closeNumpad();
            } else if (state.screen !== 'home') {
                switchScreen('home');
                document.getElementById('btnDownload').focus();
            } else if (typeof window.webOS !== 'undefined' && window.webOS.platformBack) {
                window.webOS.platformBack();
            }
        },
        handleRemoteDigit: function (digit) {
            if (document.getElementById('numpadModal').classList.contains('open')) {
                if (state.numpadCode.length < 9) {
                    state.numpadCode += digit;
                    updateNumpadDisplay();
                }
            } else if (state.screen === 'home') {
                var inp = document.getElementById('homeInput');
                inp.value += digit;
                updateDetectPill();
            }
        }
    };

    document.addEventListener('DOMContentLoaded', init);
})();
