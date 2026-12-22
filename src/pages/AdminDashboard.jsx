import React, { useState, useEffect, useRef } from 'react';
import { auth, logoutUser, getAllUsers, createUser, saveUserProfile, createSeries, getSeries, updateSeries, deleteSeries, addEpisode, getEpisodes, updateEpisode, deleteEpisode, getSegments } from '../firebase.js';
import { loadEpisodeSegments, fetchTranslationsOnce, buildASS, buildSRT, countUntranslated, safeFileName, downloadBlob, makeZip } from '../exportUtils.js';

const STATUS_OPTIONS = [
  { value: 'pending', label: 'Da tradurre' },
  { value: 'translating', label: 'In traduzione' },
  { value: 'translation_done', label: 'Da checkare' },
  { value: 'check_done', label: 'Pronto encoding' },
];

function statusLabel(s) {
  const found = STATUS_OPTIONS.find(o => o.value === s);
  return found ? { label: found.label, cls: `status-${s}` } : { label: s, cls: '' };
}

// Stessa radice/cartella usate dall'uploader-raw su GitHub (FTP_PATH punta qui o
// in una sua sottocartella). Da qui l'app puo' costruire da sola i link raw E sub
// quando i file sul server seguono radice+numero (rinominati a mano se serve).
const RAW_BASE_URL = 'https://wh1373514.ispot.cc/wp/wp-content/MY%20DRAMA%20TV/RAW/';

// Stessa logica dell'uploader-raw su GitHub: righe tipo "episodio 01 - link" o
// anche solo link puri, uno per riga (o incollati tutti insieme separati da
// spazi/a capo). Se una riga specifica il numero lo usa e riparte a contare
// da li', altrimenti incrementa da dove era rimasto.
function parseLinkLines(text, startNum) {
  const out = [];
  let n = startNum || 1;
  const re = /(?:episodio\s*(\d+)\D{0,10}?)?(https?:\/\/\S+)/gi;
  let m;
  while ((m = re.exec(text || '')) !== null) {
    if (m[1]) n = parseInt(m[1], 10);
    out.push({ number: n, url: m[2].replace(/[),.;]+$/, '') });
    n += 1;
  }
  return out;
}

// Ricorda tab, filtri e serie aperte (e lo scroll) quando apri un episodio e poi
// torni indietro: prima la dashboard si ricreava da zero e ripartiva dall'elenco
// completo senza filtri.
const UI_KEY = 'adminDashUi';
function loadUi() {
  try { return JSON.parse(sessionStorage.getItem(UI_KEY)) || {}; } catch { return {}; }
}

