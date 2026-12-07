'use strict';

var Service = require('webos-service');
var http = require('http');
var https = require('https');
var fs = require('fs');
var path = require('path');
var urlModule = require('url');

var service = new Service('com.nexora.downloader.service');

var USER_AGENT = 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/108.0.0.0 Safari/537.36 NexoraDownloader/1.0';
var MAX_REDIRECTS = 8;

// Resolve writable downloads directory inside jailed webOS service storage
function getDownloadDir() {
    var candidates = [
        path.join(process.env.HOME || '/tmp', 'nexora_downloads'),
        '/media/developer/apps/usr/palm/services/com.nexora.downloader.service/downloads',
        '/tmp/nexora_downloads'
    ];
    for (var i = 0; i < candidates.length; i++) {
        try {
            if (!fs.existsSync(candidates[i])) {
                fs.mkdirSync(candidates[i]);
            }
            var probe = path.join(candidates[i], '.write_probe');
            fs.writeFileSync(probe, 'ok');
            fs.unlinkSync(probe);
            return candidates[i];
        } catch (e) {
            // Try next writable directory
        }
    }
    return '/tmp';
}

var DOWNLOAD_DIR = getDownloadDir();
var downloads = {};
var activeRequests = {};
var nextId = 1;
var maxConcurrent = 3;
var pendingQueue = [];
var runningCount = 0;

function isSafeUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    var trimmed = rawUrl.trim();
    if (!/^https?:\/\//i.test(trimmed)) return false;
    try {
        var parsed = urlModule.parse(trimmed);
        return Boolean(parsed.protocol && parsed.hostname);
    } catch (e) {
        return false;
    }
}

function sanitizeFileName(rawName) {
    var base = String(rawName || '').replace(/\\/g, '/').split('/').pop().trim();
    base = base.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/\.{2,}/g, '.').replace(/^\.+/, '');
    if (!base) base = 'nexora_download_' + Date.now() + '.bin';
    if (base.length > 120) base = base.slice(0, 120);
    return base;
}

