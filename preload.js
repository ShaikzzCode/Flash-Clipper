const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('flashClipper', {
    // window controls
    minimize: () => ipcRenderer.send('win:minimize'),
    close: () => ipcRenderer.send('win:close'),
    setAlwaysOnTop: (val) => ipcRenderer.send('win:toggle-always-on-top', val),
    setFocusable: (val) => ipcRenderer.send('win:set-focusable', !!val),

    // folder
    selectFolder: () => ipcRenderer.invoke('folder:select'),
    scanFolder: (folderPath) => ipcRenderer.invoke('folder:scan', folderPath),
    getUsedCount: (folderPath) => ipcRenderer.invoke('folder:usedCount', folderPath),
    unwatchFolder: () => ipcRenderer.invoke('folder:unwatch'),
    onFolderFileEvent: (cb) => { const listener = (_evt, data) => cb(data); ipcRenderer.on('folder:file-event', listener); return () => ipcRenderer.removeListener('folder:file-event', listener); },

    // thumbnails
    getThumbnail: (filePath, mtimeMs, size) => ipcRenderer.invoke('thumb:get', filePath, mtimeMs, size),
    getThumbnailBatch: (items) => ipcRenderer.invoke('thumb:batch', items),
    onThumbProgress: (cb) => {
        const listener = (evt, data) => cb(data);
        ipcRenderer.on('thumb:progress', listener);
        return () => ipcRenderer.removeListener('thumb:progress', listener);
    },

    // photoshop
    getSelection: () => ipcRenderer.invoke('ps:getSelection'),
    clip: (payload) => ipcRenderer.invoke('ps:clip', payload),
    rapidAction: (payload) => ipcRenderer.invoke('ps:rapid', payload),
    checkAutoWorkFiles: (folderPath, fileNames) => ipcRenderer.invoke('fs:checkAutoWorkFiles', folderPath, fileNames),
    moveSelected: (payload) => ipcRenderer.invoke('ps:moveSelected', payload),

    // manual filesystem utility
    moveToUsed: (folderPath, fileNames) => ipcRenderer.invoke('fs:moveToUsed', folderPath, fileNames),
    moveToNotUsed: (folderPath, fileNames) => ipcRenderer.invoke('fs:moveToNotUsed', folderPath, fileNames),
    clearThumbnailCache: () => ipcRenderer.invoke('thumb:clear'),
    getRapidClipBoxes: (side, variantV = false) => ipcRenderer.invoke('ps:getRapidClipBoxes', side, variantV),
    convertAutoSheet: (variantV = false) => ipcRenderer.invoke('ps:convertAutoSheet', variantV),

    // asset/layout browser
    scanAssetFolder: (folderPath, kind) => ipcRenderer.invoke('asset:scan', folderPath, kind),
    selectFolder: () => ipcRenderer.invoke('folder:select'),
    assetSettings: () => ipcRenderer.invoke('asset:settings:get'),
    saveAssetSettings: (settings) => ipcRenderer.invoke('asset:settings:save', settings),
    addAsset: (payload) => ipcRenderer.invoke('ps:addAsset', payload),
    markUsed: (folderPath, fileName, used) => ipcRenderer.invoke('fs:markUsed', folderPath, fileName, used),

    // native Windows voice
    startVoice: () => ipcRenderer.invoke('voice:start'),
    stopVoice: () => ipcRenderer.invoke('voice:stop'),
    speakVoice: (text) => ipcRenderer.invoke('voice:speak', text),
    onVoiceTranscript: (cb) => {
        const listener = (evt, data) => cb(data);
        ipcRenderer.on('voice:transcript', listener);
        return () => ipcRenderer.removeListener('voice:transcript', listener);
    },
    onVoicePartial: (cb) => {
        const listener = (evt, data) => cb(data);
        ipcRenderer.on('voice:partial', listener);
        return () => ipcRenderer.removeListener('voice:partial', listener);
    },
    onVoiceError: (cb) => {
        const listener = (evt, msg) => cb(msg);
        ipcRenderer.on('voice:error', listener);
        return () => ipcRenderer.removeListener('voice:error', listener);
    },
    onVoiceStatus: (cb) => {
        const listener = (evt, data) => cb(data);
        ipcRenderer.on('voice:status', listener);
        return () => ipcRenderer.removeListener('voice:status', listener);
    }
});