export default function AdminDashboard({ profile, onOpenEpisode }) {
  const saved = useRef(loadUi()).current;
  const [tab, setTab] = useState(saved.tab || 'projects');
  const [series, setSeries] = useState([]);
  const [users, setUsers] = useState([]);
  const [showNewSeries, setShowNewSeries] = useState(false);
  const [showNewUser, setShowNewUser] = useState(false);
  const [expandedSeries, setExpandedSeries] = useState(saved.expanded || {});
  const [staffFilter, setStaffFilter] = useState(saved.staffFilter || '');
  const [statusFilter, setStatusFilter] = useState(saved.statusFilter || '');
  const scrollRestoredRef = useRef(false);
  const scrollRef = useRef(saved.scroll || 0);

  useEffect(() => {
    try {
      sessionStorage.setItem(UI_KEY, JSON.stringify({ tab, expanded: expandedSeries, staffFilter, statusFilter, scroll: window.scrollY }));
    } catch {}
  }, [tab, expandedSeries, staffFilter, statusFilter]);

  // Salva lo scroll appena prima di aprire un episodio e lo ripristina al ritorno
  // (una volta sola, quando le serie sono arrivate e le card sono state disegnate).
  const openEpisode = (payload) => {
    try {
      sessionStorage.setItem(UI_KEY, JSON.stringify({ tab, expanded: expandedSeries, staffFilter, statusFilter, scroll: window.scrollY }));
    } catch {}
    onOpenEpisode(payload);
  };
  useEffect(() => {
    if (scrollRestoredRef.current || series.length === 0) return;
    scrollRestoredRef.current = true;
    if (scrollRef.current > 0) setTimeout(() => window.scrollTo(0, scrollRef.current), 150);
  }, [series]);
  const [episodesBySeries, setEpisodesBySeries] = useState({});
  const episodeUnsubsRef = useRef({});

  useEffect(() => {
    const unsub = getSeries(setSeries);
    getAllUsers().then(setUsers);
    return unsub;
  }, []);

  // Tiene un listener episodi per ogni serie visibile (non solo quelle espanse),
  // cosi' il filtro per stato e la % tradotta funzionano su tutte le card senza doverle aprire.
  useEffect(() => {
    const currentIds = new Set(series.map(s => s.id));

    series.forEach(s => {
      if (!episodeUnsubsRef.current[s.id]) {
        episodeUnsubsRef.current[s.id] = getEpisodes(s.id, (eps) => {
          setEpisodesBySeries(prev => ({ ...prev, [s.id]: eps }));
          if (eps.length !== s.episodeCount) {
            updateSeries(s.id, { episodeCount: eps.length });
          }
        });
      }
    });

    Object.keys(episodeUnsubsRef.current).forEach(id => {
      if (!currentIds.has(id)) {
        episodeUnsubsRef.current[id]();
        delete episodeUnsubsRef.current[id];
        setEpisodesBySeries(prev => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
      }
    });
  }, [series]);

  useEffect(() => () => {
    Object.values(episodeUnsubsRef.current).forEach(unsub => unsub());
  }, []);

  const toggleExpand = (id) => setExpandedSeries(prev => ({ ...prev, [id]: !prev[id] }));
  const refreshUsers = () => getAllUsers().then(setUsers);

  const filteredSeries = series.filter(s => {
    if (staffFilter && !s.team?.includes(staffFilter)) return false;
    if (statusFilter) {
      const eps = episodesBySeries[s.id] || [];
      if (!eps.some(ep => ep.status === statusFilter)) return false;
    }
    return true;
  });
  const filteredEps = filteredSeries.reduce((acc, s) => acc + (episodesBySeries[s.id]?.length ?? s.episodeCount ?? 0), 0);

  const handleRoleChange = async (uid, newRole) => {
    await saveUserProfile(uid, { role: newRole });
    refreshUsers();
  };

  const handleToggleDisabled = async (uid, currentlyDisabled) => {
    const msg = currentlyDisabled
      ? 'Riattivare questo utente? Potrà tornare ad accedere all\'app.'
      : 'Disattivare questo utente? Non potrà più accedere all\'app finché non lo riattivi.';
    if (!confirm(msg)) return;
    await saveUserProfile(uid, { disabled: !currentlyDisabled });
    refreshUsers();
  };

  return (
    <div className="app-layout">
      <div className="sidebar">
        <div className="sidebar-logo">MyDrama <span>Staff</span></div>
        <div className="sidebar-user">
          <div className="sidebar-user-name">{profile.name}</div>
          <div className="sidebar-user-role">Admin</div>
        </div>
        <nav className="sidebar-nav">
          <div className={`nav-item ${tab === 'projects' ? 'active' : ''}`} onClick={() => setTab('projects')}>📁 Progetti</div>
          <div className={`nav-item ${tab === 'users' ? 'active' : ''}`} onClick={() => setTab('users')}>👥 Utenti</div>
        </nav>
        <button className="sidebar-logout" onClick={logoutUser}>Esci</button>
      </div>

      <div className="main-content">
        {tab === 'projects' && (
          <>
            <div className="page-header" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <div className="page-title">Progetti</div>
                <div className="page-subtitle">{filteredSeries.length} serie • {filteredEps} episodi</div>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <select
                  className="input-field"
                  style={{ width: 170, maxWidth: '100%' }}
                  value={statusFilter}
                  onChange={e => setStatusFilter(e.target.value)}
                >
                  <option value="">Tutti gli stati</option>
                  {STATUS_OPTIONS.map(o => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
                <select
                  className="input-field"
                  style={{ width: 200, maxWidth: '100%' }}
                  value={staffFilter}
                  onChange={e => setStaffFilter(e.target.value)}
                >
                  <option value="">Tutti i progetti</option>
                  {users.map(u => (
                    <option key={u.id} value={u.id}>Solo di {u.name}</option>
                  ))}
                </select>
                <button className="btn btn-grad" onClick={() => setShowNewSeries(true)}>+ Nuova serie</button>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {filteredSeries.map(s => (
                <SeriesCard
                  key={s.id}
                  series={s}
                  users={users}
                  episodes={episodesBySeries[s.id] || []}
                  expanded={!!expandedSeries[s.id]}
                  onToggle={() => toggleExpand(s.id)}
                  onDelete={() => { if(confirm('Eliminare la serie?')) deleteSeries(s.id); }}
                  onOpenEpisode={openEpisode}
                  onUpdate={(data) => updateSeries(s.id, data)}
                />
              ))}
              {series.length === 0 && (
                <div className="card" style={{ textAlign: 'center', padding: 60, color: 'var(--text2)' }}>
                  Nessun progetto ancora. Clicca "+ Nuova serie" per iniziare.
                </div>
              )}
              {series.length > 0 && filteredSeries.length === 0 && (
                <div className="card" style={{ textAlign: 'center', padding: 60, color: 'var(--text2)' }}>
                  Nessun progetto corrisponde ai filtri selezionati.
                </div>
              )}
            </div>
          </>
        )}

        {tab === 'users' && (
          <>
            <div className="page-header" style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
              <div>
                <div className="page-title">Utenti</div>
                <div className="page-subtitle">{users.length} membri del team</div>
              </div>
              <button className="btn btn-grad" onClick={() => setShowNewUser(true)}>+ Nuovo utente</button>
            </div>
            <div className="card table-scroll">
              <table className="table">
                <thead><tr><th>Nome</th><th>Email</th><th>Ruolo</th><th>Stato</th><th>Azioni</th></tr></thead>
                <tbody>
                  {users.map(u => {
                    const isSelf = auth.currentUser?.uid === u.id;
                    return (
                      <tr key={u.id}>
                        <td>{u.name}</td>
                        <td style={{ color: 'var(--text2)' }}>{u.email}</td>
                        <td>
                          <select
                            className="input-field"
                            style={{ width: 110, padding: '4px 8px', fontSize: 12 }}
                            value={u.role}
                            disabled={isSelf}
                            title={isSelf ? 'Non puoi modificare il tuo stesso ruolo' : ''}
                            onChange={e => handleRoleChange(u.id, e.target.value)}
                          >
                            <option value="staff">Staff</option>
                            <option value="admin">Admin</option>
                          </select>
                        </td>
                        <td>
                          {u.disabled
                            ? <span className="role-badge" style={{ background: 'rgba(255,80,80,0.15)', color: '#ff5050' }}>Disattivato</span>
                            : <span className="role-badge" style={{ background: 'rgba(80,255,120,0.15)', color: '#3ecf6a' }}>Attivo</span>}
                        </td>
                        <td>
                          <button
                            className={`btn btn-sm ${u.disabled ? 'btn-grad' : 'btn-danger'}`}
                            disabled={isSelf}
                            title={isSelf ? 'Non puoi disattivare te stessa' : ''}
                            onClick={() => handleToggleDisabled(u.id, u.disabled)}
                          >
                            {u.disabled ? 'Riattiva' : 'Disattiva'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {showNewSeries && <NewSeriesModal users={users} onClose={() => setShowNewSeries(false)} />}
      {showNewUser && <NewUserModal onClose={() => { setShowNewUser(false); refreshUsers(); }} />}
    </div>
  );
}

// Riassunto avanzamento traduzione mostrato sotto il titolo nelle liste progetti.
// Serie: ultimo episodio con righe tradotte e fino a dove. Film: fino a dove.
function progressSummary(isFilm, eps) {
  if (!eps || eps.length === 0) return '';
  const fmt = (e) => {
    const tot = e.totalSegments, done = e.translatedCount || 0;
    if (tot && done >= tot) return 'completo';
    if (!tot) return '';
    const line = e.lastTranslatedLine;
    const pct = e.progress ?? Math.round((done / tot) * 100);
    return line ? `fino a riga ${line}/${tot} (${pct}%)` : `${done}/${tot} righe (${pct}%)`;
  };
  if (isFilm) {
    const e = eps[0];
    if (!(e.translatedCount > 0)) return 'Traduzione non ancora iniziata';
    return `Tradotto ${fmt(e)}`;
  }
  const started = eps.filter(e => (e.translatedCount || 0) > 0);
  if (started.length === 0) return 'Traduzione non ancora iniziata';
  const last = started.reduce((a, b) => ((b.number || 0) > (a.number || 0) ? b : a));
  return `Ultimo tradotto: Ep. ${last.number} — ${fmt(last)}`;
}

function ProgressBar({ translatedCount, totalSegments, progress }) {
  if (totalSegments === undefined || totalSegments === null) {
    return <span style={{ fontSize: 11, color: 'var(--text2)', fontStyle: 'italic' }}>Non ancora aperto</span>;
  }
  const pct = progress || 0;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 140 }}>
      <div style={{ flex: 1, height: 4, background: 'rgba(255,255,255,0.08)', borderRadius: 2 }}>
        <div style={{ height: '100%', width: `${pct}%`, background: 'linear-gradient(90deg, var(--primary), var(--secondary))', borderRadius: 2 }} />
      </div>
      <span style={{ fontSize: 11, color: 'var(--text2)', whiteSpace: 'nowrap' }}>{translatedCount || 0}/{totalSegments} ({pct}%)</span>
    </div>
  );
}

function SeriesCard({ series, users, episodes, expanded, onToggle, onDelete, onOpenEpisode, onUpdate }) {
  const [showAddEp, setShowAddEp] = useState(false);
  const [showBulkAdd, setShowBulkAdd] = useState(false);
  const [showDownload, setShowDownload] = useState(false);
  const [editEp, setEditEp] = useState(null);
  const [editSeries, setEditSeries] = useState(false);

  return (
    <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
      <div style={{ padding: '20px 24px', display: 'flex', alignItems: 'center', gap: 12, cursor: 'pointer', borderBottom: expanded ? '1px solid var(--border)' : 'none' }} onClick={onToggle}>
        <div style={{ flex: 1 }}>
          <div style={{ fontFamily: 'var(--font-display)', fontSize: 16 }}>{series.title}</div>
          <div style={{ fontSize: 12, color: 'var(--text2)', marginTop: 4 }}>
            {series.isFilm ? 'Film' : `Serie • ${episodes.length || series.episodeCount || 0} episodi`}
            {' • '}
            {(series.team || []).map(uid => users.find(u => u.id === uid)?.name).filter(Boolean).join(', ')}
          </div>
          {progressSummary(series.isFilm, episodes) && (
            <div style={{ fontSize: 12, color: 'var(--primary)', marginTop: 4 }}>{progressSummary(series.isFilm, episodes)}</div>
          )}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-sm btn-outline" onClick={e => { e.stopPropagation(); setEditSeries(true); }}>✏️</button>
          <button className="btn btn-sm btn-danger" onClick={e => { e.stopPropagation(); onDelete(); }}>✕</button>
          <span style={{ color: 'var(--text2)', fontSize: 18 }}>{expanded ? '▲' : '▼'}</span>
        </div>
      </div>

      {expanded && (
        <div style={{ padding: '16px 24px' }}>
          <div className="table-scroll" style={{ marginBottom: 16 }}>
          <table className="table">
            <thead><tr><th>Ep.</th><th>Titolo</th><th>Stato</th><th>Progresso</th><th>Azioni</th></tr></thead>
            <tbody>
              {episodes.map(ep => {
                const st = statusLabel(ep.status);
                return (
                  <tr key={ep.id}>
                    <td style={{ fontFamily: 'monospace', color: 'var(--primary)' }}>{ep.number}</td>
                    <td>{ep.title || `Episodio ${ep.number}`}</td>
                    <td><span className={`project-status ${st.cls}`}>{st.label}</span></td>
                    <td><ProgressBar translatedCount={ep.translatedCount} totalSegments={ep.totalSegments} progress={ep.progress} /></td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button className="btn btn-sm btn-grad" onClick={() => onOpenEpisode({ series, episode: ep })}>Apri</button>
                        <button className="btn btn-sm btn-outline" onClick={() => setEditEp(ep)}>✏️</button>
                        <button className="btn btn-sm btn-danger" onClick={() => { if(confirm('Eliminare episodio?')) deleteEpisode(series.id, ep.id); }}>✕</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {!series.isFilm && <button className="btn btn-sm btn-outline" onClick={() => setShowAddEp(true)}>+ Aggiungi episodio</button>}
            {!series.isFilm && <button className="btn btn-sm btn-outline" onClick={() => setShowBulkAdd(true)}>📦 Carica multipli</button>}
            {episodes.length > 0 && <button className="btn btn-sm btn-grad" onClick={() => setShowDownload(true)}>⬇️ Scarica sub tradotti</button>}
          </div>
        </div>
      )}

      {showAddEp && <EpisodeModal seriesId={series.id} onClose={() => setShowAddEp(false)} />}
      {editEp && <EpisodeModal seriesId={series.id} episode={editEp} onClose={() => setEditEp(null)} />}
      {editSeries && <EditSeriesModal series={series} users={users} onUpdate={onUpdate} onClose={() => setEditSeries(false)} />}
      {showDownload && <BulkDownloadModal series={series} episodes={episodes} onClose={() => setShowDownload(false)} />}
      {showBulkAdd && <BulkAddEpisodesModal seriesId={series.id} existingEpisodes={episodes} onClose={() => setShowBulkAdd(false)} />}
    </div>
  );
}

// Scarica in un unico ZIP i sub italiani di piu' episodi (es. tutti quelli pronti
// per l'encoding), ASS con stili e/o SRT senza stili. Usa la stessa esportazione
// del pulsante dentro l'editor.
function BulkDownloadModal({ series, episodes, onClose }) {
  const sorted = [...episodes].sort((a, b) => (a.number || 0) - (b.number || 0));
  const ready = sorted.filter(e => e.status === 'check_done');
  const [which, setWhich] = useState(ready.length > 0 ? 'ready' : 'all');
  const [wantAss, setWantAss] = useState(true);
  const [wantSrt, setWantSrt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [report, setReport] = useState(null);

  const chosen = which === 'ready' ? ready : sorted;
  const canGo = !busy && chosen.length > 0 && (wantAss || wantSrt);

  const handleDownload = async () => {
    setBusy(true); setReport(null);
    const files = [], failed = [], incomplete = [];
    let okEps = 0;
    for (let i = 0; i < chosen.length; i++) {
      const ep = chosen[i];
      setProgress(`Preparo episodio ${ep.number} (${i + 1}/${chosen.length})...`);
      try {
        const [{ segments, header }, translations] = await Promise.all([
          loadEpisodeSegments(ep),
          fetchTranslationsOnce(getSegments, ep.id),
        ]);
        const missing = countUntranslated(segments, translations);
        if (missing > 0) incomplete.push({ number: ep.number, missing });
        okEps++;
        const base = `${safeFileName(series.title)}_ep${String(ep.number).padStart(2, '0')}_IT`;
        if (wantAss) files.push({ name: `${base}.ass`, content: buildASS(segments, translations, header) });
        if (wantSrt) files.push({ name: `${base}.srt`, content: buildSRT(segments, translations) });
      } catch (e) {
        failed.push({ number: ep.number, reason: e.message || String(e) });
      }
    }
    if (files.length > 0) {
      downloadBlob(makeZip(files), `${safeFileName(series.title)}_sub_IT.zip`);
    }
    setReport({ ok: okEps, failed, incomplete });
    setProgress('');
    setBusy(false);
  };

  return (
    <div className="modal-overlay" onClick={busy ? undefined : onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-title">⬇️ Scarica sub tradotti</div>
        <p style={{ color: 'var(--text2)', fontSize: 13, marginTop: -8, marginBottom: 16 }}>
          {series.title}: un unico file ZIP con un sub per episodio, pronti per l'encoding.
        </p>

        <div className="form-row">
          <label className="label">Quali episodi</label>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <label className={`checkbox-item ${which === 'ready' ? 'checked' : ''}`}>
              <input type="radio" name="dlwhich" checked={which === 'ready'} onChange={() => setWhich('ready')} disabled={ready.length === 0} />
              Solo "Pronto encoding" ({ready.length})
            </label>
            <label className={`checkbox-item ${which === 'all' ? 'checked' : ''}`}>
              <input type="radio" name="dlwhich" checked={which === 'all'} onChange={() => setWhich('all')} />
              Tutti gli episodi ({sorted.length})
            </label>
          </div>
        </div>

        <div className="form-row">
          <label className="label">Formato</label>
          <div className="checkbox-group">
            <label className={`checkbox-item ${wantAss ? 'checked' : ''}`}>
              <input type="checkbox" checked={wantAss} onChange={e => setWantAss(e.target.checked)} />
              .ass con stili
            </label>
            <label className={`checkbox-item ${wantSrt ? 'checked' : ''}`}>
              <input type="checkbox" checked={wantSrt} onChange={e => setWantSrt(e.target.checked)} />
              .srt senza stili
            </label>
          </div>
        </div>

        {progress && <div style={{ fontSize: 13, color: 'var(--text2)', marginBottom: 12 }}>{progress}</div>}

        {report && (
          <div style={{ fontSize: 13, marginBottom: 12, lineHeight: 1.6 }}>
            <div>{report.ok > 0 ? `✅ Scaricati ${report.ok} episodi.` : '⚠️ Nessun file scaricato.'}</div>
            {report.incomplete.length > 0 && (
              <div style={{ color: '#ffb800' }}>
                ⚠️ Con righe non ancora tradotte (restano vuote nel file): {report.incomplete.map(x => `ep ${x.number} (${x.missing})`).join(', ')}
              </div>
            )}
            {report.failed.length > 0 && (
              <div style={{ color: '#ff6b6b' }}>
                ❌ Non riusciti: {report.failed.map(x => `ep ${x.number} (${x.reason})`).join(', ')}
              </div>
            )}
          </div>
        )}

        <div className="modal-footer">
          <button className="btn btn-outline" onClick={onClose} disabled={busy}>Chiudi</button>
          <button className="btn btn-grad" onClick={handleDownload} disabled={!canGo}>
            {busy ? 'Preparazione...' : `Scarica ZIP (${chosen.length} episodi)`}
          </button>
        </div>
      </div>
    </div>
  );
}

function NewSeriesModal({ users, onClose }) {
  const [form, setForm] = useState({ title: '', isFilm: false, team: [] });
  const [epForm, setEpForm] = useState({ number: 1, title: '', videoUrl: '', assUrl: '' });
  const [loading, setLoading] = useState(false);

  const toggleTeam = (uid) => setForm(f => ({ ...f, team: f.team.includes(uid) ? f.team.filter(x => x !== uid) : [...f.team, uid] }));

  const handleSubmit = async () => {
    if (!form.title) return;
    setLoading(true);
    const sid = await createSeries({ ...form, episodeCount: form.isFilm ? 1 : 0 });
    if (form.isFilm) {
      await addEpisode(sid, { number: 1, title: form.title, videoUrl: epForm.videoUrl, assUrl: epForm.assUrl });
      await updateSeries(sid, { episodeCount: 1 });
    }
    setLoading(false);
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-title">Nuova Serie / Film</div>
        <div className="form-row">
          <label className="label">Titolo</label>
          <input className="input-field" placeholder="es. Hidden Love" value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} />
        </div>
        <div className="form-row">
          <label className="checkbox-item" style={{ display: 'inline-flex' }}>
            <input type="checkbox" checked={form.isFilm} onChange={e => setForm(f => ({ ...f, isFilm: e.target.checked }))} />
            <span style={{ marginLeft: 8 }}>È un film (episodio singolo)</span>
          </label>
        </div>
        {form.isFilm && (
          <>
            <div className="form-row"><label className="label">Link video raw</label><input className="input-field" placeholder="https://..." value={epForm.videoUrl} onChange={e => setEpForm(f => ({ ...f, videoUrl: e.target.value }))} /></div>
            <div className="form-row"><label className="label">Link file .ass originale (da tradurre)</label><input className="input-field" placeholder="https://..." value={epForm.assUrl} onChange={e => setEpForm(f => ({ ...f, assUrl: e.target.value }))} /></div>
            <div className="form-row"><label className="label">Link file .ass italiano (già tradotto — opzionale)</label><input className="input-field" placeholder="https://..." value={epForm.assItUrl || ''} onChange={e => setEpForm(f => ({ ...f, assItUrl: e.target.value }))} /></div>
          </>
        )}
        <div className="form-row">
          <label className="label">Team assegnato</label>
          <div className="checkbox-group">
            {users.map(u => (
              <label key={u.id} className={`checkbox-item ${form.team.includes(u.id) ? 'checked' : ''}`}>
                <input type="checkbox" checked={form.team.includes(u.id)} onChange={() => toggleTeam(u.id)} />
                {u.name}
              </label>
            ))}
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn btn-outline" onClick={onClose}>Annulla</button>
          <button className="btn btn-grad" onClick={handleSubmit} disabled={loading}>{loading ? 'Creazione...' : 'Crea'}</button>
        </div>
      </div>
    </div>
  );
}

function EpisodeModal({ seriesId, episode, onClose }) {
  const [form, setForm] = useState({ number: episode?.number || '', title: episode?.title || '', videoUrl: episode?.videoUrl || '', assUrl: episode?.assUrl || '' });
  const [loading, setLoading] = useState(false);

  const handleSubmit = async () => {
    setLoading(true);
    if (episode) await updateEpisode(seriesId, episode.id, form);
    else await addEpisode(seriesId, form);
    setLoading(false);
    onClose();
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-title">{episode ? 'Modifica episodio' : 'Nuovo episodio'}</div>
        <div className="form-row"><label className="label">Numero episodio</label><input className="input-field" type="number" value={form.number} onChange={e => setForm(f => ({ ...f, number: parseInt(e.target.value) || '' }))} /></div>
        <div className="form-row"><label className="label">Titolo episodio (opzionale)</label><input className="input-field" placeholder="es. Il primo incontro" value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} /></div>
        <div className="form-row"><label className="label">Link video raw</label><input className="input-field" placeholder="https://..." value={form.videoUrl} onChange={e => setForm(f => ({ ...f, videoUrl: e.target.value }))} /></div>
        <div className="form-row"><label className="label">Link file .ass originale (da tradurre)</label><input className="input-field" placeholder="https://..." value={form.assUrl} onChange={e => setForm(f => ({ ...f, assUrl: e.target.value }))} /></div>
        <div className="form-row"><label className="label">Link file .ass italiano (già tradotto — opzionale, per check)</label><input className="input-field" placeholder="https://..." value={form.assItUrl || ''} onChange={e => setForm(f => ({ ...f, assItUrl: e.target.value }))} /></div>
        <div className="modal-footer">
          <button className="btn btn-outline" onClick={onClose}>Annulla</button>
          <button className="btn btn-grad" onClick={handleSubmit} disabled={loading}>{loading ? 'Salvataggio...' : 'Salva'}</button>
        </div>
      </div>
    </div>
  );
}

function BulkAddEpisodesModal({ seriesId, existingEpisodes, onClose }) {
  const nextNum = (existingEpisodes || []).reduce((max, e) => Math.max(max, e.number || 0), 0) + 1;
  const [mode, setMode] = useState('pattern'); // 'pattern' | 'paste'
  const [startNum, setStartNum] = useState(nextNum);

  // --- Modalita' "Incolla liste" ---
  const [rawText, setRawText] = useState('');
  const [subText, setSubText] = useState('');
  const [subItText, setSubItText] = useState('');

  // --- Modalita' "Genera da pattern" ---
  const [folder, setFolder] = useState('');
  const [radice, setRadice] = useState('');
  const [videoExt, setVideoExt] = useState('mkv');
  const [subExt, setSubExt] = useState('srt');
  // Sub italiani gia' tradotti: stesso nome dei raw + ".ITA" prima dell'estensione
  // (es. radice.01.ITA.ass), cosi' non si scontrano con i sub originali anche se sono .ass.
  const [itExt, setItExt] = useState(''); // '' = nessuno
  const [itSuffix, setItSuffix] = useState('ITA');
  const [epCount, setEpCount] = useState(1);

  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(null);

  let rows = [];
  if (mode === 'paste') {
    // Raw e sub vengono incollati come due liste parallele, nello stesso ordine
    // di episodio (come fai gia' con l'uploader su GitHub): la riga i della lista
    // raw si abbina alla riga i della lista sub. I numeri episodio li decide solo
    // la lista raw (eventuali "episodio NN -" nel testo sub vengono ignorati).
    const rawLinks = parseLinkLines(rawText, startNum);
    const subUrls = (subText.match(/https?:\/\/\S+/gi) || []).map(u => u.replace(/[),.;]+$/, ''));
    const subItUrls = (subItText.match(/https?:\/\/\S+/gi) || []).map(u => u.replace(/[),.;]+$/, ''));
    rows = rawLinks.map((r, i) => ({
      number: r.number,
      videoUrl: r.url,
      assUrl: subUrls[i] || '',
      assItUrl: subItUrls[i] || '',
    }));
  } else {
    // Genera i link da radice+numero: richiede che tu abbia rinominato anche i
    // sub sul server con la stessa convenzione (radice+NN.estensione), cosi'
    // non servono piu' i suffissi _trackID_lang che l'uploader da' di default.
    const folderPart = folder.trim() ? `${folder.trim().replace(/^\/+|\/+$/g, '')}/` : '';
    const base = `${RAW_BASE_URL}${folderPart}`;
    const n = Math.max(0, parseInt(epCount, 10) || 0);
    if (radice.trim() && n > 0) {
      rows = Array.from({ length: n }, (_, i) => {
        const num = String(startNum + i).padStart(2, '0');
        return {
          number: startNum + i,
          videoUrl: `${base}${radice.trim()}${num}.${videoExt}`,
          assUrl: `${base}${radice.trim()}${num}.${subExt}`,
          assItUrl: itExt ? `${base}${radice.trim()}${num}.${(itSuffix.trim() || 'ITA').replace(/^\.+|\.+$/g, '')}.${itExt}` : '',
        };
      });
    }
  }

  const pasteRawCount = mode === 'paste' ? parseLinkLines(rawText, startNum).length : 0;
  const pasteSubCount = mode === 'paste' ? (subText.match(/https?:\/\/\S+/gi) || []).length : 0;
  const countMismatch = mode === 'paste' && pasteRawCount > 0 && pasteSubCount > 0 && pasteRawCount !== pasteSubCount;
  const canSubmit = rows.length > 0 && rows.every(r => r.videoUrl && r.assUrl);

  const handleSubmit = async () => {
    setLoading(true);
    let ok = 0, fail = 0;
    for (const r of rows) {
      try {
        await addEpisode(seriesId, { number: r.number, title: '', videoUrl: r.videoUrl, assUrl: r.assUrl, assItUrl: r.assItUrl });
        ok++;
      } catch (e) { fail++; }
    }
    setLoading(false);
    setDone({ ok, fail });
    if (fail === 0) setTimeout(onClose, 1200);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 640 }} onClick={e => e.stopPropagation()}>
        <div className="modal-title">📦 Carica più episodi insieme</div>

        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <button type="button" className={`btn btn-sm ${mode === 'pattern' ? 'btn-grad' : 'btn-outline'}`} onClick={() => setMode('pattern')}>⚡ Genera da pattern</button>
          <button type="button" className={`btn btn-sm ${mode === 'paste' ? 'btn-grad' : 'btn-outline'}`} onClick={() => setMode('paste')}>📋 Incolla liste</button>
        </div>

        {mode === 'pattern' ? (
          <>
            <p style={{ color: 'var(--text2)', fontSize: 13, marginTop: -8, marginBottom: 16 }}>
              Funziona solo se hai rinominato anche i sub sul server con la stessa radice+numero dei raw (niente più <code>_track2_und</code>). Genera da sola tutti i link, niente da incollare.
            </p>
            <div className="form-row">
              <label className="label">Cartella dentro RAW/ (opzionale, vuoto = cartella principale)</label>
              <input className="input-field" placeholder="es. emergency-couple" value={folder} onChange={e => setFolder(e.target.value)} />
            </div>
            <div className="form-row">
              <label className="label">Radice nome file (es. emergency.couple.)</label>
              <input className="input-field" placeholder="radice." value={radice} onChange={e => setRadice(e.target.value)} />
            </div>
            <div style={{ display: 'flex', gap: 12 }}>
              <div className="form-row" style={{ flex: 1 }}>
                <label className="label">Estensione video</label>
                <select className="input-field" value={videoExt} onChange={e => setVideoExt(e.target.value)}>
                  <option value="mkv">mkv</option><option value="mp4">mp4</option>
                </select>
              </div>
              <div className="form-row" style={{ flex: 1 }}>
                <label className="label">Estensione sub</label>
                <select className="input-field" value={subExt} onChange={e => setSubExt(e.target.value)}>
                  <option value="srt">srt</option><option value="ass">ass</option>
                </select>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 12 }}>
              <div className="form-row" style={{ flex: 1 }}>
                <label className="label">Sub italiani già tradotti</label>
                <select className="input-field" value={itExt} onChange={e => setItExt(e.target.value)}>
                  <option value="">Nessuno</option>
                  <option value="ass">.ass</option><option value="srt">.srt</option>
                </select>
              </div>
              <div className="form-row" style={{ flex: 1 }}>
                <label className="label">Sigla nel nome (es. ITA)</label>
                <input className="input-field" value={itSuffix} onChange={e => setItSuffix(e.target.value)} disabled={!itExt} />
              </div>
            </div>
            {itExt && radice.trim() && (
              <p style={{ color: 'var(--text2)', fontSize: 12, marginTop: -6, marginBottom: 16 }}>
                Il file italiano deve chiamarsi <code>{radice.trim()}{String(startNum).padStart(2, '0')}.{(itSuffix.trim() || 'ITA')}.{itExt}</code>
              </p>
            )}
            <div style={{ display: 'flex', gap: 12 }}>
              <div className="form-row" style={{ flex: 1 }}>
                <label className="label">Numero primo episodio</label>
                <input className="input-field" type="number" value={startNum} onChange={e => setStartNum(parseInt(e.target.value, 10) || 1)} />
              </div>
              <div className="form-row" style={{ flex: 1 }}>
                <label className="label">Quanti episodi</label>
                <input className="input-field" type="number" value={epCount} onChange={e => setEpCount(e.target.value)} />
              </div>
            </div>
          </>
        ) : (
          <>
            <p style={{ color: 'var(--text2)', fontSize: 13, marginTop: -8, marginBottom: 16 }}>
              Incolla i link raw e i link sub, uno per riga, nello stesso ordine di episodio. Puoi anche scrivere "episodio 01 - link" se preferisci essere esplicita sul numero.
            </p>
            <div className="form-row">
              <label className="label">Numero primo episodio (se non specifichi "episodio NN" nel testo)</label>
              <input className="input-field" type="number" value={startNum} onChange={e => setStartNum(parseInt(e.target.value, 10) || 1)} style={{ width: 120 }} />
            </div>
            <div className="form-row">
              <label className="label">Link video raw (uno per riga, in ordine)</label>
              <textarea className="input-field" rows={5} style={{ fontFamily: 'monospace', fontSize: 12 }} placeholder={'https://...01.mkv\nhttps://...02.mkv'} value={rawText} onChange={e => setRawText(e.target.value)} />
            </div>
            <div className="form-row">
              <label className="label">Link sub originali .ass/.srt da tradurre (uno per riga, stesso ordine)</label>
              <textarea className="input-field" rows={5} style={{ fontFamily: 'monospace', fontSize: 12 }} placeholder={'https://...01_track2_und.srt\nhttps://...02_track2_und.srt'} value={subText} onChange={e => setSubText(e.target.value)} />
            </div>
            <div className="form-row">
              <label className="label">Link sub italiani già tradotti (opzionale, stesso ordine)</label>
              <textarea className="input-field" rows={3} style={{ fontFamily: 'monospace', fontSize: 12 }} value={subItText} onChange={e => setSubItText(e.target.value)} />
            </div>
          </>
        )}

        {countMismatch && (
          <div className="error-msg" style={{ marginBottom: 12 }}>
            ⚠️ {pasteRawCount} link raw ma {pasteSubCount} link sub: controlla l'abbinamento prima di procedere.
          </div>
        )}

        {rows.length > 0 && (
          <div style={{ maxHeight: 200, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 8, marginBottom: 16 }}>
            <table className="table" style={{ margin: 0 }}>
              <thead><tr><th>Ep.</th><th>Raw</th><th>Sub</th><th>ITA</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    <td style={{ fontFamily: 'monospace', color: 'var(--primary)' }}>{r.number}</td>
                    <td style={{ fontSize: 11, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.videoUrl}>{r.videoUrl || '—'}</td>
                    <td style={{ fontSize: 11, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: r.assUrl ? 'inherit' : '#ff5050' }} title={r.assUrl}>{r.assUrl || 'manca'}</td>
                    <td style={{ fontSize: 11, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--text2)' }} title={r.assItUrl}>{r.assItUrl || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {done && (
          <div style={{ marginBottom: 12, fontSize: 14 }}>
            {done.fail === 0 ? `✅ ${done.ok} episodi creati!` : `⚠️ Creati ${done.ok}, falliti ${done.fail}.`}
          </div>
        )}

        <div className="modal-footer">
          <button className="btn btn-outline" onClick={onClose}>Annulla</button>
          <button className="btn btn-grad" onClick={handleSubmit} disabled={loading || !canSubmit}>
            {loading ? 'Creazione...' : `Crea ${rows.length || ''} episodi`}
          </button>
        </div>
      </div>
    </div>
  );
}

function EditSeriesModal({ series, users, onUpdate, onClose }) {
  const [form, setForm] = useState({ title: series.title, team: series.team || [] });
  const toggleTeam = (uid) => setForm(f => ({ ...f, team: f.team.includes(uid) ? f.team.filter(x => x !== uid) : [...f.team, uid] }));
  const handleSubmit = async () => { await onUpdate(form); onClose(); };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-title">Modifica serie</div>
        <div className="form-row"><label className="label">Titolo</label><input className="input-field" value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} /></div>
        <div className="form-row">
          <label className="label">Team assegnato</label>
          <div className="checkbox-group">
            {users.map(u => (
              <label key={u.id} className={`checkbox-item ${form.team.includes(u.id) ? 'checked' : ''}`}>
                <input type="checkbox" checked={form.team.includes(u.id)} onChange={() => toggleTeam(u.id)} />
                {u.name}
              </label>
            ))}
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn btn-outline" onClick={onClose}>Annulla</button>
          <button className="btn btn-grad" onClick={handleSubmit}>Salva</button>
        </div>
      </div>
    </div>
  );
}

function NewUserModal({ onClose }) {
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'staff' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async () => {
    if (!form.name || !form.email || !form.password) return;
    setLoading(true); setError('');
    try {
      const { uid } = await createUser(form.email, form.password);
      await saveUserProfile(uid, { name: form.name, email: form.email, role: form.role });
      onClose();
    } catch (e) { setError(e.message); }
    setLoading(false);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-title">Nuovo Utente</div>
        <div className="form-row"><label className="label">Nome</label><input className="input-field" placeholder="Nome Cognome" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></div>
        <div className="form-row"><label className="label">Email</label><input className="input-field" type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} /></div>
        <div className="form-row"><label className="label">Password</label><input className="input-field" type="password" value={form.password} onChange={e => setForm(f => ({ ...f, password: e.target.value }))} /></div>
        <div className="form-row">
          <label className="label">Ruolo</label>
          <select className="input-field" value={form.role} onChange={e => setForm(f => ({ ...f, role: e.target.value }))}>
            <option value="staff">Staff</option>
            <option value="admin">Admin</option>
          </select>
        </div>
        {error && <div className="error-msg">{error}</div>}
        <div className="modal-footer">
          <button className="btn btn-outline" onClick={onClose}>Annulla</button>
          <button className="btn btn-grad" onClick={handleSubmit} disabled={loading}>{loading ? 'Creazione...' : 'Crea utente'}</button>
        </div>
      </div>
    </div>
  );
}
