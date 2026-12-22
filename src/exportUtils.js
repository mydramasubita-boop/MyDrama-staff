// Funzioni condivise tra l'editor (esporta singolo episodio) e la dashboard admin
// (scarica tutti gli episodi di una serie in un ZIP). Un'unica logica di lettura ed
// esportazione cosi' i file scaricati dalla dashboard sono identici a quelli dell'editor.

export function parseASS(text) {
  const segments = [];
  const lines = text.split('\n');
  let inEvents = false, format = [];
  for (const line of lines) {
    if (line.trim() === '[Events]') { inEvents = true; continue; }
    if (inEvents && line.startsWith('Format:')) {
      format = line.replace('Format:', '').split(',').map(s => s.trim()); continue;
    }
    if (inEvents && line.startsWith('Dialogue:')) {
      // Il Text (ultimo campo) puo' contenere virgole: si divide solo nei primi
      // (n-1) punti e tutto il resto va nell'ultimo campo, altrimenti la frase
      // verrebbe tagliata alla prima virgola ("Well, I still can't..." -> "Well").
      let rest = line.replace('Dialogue:', '');
      const vals = [];
      while (vals.length < format.length - 1) {
        const ci = rest.indexOf(',');
        if (ci < 0) break;
        vals.push(rest.slice(0, ci));
        rest = rest.slice(ci + 1);
      }
      vals.push(rest);
      const obj = {};
      format.forEach((k, i) => { obj[k] = (vals[i] || '').trim(); });
      const txt = (obj.Text || '').replace(/\{[^}]*\}/g, '').replace(/\\N/g, '\n').trim();
      if (txt) segments.push({ id: `${obj.Start}_${obj.End}_${segments.length}`, start: obj.Start, end: obj.End, original: txt, startSec: timeToSec(obj.Start), style: obj.Style?.trim() || 'Default' });
    }
  }
  return segments;
}

export function parseSRT(rawText) {
  const text = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const segments = [];
  const blocks = text.trim().split(/\n\n+/);
  for (const block of blocks) {
    const lines = block.trim().split('\n');
    if (lines.length < 3) continue;
    const times = lines[1].split(' --> ');
    const start = times[0]?.trim();
    const end = times[1]?.trim();
    const txt = lines.slice(2).join('\n').replace(/<[^>]*>/g, '').trim();
    if (txt && start) segments.push({ id: `seg_${segments.length}`, start, end, original: txt, startSec: timeToSec(start) });
  }
  return segments;
}

export function timeToSec(t) {
  if (!t) return 0;
  const parts = t.trim().replace(',', '.').split(':');
  if (parts.length === 3) return parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2]);
  if (parts.length === 2) return parseFloat(parts[0]) * 60 + parseFloat(parts[1]);
  if (parts.length === 1) return parseFloat(parts[0]) || 0;
  return 0;
}


export const DEFAULT_ASS_HEADER = `[Script Info]
Title: MyDramaStaff export
ScriptType: v4.00+
WrapStyle: 0
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.601
PlayResX: 1920
PlayResY: 1080

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,25,1
Style: Pensato,Arial,44,&H00CCCCCC,&H000000FF,&H00000000,&H64000000,0,1,0,0,100,100,0,0,1,2,1,2,20,20,25,1
Style: Note,Arial,36,&H0000CCFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,25,1
Style: Titolo,Arial,60,&H0000D7FF,&H000000FF,&H00000000,&H64000000,1,0,0,0,100,100,0,0,1,3,2,5,20,20,25,1
Style: CARTELLI,Arial,44,&H00FFFFFF,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,25,1
Style: Musiche,Arial,40,&H00FF66CC,&H000000FF,&H00000000,&H64000000,0,1,0,0,100,100,0,0,1,2,1,2,20,20,25,1
Style: Attori,Arial,44,&H0066CCFF,&H000000FF,&H00000000,&H64000000,1,0,0,0,100,100,0,0,1,2,1,2,20,20,25,1
Style: Crediti,Arial,36,&H00CCCCCC,&H000000FF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,25,1

`;

export function secToASSTime(totalSec) {
  if (totalSec == null || isNaN(totalSec) || totalSec < 0) totalSec = 0;
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = Math.floor(totalSec % 60);
  const cs = Math.round((totalSec - Math.floor(totalSec)) * 100);
  const pad2 = n => String(n).padStart(2, '0');
  return `${h}:${pad2(m)}:${pad2(s)}.${pad2(cs)}`;
}


