// Transport : relais MQTT publics. Tout est chiffré avec une clé tirée du code de partie.
(function (root) {
  const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];
  const AB = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // sans I, L, O
  const enc = new TextEncoder(), dec = new TextDecoder();
  const rand = n => Array.from(crypto.getRandomValues(new Uint32Array(n)), x => AB[x % AB.length]).join('');
  const token = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), x => x.toString(16).padStart(2, '0')).join('');

  function open(i) {
    return new Promise((ok, ko) => {
      const c = mqtt.connect(BROKERS[i], { clientId: 'imp_' + token().slice(0, 16), keepalive: 30, connectTimeout: 7000, reconnectPeriod: 1500 });
      const t = setTimeout(() => { c.end(true); ko(new Error('relais injoignable')); }, 8000);
      c.on('error', () => {});
      c.once('connect', () => { clearTimeout(t); ok(c); });
    });
  }
  async function keys(code) {
    const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode('imposteur-voc|' + code)));
    const k = await crypto.subtle.digest('SHA-256', enc.encode('cle|imposteur-voc|' + code));
    return {
      base: 'imposteur-voc/' + Array.from(h.slice(0, 10), x => x.toString(16).padStart(2, '0')).join('') + '/',
      key: await crypto.subtle.importKey('raw', k, 'AES-GCM', false, ['encrypt', 'decrypt']),
    };
  }
  // La 1re lettre du code indique le relais, pour que tout le monde soit au même endroit.
  async function connect(code, topics, onmsg) {
    let client, i;
    if (code) client = await open(i = AB.indexOf(code[0]) % BROKERS.length);
    else for (i = 0; i < BROKERS.length; i++) {
      try { client = await open(i); break; } catch (e) { if (i === BROKERS.length - 1) throw e; }
    }
    if (!code) { do code = rand(5); while (AB.indexOf(code[0]) % BROKERS.length !== i); }
    const { base, key } = await keys(code);
    client.on('message', async (t, data) => {
      try {
        const d = new Uint8Array(data);
        const p = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: d.slice(0, 12) }, key, d.slice(12));
        onmsg(t.slice(base.length), JSON.parse(dec.decode(p)));
      } catch (e) { /* message étranger : ignoré */ }
    });
    const list = topics.map(t => base + t);
    client.subscribe(list);
    return {
      code, client,
      async send(topic, obj) {
        if (!client.connected) return;
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj))));
        const out = new Uint8Array(12 + c.length); out.set(iv); out.set(c, 12);
        client.publish(base + topic, mqtt.Buffer ? mqtt.Buffer.from(out) : out);
      },
      close() { client.end(true); },
    };
  }
  root.Net = { connect, token, AB };
})(this);