function extractFileNameFromHeaders(finalUrl, headers) {
    var cd = headers['content-disposition'] || '';
    var match = /filename\*?=(?:UTF-8''|utf-8''|")?([^";\r\n]+)/i.exec(cd);
    if (match && match[1]) {
        try {
            return sanitizeFileName(decodeURIComponent(match[1].replace(/"/g, '').trim()));
        } catch (e) {
            return sanitizeFileName(match[1]);
        }
    }
    try {
        var parsed = urlModule.parse(finalUrl);
        var seg = (parsed.pathname || '').split('/').pop();
        if (seg) return sanitizeFileName(decodeURIComponent(seg));
    } catch (e) {
        // Fallback below
    }
    return sanitizeFileName('download_' + Date.now() + '.bin');
}

function uniqueFilePath(dir, fileName) {
    var candidate = path.join(dir, fileName);
    if (!fs.existsSync(candidate) && !fs.existsSync(candidate + '.part')) {
        return { name: fileName, fullPath: candidate };
    }
    var dot = fileName.lastIndexOf('.');
    var stem = dot > 0 ? fileName.slice(0, dot) : fileName;
    var ext = dot > 0 ? fileName.slice(dot) : '';
    for (var i = 1; i < 500; i++) {
        var nextName = stem + ' (' + i + ')' + ext;
        var nextPath = path.join(dir, nextName);
        if (!fs.existsSync(nextPath) && !fs.existsSync(nextPath + '.part')) {
            return { name: nextName, fullPath: nextPath };
        }
    }
    var fallback = stem + '_' + Date.now() + ext;
    return { name: fallback, fullPath: path.join(dir, fallback) };
}

function extractHtmlRedirect(html) {
    var meta = /<meta[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["']\d+\s*;\s*url=([^"'>]+)["']/i.exec(html);
    if (meta && meta[1]) return meta[1].replace(/&amp;/g, '&').trim();
    var jsLoc = /(?:window\.)?location(?:\.href)?\s*=\s*["'](https?:\/\/[^"']+)["']/i.exec(html);
    if (jsLoc && jsLoc[1]) return jsLoc[1].replace(/&amp;/g, '&').trim();
    var anchor = /<a[^>]*href\s*=\s*["'](https?:\/\/(?!go\.aftvnews\.com)[^"']+)["']/i.exec(html);
    if (anchor && anchor[1]) return anchor[1].replace(/&amp;/g, '&').trim();
    return null;
}

function resolveUrlFollowingRedirects(targetUrl, redirectsLeft, callback) {
    if (!isSafeUrl(targetUrl)) {
        return callback(new Error('URL no válida o no permitida.'));
    }
    if (redirectsLeft <= 0) {
        return callback(new Error('Demasiadas redirecciones HTTP.'));
    }
    var parsed = urlModule.parse(targetUrl);
    var lib = parsed.protocol === 'https:' ? https : http;
    var req = lib.get({
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.path,
        headers: { 'User-Agent': USER_AGENT, 'Accept': '*/*' },
        timeout: 15000
    }, function (res) {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume();
            var nextUrl = urlModule.resolve(targetUrl, res.headers.location);
            return resolveUrlFollowingRedirects(nextUrl, redirectsLeft - 1, callback);
        }
        if (res.statusCode < 200 || res.statusCode >= 300) {
            res.resume();
            return callback(new Error('Error HTTP ' + res.statusCode));
        }
        var ct = String(res.headers['content-type'] || '').toLowerCase();
        if (targetUrl.indexOf('go.aftvnews.com') !== -1 || ct.indexOf('text/html') !== -1) {
            var chunks = [];
            var bytes = 0;
            res.on('data', function (chunk) {
                bytes += chunk.length;
                if (bytes < 65536) chunks.push(chunk);
            });
            res.on('end', function () {
                var body = Buffer.concat(chunks).toString('utf8');
                if (targetUrl.indexOf('go.aftvnews.com') !== -1) {
                    var extracted = extractHtmlRedirect(body);
                    if (extracted && isSafeUrl(extracted)) {
                        return callback(null, {
                            resolvedUrl: extracted,
                            contentType: '',
                            contentLength: -1,
                            isWebPage: false,
                            suggestedName: extractFileNameFromHeaders(extracted, {})
                        });
                    }
                    return callback(new Error('El código AFTVnews no devolvió un enlace válido.'));
                }
                return callback(null, {
                    resolvedUrl: targetUrl,
                    contentType: ct,
                    contentLength: parseInt(res.headers['content-length'] || '-1', 10),
                    isWebPage: ct.indexOf('text/html') !== -1 && String(res.headers['content-disposition'] || '').toLowerCase().indexOf('attachment') === -1,
                    suggestedName: extractFileNameFromHeaders(targetUrl, res.headers)
                });
            });
        } else {
            res.destroy();
            return callback(null, {
                resolvedUrl: targetUrl,
                contentType: ct,
                contentLength: parseInt(res.headers['content-length'] || '-1', 10),
                isWebPage: false,
                suggestedName: extractFileNameFromHeaders(targetUrl, res.headers)
            });
        }
    });
    req.on('error', function (err) { callback(err); });
    req.on('timeout', function () { req.destroy(); callback(new Error('Tiempo de espera agotado.')); });
}

function dispatchQueue() {
    while (runningCount < maxConcurrent && pendingQueue.length > 0) {
        var id = pendingQueue.shift();
        var item = downloads[id];
        if (!item || item.status !== 'QUEUED') continue;
        startTransfer(item, 0);
    }
}

function startTransfer(item, redirectsUsed) {
    if (redirectsUsed > MAX_REDIRECTS) {
        item.status = 'FAILED';
        item.error = 'Demasiadas redirecciones.';
        runningCount = Math.max(0, runningCount - 1);
        dispatchQueue();
        return;
    }

    if (redirectsUsed === 0) {
        runningCount++;
    }
    item.status = 'DOWNLOADING';
    item.error = null;
    item.updatedAt = Date.now();

    var partPath = item.filePath + '.part';
    var existingBytes = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
    var parsed = urlModule.parse(item.resolvedUrl);
    var lib = parsed.protocol === 'https:' ? https : http;
    var headers = { 'User-Agent': USER_AGENT, 'Accept': '*/*' };
    if (existingBytes > 0) {
        headers['Range'] = 'bytes=' + existingBytes + '-';
    }

    var req = lib.get({
        hostname: parsed.hostname,
        port: parsed.port,
        path: parsed.path,
        headers: headers,
        timeout: 30000
    }, function (res) {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume();
            item.resolvedUrl = urlModule.resolve(item.resolvedUrl, res.headers.location);
            return startTransfer(item, redirectsUsed + 1);
        }

        if (res.statusCode !== 200 && res.statusCode !== 206) {
            res.resume();
            item.status = 'FAILED';
            item.error = 'Error HTTP ' + res.statusCode;
            delete activeRequests[item.id];
            runningCount = Math.max(0, runningCount - 1);
            dispatchQueue();
            return;
        }

        var isPartial = res.statusCode === 206;
        if (!isPartial && existingBytes > 0) {
            try { fs.unlinkSync(partPath); } catch (e) {}
            existingBytes = 0;
        }

        var cl = parseInt(res.headers['content-length'] || '-1', 10);
        if (isPartial && res.headers['content-range']) {
            var totalMatch = /\/(\d+)$/.exec(res.headers['content-range']);
            item.totalBytes = totalMatch ? parseInt(totalMatch[1], 10) : (cl > 0 ? existingBytes + cl : -1);
        } else {
            item.totalBytes = cl > 0 ? cl : -1;
        }

        item.downloadedBytes = existingBytes;
        var outStream = fs.createWriteStream(partPath, { flags: isPartial && existingBytes > 0 ? 'a' : 'w' });
        var lastTick = Date.now();
        var bytesSinceTick = 0;

        res.on('data', function (chunk) {
            if (item.status !== 'DOWNLOADING') return;
            outStream.write(chunk);
            item.downloadedBytes += chunk.length;
            bytesSinceTick += chunk.length;

            var now = Date.now();
            if (now - lastTick >= 500) {
                var elapsedSec = (now - lastTick) / 1000;
                item.speedBytesPerSec = Math.round(bytesSinceTick / Math.max(elapsedSec, 0.1));
                if (item.totalBytes > 0 && item.speedBytesPerSec > 0) {
                    item.etaSeconds = Math.max(0, Math.round((item.totalBytes - item.downloadedBytes) / item.speedBytesPerSec));
                } else {
                    item.etaSeconds = -1;
                }
                item.updatedAt = now;
                lastTick = now;
                bytesSinceTick = 0;
            }
        });

        res.on('end', function () {
            outStream.end(function () {
                delete activeRequests[item.id];
                runningCount = Math.max(0, runningCount - 1);
                if (item.status === 'DOWNLOADING') {
                    try {
                        if (fs.existsSync(item.filePath)) fs.unlinkSync(item.filePath);
                        fs.renameSync(partPath, item.filePath);
                        item.status = 'COMPLETED';
                        item.speedBytesPerSec = 0;
                        item.etaSeconds = 0;
                        item.totalBytes = fs.statSync(item.filePath).size;
                        item.downloadedBytes = item.totalBytes;
                    } catch (e) {
                        item.status = 'FAILED';
                        item.error = 'Error guardando el archivo: ' + e.message;
                    }
                }
                item.updatedAt = Date.now();
                dispatchQueue();
            });
        });

        res.on('error', function (err) {
            outStream.end();
            delete activeRequests[item.id];
            runningCount = Math.max(0, runningCount - 1);
            if (item.status === 'DOWNLOADING') {
                item.status = 'FAILED';
                item.error = err.message || 'Error de conexión';
            }
            dispatchQueue();
        });
    });

    req.on('error', function (err) {
        delete activeRequests[item.id];
        runningCount = Math.max(0, runningCount - 1);
        if (item.status === 'DOWNLOADING') {
            item.status = 'FAILED';
            item.error = err.message || 'No se pudo conectar al servidor';
        }
        dispatchQueue();
    });

    activeRequests[item.id] = req;
}

// --- Luna Bus Methods ---

service.register('resolveCode', function (message) {
    var payload = message.payload || {};
    var input = String(payload.input || '').trim();
    var isCode = /^\d{4,9}$/.test(input.replace(/[\s-]/g, ''));
    var cleanCode = isCode ? input.replace(/[\s-]/g, '') : null;
    var urlToResolve = isCode ? ('https://go.aftvnews.com/' + cleanCode) : (/^https?:\/\//i.test(input) ? input : ('https://' + input));

    resolveUrlFollowingRedirects(urlToResolve, MAX_REDIRECTS, function (err, info) {
        if (err) {
            message.respond({ returnValue: false, errorText: err.message });
        } else {
            message.respond({
                returnValue: true,
                aftvCode: cleanCode,
                resolvedUrl: info.resolvedUrl,
                suggestedName: info.suggestedName,
                contentLength: info.contentLength,
                isWebPage: info.isWebPage
            });
        }
    });
});

service.register('startDownload', function (message) {
    var p = message.payload || {};
    var targetUrl = String(p.url || '').trim();
    if (!isSafeUrl(targetUrl)) {
        return message.respond({ returnValue: false, errorText: 'URL no válida.' });
    }
    var rawName = p.fileName || extractFileNameFromHeaders(targetUrl, {});
    var unique = uniqueFilePath(DOWNLOAD_DIR, sanitizeFileName(rawName));
    var id = String(nextId++);
    var item = {
        id: id,
        aftvCode: p.aftvCode || null,
        resolvedUrl: targetUrl,
        fileName: unique.name,
        filePath: unique.fullPath,
        totalBytes: p.totalBytes || -1,
        downloadedBytes: 0,
        speedBytesPerSec: 0,
        etaSeconds: -1,
        status: 'QUEUED',
        error: null,
        createdAt: Date.now(),
        updatedAt: Date.now()
    };
    downloads[id] = item;
    pendingQueue.push(id);
    dispatchQueue();
    message.respond({ returnValue: true, download: item });
});

service.register('pauseDownload', function (message) {
    var id = String((message.payload || {}).id || '');
    var item = downloads[id];
    if (!item) return message.respond({ returnValue: false, errorText: 'Descarga no encontrada.' });
    item.status = 'PAUSED';
    item.speedBytesPerSec = 0;
    item.etaSeconds = -1;
    if (activeRequests[id]) {
        try { activeRequests[id].abort(); } catch (e) {}
        delete activeRequests[id];
    }
    message.respond({ returnValue: true, download: item });
});

service.register('resumeDownload', function (message) {
    var id = String((message.payload || {}).id || '');
    var item = downloads[id];
    if (!item) return message.respond({ returnValue: false, errorText: 'Descarga no encontrada.' });
    item.status = 'QUEUED';
    item.error = null;
    pendingQueue.push(id);
    dispatchQueue();
    message.respond({ returnValue: true, download: item });
});

service.register('cancelDownload', function (message) {
    var id = String((message.payload || {}).id || '');
    var item = downloads[id];
    if (!item) return message.respond({ returnValue: false, errorText: 'Descarga no encontrada.' });
    item.status = 'CANCELLED';
    item.speedBytesPerSec = 0;
    if (activeRequests[id]) {
        try { activeRequests[id].abort(); } catch (e) {}
        delete activeRequests[id];
    }
    try {
        var part = item.filePath + '.part';
        if (fs.existsSync(part)) fs.unlinkSync(part);
    } catch (e) {}
    message.respond({ returnValue: true });
});

service.register('getDownloads', function (message) {
    var list = Object.keys(downloads).map(function (k) { return downloads[k]; });
    list.sort(function (a, b) { return b.createdAt - a.createdAt; });
    message.respond({ returnValue: true, downloads: list, downloadDir: DOWNLOAD_DIR });
});

service.register('listFiles', function (message) {
    try {
        var entries = fs.readdirSync(DOWNLOAD_DIR);
        var files = [];
        for (var i = 0; i < entries.length; i++) {
            var name = entries[i];
            if (name.charAt(0) === '.' || /\.part$/i.test(name)) continue;
            var full = path.join(DOWNLOAD_DIR, name);
            var stat = fs.statSync(full);
            if (!stat.isFile()) continue;
            var ext = path.extname(name).replace('.', '').toLowerCase();
            files.push({
                name: name,
                path: full,
                sizeBytes: stat.size,
                modifiedAt: stat.mtime.getTime(),
                extension: ext
            });
        }
        files.sort(function (a, b) { return b.modifiedAt - a.modifiedAt; });
        message.respond({ returnValue: true, files: files, downloadDir: DOWNLOAD_DIR });
    } catch (e) {
        message.respond({ returnValue: false, errorText: e.message, files: [], downloadDir: DOWNLOAD_DIR });
    }
});

service.register('deleteFile', function (message) {
    var filePath = String((message.payload || {}).path || '');
    // Prevent path traversal outside DOWNLOAD_DIR
    var resolved = path.resolve(filePath);
    if (resolved.indexOf(path.resolve(DOWNLOAD_DIR)) !== 0) {
        return message.respond({ returnValue: false, errorText: 'Ruta no permitida.' });
    }
    try {
        if (fs.existsSync(resolved)) fs.unlinkSync(resolved);
        message.respond({ returnValue: true });
    } catch (e) {
        message.respond({ returnValue: false, errorText: e.message });
    }
});

service.register('setConfig', function (message) {
    var mc = parseInt((message.payload || {}).maxConcurrent || '3', 10);
    if (!isNaN(mc)) maxConcurrent = Math.max(1, Math.min(10, mc));
    dispatchQueue();
    message.respond({ returnValue: true, maxConcurrent: maxConcurrent, downloadDir: DOWNLOAD_DIR });
});
