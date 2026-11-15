// Settings → Phone: "Phone as keyboard" pairing and paired phones. Follows app.js and library.js in the same bundle.
let pairingUntil = 0, pairingShown = false, lastDevices = '';
const svgNode = name => document.createElementNS('http://www.w3.org/2000/svg', name);
el('pairingQr').setAttribute('aria-label', t[166]);
function hidePairing() {
  pairingShown = false; pairingUntil = 0;
  el('pairing').hidden = true;
  el('pairingCode').textContent = '';
  el('pairingQr').replaceChildren();
}
function paintPairing() {
  if (!pairingShown) return;
  const left = Math.max(0, Math.ceil((pairingUntil - Date.now()) / 1000));
  el('pairingExpiry').textContent = t[169].replace('{time}', clock(left));
  if (!left) hidePairing();
}
setInterval(paintPairing, 500);
// The code is on screen only while this tab is: leaving withdraws the offer too.
tabLeft.push(name => {
  if (name === 'phone' || !pairingShown) return;
  hidePairing();
  invoke('phonePairCancel').catch(() => {});
});
// The QR is drawn as an SVG path: the window's content policy loads no images.
function drawQr({ size, path }) {
  const quiet = 4, box = size + quiet * 2, background = svgNode('rect'), modules = svgNode('path');
  el('pairingQr').setAttribute('viewBox', `${-quiet} ${-quiet} ${box} ${box}`);
  background.setAttribute('x', String(-quiet)); background.setAttribute('y', String(-quiet));
  background.setAttribute('width', String(box)); background.setAttribute('height', String(box));
  background.setAttribute('class', 'qr-light');
  modules.setAttribute('d', path); modules.setAttribute('class', 'qr-dark');
  el('pairingQr').replaceChildren(background, modules);
}
el('phoneEnabled').onchange = () => { hidePairing(); act('phoneKeyboard', { enabled: el('phoneEnabled').checked }); };
el('phonePair').onclick = async () => {
  const offer = await act('phonePair');
  if (!offer || typeof offer !== 'object' || !offer.qr) return;
  drawQr(offer.qr);
  el('pairingCode').textContent = offer.code.slice(0, 3) + ' ' + offer.code.slice(3);
  el('pairingFingerprint').textContent = offer.fingerprint;
  pairingUntil = Date.now() + offer.expiresIn * 1000; pairingShown = true;
  el('pairing').hidden = false; paintPairing();
};
el('pairingCancel').onclick = () => { hidePairing(); act('phonePairCancel'); };
function renderDevices(devices) {
  el('phoneNoDevices').hidden = devices.length > 0;
  el('phoneDevices').hidden = !devices.length;
  el('phoneDevices').replaceChildren(...devices.map(device => {
    const row = make('div', 'word-row'), main = make('div', 'word-main');
    const paired = new Date(device.createdAt * 1000)
      .toLocaleDateString(navigator.language, { day: 'numeric', month: 'long', year: 'numeric' });
    main.append(make('strong', '', device.name), make('span', 'muted small', t[172].replace('{date}', paired)));
    const remove = make('button', 'danger', t[173]);
    remove.onclick = () => confirmDelete(174, 175, 173, () => act('phoneRemove', { payload: { id: device.id } }));
    row.append(main, remove);
    return row;
  }));
}
function renderPhone(p) {
  const phone = p.phone;
  el('phoneTab').hidden = !phone || !has('phone');
  if (!phone) return;
  el('phoneEnabled').checked = phone.enabled;
  el('phoneEnabled').disabled = busy;
  el('phoneOn').hidden = !phone.running;
  el('phonePair').disabled = busy;
  el('phoneStatus').textContent = phone.enabled && !phone.running ? t[177]
    : phone.running && !phone.advertised ? t[178] : phone.running && isMac ? t[179] : '';
  el('phoneStatus').hidden = !el('phoneStatus').textContent;
  // The offer was spent by a phone (or withdrawn elsewhere): close the code.
  if (pairingShown && (!phone.running || !phone.pairing)) {
    const paired = phone.running && JSON.stringify(phone.devices) !== lastDevices;
    hidePairing();
    if (paired) toast(176);
  }
  const devicesKey = JSON.stringify(phone.devices);
  if (devicesKey !== lastDevices) { lastDevices = devicesKey; renderDevices(phone.devices); }
}
