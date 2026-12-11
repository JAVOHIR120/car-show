// The one door between the game's page and the program: network play on one network (lan.cjs).
// The page sees window.carshowLan; nothing else of Node or Electron.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('carshowLan', {
  /** Open a room on this computer: {ok, port, token, addresses} or {ok: false, error}. */
  host: (info) => ipcRenderer.invoke('lan:host', info),
  /** Close the room. */
  stop: () => ipcRenderer.invoke('lan:stop'),
  /** What the room's beacon tells the network: {name, players, state}. */
  info: (info) => ipcRenderer.send('lan:info', info),
  /** Listen for rooms on the network (true) or stop (false). */
  scan: (on) => ipcRenderer.invoke('lan:scan', !!on),
  /** The rooms heard, once a second; returns a function that stops the calls. */
  onRooms: (fn) => {
    const h = (_e, list) => fn(list);
    ipcRenderer.on('lan:rooms', h);
    return () => ipcRenderer.removeListener('lan:rooms', h);
  },
  /** This computer's addresses on its networks. */
  addresses: () => ipcRenderer.invoke('lan:addresses'),
});