// Segmenti di un episodio come li vede l'editor: righe del file originale + righe
// aggiunte a mano, ordinate per tempo di inizio.
export async function loadEpisodeSegments(episode) {
  if (!episode.assUrl) throw new Error('nessun file sub originale');
  const res = await fetch(episode.assUrl);
  if (!res.ok) throw new Error('file sub non raggiungibile (' + res.status + ')');
  const text = await res.text();
  const isASS = episode.assUrl.toLowerCase().includes('.ass');
  const fileSegs = isASS ? parseASS(text) : parseSRT(text);
  let header = null;
  if (isASS) {
    const idx = text.indexOf('[Events]');
    header = idx > -1 ? text.slice(0, idx) : null;
  }
  const segments = [...fileSegs, ...(episode.customSegments || [])].sort((a, b) => a.startSec - b.startSec);
  return { segments, header };
}

// Legge UNA volta le traduzioni salvate di un episodio (poi chiude l'ascolto).
export function fetchTranslationsOnce(getSegments, episodeId, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    let unsub = null, done = false;
    const finish = (fn, val) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      setTimeout(() => { try { if (typeof unsub === 'function') unsub(); } catch {} }, 0);
      fn(val);
    };
    const timer = setTimeout(() => finish(reject, new Error('timeout lettura traduzioni')), timeoutMs);
    try {
      unsub = getSegments(episodeId, (data) => finish(resolve, data || {}));
    } catch (e) { finish(reject, e); }
  });
}

export function buildSRT(segments, translations) {
  let srt = '';
  // Formato SRT rigoroso HH:MM:SS,mmm: i tempi presi da un .ass ("0:02:09.58")
  // con un semplice replace del punto risultavano invalidi per molti player.
  const toSRT = (t) => {
    const s = Math.max(0, timeToSec(t));
    const ms = Math.round(s * 1000);
    const p = (n, w = 2) => String(n).padStart(w, '0');
    return `${p(Math.floor(ms / 3600000))}:${p(Math.floor((ms % 3600000) / 60000))}:${p(Math.floor((ms % 60000) / 1000))},${p(ms % 1000, 3)}`;
  };
  segments.forEach((seg, i) => {
    const t = translations[seg.id];
    srt += `${i + 1}\n${toSRT(t?.timingStart || seg.start)} --> ${toSRT(t?.timingEnd || seg.end)}\n${t?.translated || ''}\n\n`;
  });
  return srt;
}

export function buildASS(segments, translations, assHeader) {
  const header = assHeader || DEFAULT_ASS_HEADER;
  let body = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n';
  segments.forEach(seg => {
    const t = translations[seg.id];
    const text = (t?.translated || '').replace(/\r?\n/g, '\\N');
    const start = secToASSTime(timeToSec(t?.timingStart || seg.start));
    const end = secToASSTime(timeToSec(t?.timingEnd || seg.end));
    const style = t?.style || seg.style || 'Default';
    // La nota va scritta PRIMA della riga principale, con lo stesso timing:
    // a parita' di stile/allineamento il renderer ASS impila per ordine di
    // dichiarazione, e la riga dichiarata prima resta nella posizione bassa.
    if (t?.note?.trim()) {
      const noteText = `[N.d.T.: ${t.note.trim()}]`.replace(/\r?\n/g, '\\N');
      body += `Dialogue: 0,${start},${end},Note,,0,0,0,,${noteText}\n`;
    }
    body += `Dialogue: 0,${start},${end},${style},,0,0,0,,${text}\n`;
  });
  return header + body;
}

export function countUntranslated(segments, translations) {
  return segments.filter(s => !translations[s.id]?.translated?.trim()).length;
}

export function safeFileName(name) {
  return String(name || 'file').replace(/[\\/:*?"<>|]+/g, '_').trim();
}

export function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url; a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ZIP senza compressione ("store"): niente librerie da installare, i file di testo
// dei sub sono piccoli. files: [{ name, content }] con content = testo.
let _crcTable = null;
function crc32(u8) {
  if (!_crcTable) {
    _crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      _crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < u8.length; i++) crc = _crcTable[(crc ^ u8[i]) & 0xFF] ^ (crc >>> 8);
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

export function makeZip(files) {
  const enc = new TextEncoder();
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = enc.encode(f.content);
    const crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
    lh.setUint16(8, 0, true); lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
    lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
    ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, dosTime, true);
    ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true);
    ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
    ch.setUint32(42, offset, true);
    central.push(ch.buffer, name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((n, p) => n + (p.byteLength ?? p.length), 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}
