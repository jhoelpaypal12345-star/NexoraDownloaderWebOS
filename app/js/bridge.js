(function () {
    'use strict';

    var SERVICE_URI = 'luna://com.nexora.downloader.service';

    function hasWebOS() {
        return typeof window.webOS !== 'undefined' && window.webOS.service && typeof window.webOS.service.request === 'function';
    }

    function callService(method, params, onSuccess, onError) {
        if (hasWebOS()) {
            window.webOS.service.request(SERVICE_URI, {
                method: method,
                parameters: params || {},
                onSuccess: function (res) {
                    if (res && res.returnValue === false) {
                        if (onError) onError(res.errorText || 'Error del servicio webOS');
                    } else if (onSuccess) {
                        onSuccess(res || {});
                    }
                },
                onFailure: function (err) {
                    if (onError) onError((err && err.errorText) || 'No se pudo contactar el servicio Nexora');
                }
            });
        } else {
            // Browser preview fallback when testing index.html on a PC outside LG webOS
            if (onError) {
                onError('Servicio Luna disponible al instalar el .ipk en tu TV LG webOS.');
            }
        }
    }

    window.NexoraBridge = {
        isWebOS: hasWebOS,
        resolveCode: function (input, ok, err) { callService('resolveCode', { input: input }, ok, err); },
        startDownload: function (payload, ok, err) { callService('startDownload', payload, ok, err); },
        pauseDownload: function (id, ok, err) { callService('pauseDownload', { id: id }, ok, err); },
        resumeDownload: function (id, ok, err) { callService('resumeDownload', { id: id }, ok, err); },
        cancelDownload: function (id, ok, err) { callService('cancelDownload', { id: id }, ok, err); },
        getDownloads: function (ok, err) { callService('getDownloads', {}, ok, err); },
        listFiles: function (ok, err) { callService('listFiles', {}, ok, err); },
        deleteFile: function (filePath, ok, err) { callService('deleteFile', { path: filePath }, ok, err); },
        setConfig: function (maxConcurrent, ok, err) { callService('setConfig', { maxConcurrent: maxConcurrent }, ok, err); }
    };
})();
