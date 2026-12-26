import React, { useCallback, useEffect, useRef, useState } from 'react';
import { recipeList, recipeGet, recipeSave, recipeDelete, recipeFavorite, recipeToGroceries, recipeUpload, recipeImportUrl, recipeImportText, recipeImportPhoto, recipeImportDocument, recipeSetPhoto } from '../api/cookbook.api';
import { useSignedUrl } from '../utils/media';
import MealWeek from './MealWeek';
import { compressImage } from '../utils/imageCompress';
import { showIngredient, minutesLabel, clock, timerLabel, sections, niceQty, parseIngredient, ingredientLine, timerFrom, documentKind, BATCHES, batchNote } from '../utils/recipe';

// Family cookbook panel for the desktop: browse, read (big text, servings, units, timers), add by link / photo / text, edit.
const pill = (on) => ({ padding: '6px 12px', borderRadius: 16, border: `1px solid ${on ? 'var(--accent)' : 'var(--border)'}`, background: on ? 'var(--accent)' : 'transparent', color: on ? '#111' : 'var(--text)', cursor: 'pointer', fontWeight: 600, fontSize: 13 });
const btn = { padding: '8px 14px', borderRadius: 8, border: 'none', background: 'var(--accent)', color: '#111', fontWeight: 700, cursor: 'pointer' };
const ghost = { ...btn, background: 'transparent', color: 'var(--text)', border: '1px solid var(--border)' };
const input = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--panel-2)', color: 'var(--text)', font: 'inherit' };
const UNITS = [['as-written', 'As written'], ['metric', 'Metric'], ['us', 'Cups']];

function Pic({ url, style }) {
  const uri = useSignedUrl(url);
  return uri ? <img src={uri} alt="" style={{ objectFit: 'cover', ...style }} /> : <div style={{ background: 'var(--panel-2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 34, ...style }}>🍽️</div>;
}
const beep = () => {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.5, 1].forEach((t) => { const o = ctx.createOscillator(); o.frequency.value = 880; o.connect(ctx.destination); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.3); });
  } catch { /* no audio */ }
};

export default function Cookbook({ onClose }) {
  const [view, setView] = useState(() => ({ kind: localStorage.getItem('cookbook:tab') === 'week' ? 'week' : 'list' }));   // list | week | recipe {id} | edit {id?, draft?}
  const [back, setBack] = useState('list');             // where "back" from a recipe goes
  const tab = (k) => { localStorage.setItem('cookbook:tab', k); setBack(k); setView({ kind: k }); };
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') (view.kind === 'list' || view.kind === 'week' ? onClose() : setView({ kind: back })); };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [view, onClose, back]);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ width: 900, height: '88vh' }} onClick={(e) => e.stopPropagation()}>
        {view.kind === 'list' && <List onOpen={(id) => setView({ kind: 'recipe', id })} onAdd={() => setView({ kind: 'edit' })} onClose={onClose} onWeek={() => tab('week')} />}
        {view.kind === 'week' && <>
          <Head title="📅 Meal plan" onClose={onClose}><button style={ghost} onClick={() => tab('list')}>🍳 Recipes</button></Head>
          <MealWeek onOpen={(id) => setView({ kind: 'recipe', id })} />
        </>}
        {view.kind === 'recipe' && <Recipe id={view.id} onBack={() => setView({ kind: back })} onEdit={(id) => setView({ kind: 'edit', id })} />}
        {view.kind === 'edit' && <Edit id={view.id} onBack={() => setView(view.id ? { kind: 'recipe', id: view.id } : { kind: 'list' })} onSaved={(id) => setView({ kind: 'recipe', id })} />}
      </div>
    </div>
  );
}

function Head({ title, children, onBack, onClose }) {
  return (
    <div className="info-head" style={{ background: 'transparent', gap: 6 }}>
      {onBack && <button className="icon-btn" title="Back (Esc)" onClick={onBack}>←</button>}
      <div className="info-title" style={{ flex: 1 }}>{title}</div>
      {children}
      {onClose && <button className="icon-btn" title="Close (Esc)" onClick={onClose}>✕</button>}
    </div>
  );
}

function List({ onOpen, onAdd, onClose, onWeek }) {
  const [search, setSearch] = useState('');
  const [tag, setTag] = useState(null);
  const [fav, setFav] = useState(false);
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    const t = setTimeout(() => recipeList({ search: search.trim(), tag, favorites: fav }).then((r) => { setData(r); setErr(''); }).catch((e) => setErr(e.message)), search ? 300 : 0);
    return () => clearTimeout(t);
  }, [search, tag, fav]);
  const recipes = data?.recipes || [];
  return (
    <>
      <Head title={`🍳 Cookbook${data ? ` · ${data.total}` : ''}`} onClose={onClose}><button style={ghost} onClick={onWeek}>📅 This week</button><button style={btn} onClick={onAdd}>＋ Add recipe</button></Head>
      <div style={{ padding: '0 16px' }}>
        <input style={input} placeholder="Search recipes or ingredients" value={search} onChange={(e) => setSearch(e.target.value)} autoFocus />
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '10px 0' }}>
          <button style={pill(fav)} onClick={() => setFav(!fav)}>♥ Favourites</button>
          {(data?.tags || []).map((t) => <button key={t} style={pill(tag === t)} onClick={() => setTag(tag === t ? null : t)}>{t}</button>)}
        </div>
      </div>
      <div style={{ flex: 1, overflowY: 'auto', padding: '0 16px 16px', display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 12, alignContent: 'start' }}>
        {err && <div style={{ color: 'var(--danger)' }}>{err}</div>}
        {data && !recipes.length && <div style={{ color: 'var(--text-dim)', gridColumn: '1/-1', textAlign: 'center', padding: 40 }}>
          {search || tag || fav ? 'Nothing matches — try another word.' : 'The family cookbook is empty. Add a recipe from a website, a photo or text.'}</div>}
        {recipes.map((r) => (
          <div key={r.id} onClick={() => onOpen(r.id)} style={{ background: 'var(--panel-2)', borderRadius: 12, overflow: 'hidden', cursor: 'pointer', position: 'relative' }}>
            <Pic url={r.photoUrl} style={{ width: '100%', height: 140, display: 'block' }} />
            {r.favorite && <span style={{ position: 'absolute', top: 8, right: 10, color: '#e0245e' }}>♥</span>}
            {r.family && <span style={{ position: 'absolute', top: 8, left: 8, background: 'rgba(0,0,0,.6)', color: '#fff', fontSize: 11, padding: '2px 6px', borderRadius: 6, fontWeight: 700 }}>Family</span>}
            <div style={{ padding: '8px 10px', fontWeight: 700 }}>{r.title}</div>
            <div style={{ padding: '0 10px 10px', fontSize: 12, color: 'var(--text-dim)' }}>{[r.by, minutesLabel(r.totalMin), r.rating ? `★ ${r.rating}` : null].filter(Boolean).join(' · ')}</div>
          </div>
        ))}
      </div>
    </>
  );
}

function Recipe({ id, onBack, onEdit }) {
  const [r, setR] = useState(null);
  const [err, setErr] = useState('');
  const [k, setK] = useState(() => Math.min(2.5, Math.max(1, parseFloat(localStorage.getItem('recipe:scale')) || 1)));
  const [units, setUnits] = useState(() => localStorage.getItem('recipe:units') || 'as-written');
  const [servings, setServings] = useState(null);
  const [batch, setBatch] = useState(1);
  const [ticked, setTicked] = useState({});
  const [timers, setTimers] = useState([]);
  const [, tick] = useState(0);
  const [notice, setNotice] = useState('');
  const load = useCallback(() => recipeGet(id).then((x) => { setR(x); setServings((v) => v ?? x.servings ?? null); }).catch((e) => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!timers.length) return;
    const t = setInterval(() => {
      tick((n) => n + 1);
      timers.forEach((x) => { if (!x.rang && x.endsAt <= Date.now()) {
        x.rang = true; beep();
        try { new Notification('⏰ Timer done', { body: x.label }); } catch { /* ignore */ }
      } });
    }, 1000);
    return () => clearInterval(t);
  }, [timers]);
  // keep the screen on while a recipe is open (Chromium Screen Wake Lock); re-take it when the window comes back
  useEffect(() => {
    let lock = null; let gone = false;
    const take = async () => { try { if (!gone && document.visibilityState === 'visible' && navigator.wakeLock) lock = await navigator.wakeLock.request('screen'); } catch { /* not allowed */ } };
    take(); document.addEventListener('visibilitychange', take);
    return () => { gone = true; document.removeEventListener('visibilitychange', take); lock?.release().catch(() => {}); };
  }, []);
  const photoRef = useRef(null);
  const zoom = (v) => { const n = Math.round(Math.min(2.5, Math.max(1, v)) * 20) / 20; setK(n); localStorage.setItem('recipe:scale', String(n)); };
  if (!r) return <><Head title="" onBack={onBack} /><div style={{ padding: 20, color: err ? 'var(--danger)' : 'var(--text-dim)' }}>{err || 'Loading…'}</div></>;

  // recipes with a serving size scale the servings; those without one keep a plain batch number
  const factor = r.servings ? (servings || r.servings) / r.servings : batch;
  const setFactor = (b) => (r.servings ? setServings(r.servings * b) : setBatch(b));
  const toBuy = r.servings ? { id, servings: servings || undefined } : { id, batch };
  const amount = (ing) => { const x = showIngredient(ing, factor, units); return [x.approx ? `≈${x.qty}` : x.qty, x.unit].filter(Boolean).join(' '); };
  const stepIng = (st) => (st.ingredientRefs || []).map((i) => r.ingredients[i]).filter(Boolean);
  const startTimer = (i) => {
    if (window.Notification && Notification.permission === 'default') Notification.requestPermission();
    setTimers((t) => [...t, { key: `${i}-${Date.now()}`, label: `${r.title}: ${timerLabel(r.steps[i].text, i + 1)}`, endsAt: Date.now() + r.steps[i].timerSec * 1000 }]);
  };
  const fs = (n) => `${n * k}px`;
  return (
    <>
      <Head title="" onBack={onBack}>
        <button className="icon-btn" title="Smaller text" onClick={() => zoom(k - 0.25)}>A−</button>
        <span style={{ fontSize: 12, color: 'var(--text-dim)' }}>{Math.round(k * 100)}%</span>
        <button className="icon-btn" title="Bigger text" onClick={() => zoom(k + 0.25)} style={{ fontSize: 18 }}>A+</button>
        <button className="icon-btn" title="Favourite" onClick={async () => { await recipeFavorite(id, !r.favorite).catch(() => {}); load(); }} style={{ color: r.favorite ? '#e0245e' : undefined }}>{r.favorite ? '♥' : '♡'}</button>
        <button className="icon-btn" title="Add ingredients to the family Groceries list" onClick={async () => {
          try { const x = await recipeToGroceries([toBuy]); setNotice(`🛒 ${x.added} added to Groceries${x.alreadyThere ? `, ${x.alreadyThere} already there` : ''}`); }
          catch (e) { setNotice(e.message); }
        }}>🛒</button>
        {r.canEdit && <button className="icon-btn" title="Edit" onClick={() => onEdit(id)}>✎</button>}
        {r.canEdit && <button className="icon-btn" title="Delete" onClick={async () => {
          if (!window.confirm(`Delete "${r.title}" for the whole family? This can't be undone.`)) return;
          try { await recipeDelete(id); onBack(); } catch (e) { setNotice(e.message); }
        }}>🗑</button>}
      </Head>
      {timers.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '0 16px 8px' }}>
          {timers.map((x) => { const left = Math.max(0, (x.endsAt - Date.now()) / 1000); return (
            <button key={x.key} onClick={() => setTimers((t) => t.filter((y) => y.key !== x.key))} title="Stop"
              style={{ ...btn, background: left ? 'var(--accent)' : 'var(--danger)', color: left ? '#111' : '#fff', fontVariantNumeric: 'tabular-nums' }}>
              ⏱ {x.label.split(': ')[1]} {left ? clock(left) : 'DONE'} ✕
            </button>); })}
        </div>
      )}
      {notice && <div style={{ margin: '0 16px 8px', padding: 8, borderRadius: 8, background: 'var(--panel-2)', fontSize: 13 }} onClick={() => setNotice('')}>{notice}</div>}
      <div style={{ flex: 1, overflowY: 'auto', padding: '0 24px 24px' }}
        onWheel={(e) => { if (e.ctrlKey) { e.preventDefault(); zoom(k + (e.deltaY < 0 ? 0.1 : -0.1)); } }}>
        <div style={{ display: 'flex', gap: 20, alignItems: 'flex-start' }}>
          {(r.photoUrl || r.canEdit) && (
            <div style={{ flexShrink: 0, textAlign: 'center' }}>
              {r.photoUrl ? <Pic url={r.photoUrl} style={{ width: 260, height: 190, borderRadius: 12 }} />
                : <div style={{ width: 260, height: 120, borderRadius: 12, background: 'var(--panel-2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 36 }}>🖼</div>}
              {r.canEdit && <>
                <button className="icon-btn" style={{ marginTop: 6, fontSize: 13 }} onClick={() => photoRef.current?.click()}>{r.photoUrl ? 'Change picture' : 'Add a picture'}</button>
                <input ref={photoRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={async (e) => {
                  const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
                  try { setNotice('Saving picture…'); const { url } = await recipeUpload(await compressImage(f, { maxEdge: 1400, quality: 0.8 })); await recipeSetPhoto(id, url); setNotice('Picture saved ✓'); load(); }
                  catch (er) { setNotice(er.message || 'Could not add the picture'); }
                }} />
              </>}
            </div>
          )}
          <div>
            <h1 style={{ margin: '0 0 6px', fontSize: fs(26) }}>{r.title}</h1>
            <div style={{ color: 'var(--text-dim)', fontSize: fs(13) }}>
              {[r.by && `Added by ${r.by}`, minutesLabel((r.prepMin || 0) + (r.cookMin || 0)), r.rating ? `★ ${r.rating}` : null, r.cooked ? `made ${r.cooked}×` : null].filter(Boolean).join(' · ')}
            </div>
            {r.description && <p style={{ fontSize: fs(15) }}>{r.description}</p>}
            {r.sourceUrl && <a href={r.sourceUrl} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: 'var(--accent)' }}>Original source ↗</a>}
          </div>
        </div>
        {(r.story || r.originalPhotoUrl) && (
          <div style={{ background: 'var(--panel-2)', borderRadius: 12, padding: 14, marginTop: 14, display: 'flex', gap: 14 }}>
            {r.originalPhotoUrl && <a onClick={async (e) => { e.preventDefault(); const { resolveMediaUrl } = await import('../utils/media'); window.open(await resolveMediaUrl(r.originalPhotoUrl)); }} href="#" title="Open the original card"><Pic url={r.originalPhotoUrl} style={{ width: 110, height: 110, borderRadius: 8 }} /></a>}
            <div><div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-dim)', textTransform: 'uppercase' }}>The story</div><p style={{ fontSize: fs(15), margin: '6px 0' }}>{r.story}</p></div>
          </div>
        )}
        <div style={{ border: '1.5px solid var(--accent)', borderRadius: 12, padding: 12, margin: '16px 0', display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <b style={{ fontSize: fs(15) }}>How much are you making?</b>
          {r.servings ? <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button style={{ ...ghost, fontSize: 22, minWidth: 44, minHeight: 44 }} title="Fewer servings" onClick={() => setServings(Math.max(1, (servings || r.servings) - 1))}>−</button>
            <b style={{ fontSize: fs(17) }}>{niceQty(servings || r.servings)} servings</b>
            <button style={{ ...ghost, fontSize: 22, minWidth: 44, minHeight: 44 }} title="More servings" onClick={() => setServings((servings || r.servings) + 1)}>＋</button>
          </div> : null}
          <div style={{ display: 'flex', gap: 6 }}>{BATCHES.map(([b, label]) => <button key={b} style={{ ...pill(Math.abs(factor - b) < 0.001), fontSize: 16, padding: '8px 18px' }} onClick={() => setFactor(b)}>{label}</button>)}</div>
          <span style={{ fontSize: fs(13), color: 'var(--text-dim)' }}>{batchNote(factor) || 'As the recipe is written.'}</span>
        </div>
        <div style={{ display: 'flex', gap: 4, marginBottom: 6 }}>{UNITS.map(([u, label]) => <button key={u} style={pill(units === u)} onClick={() => { setUnits(u); localStorage.setItem('recipe:units', u); }}>{label}</button>)}</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px, 1fr) 2fr', gap: 28 }}>
          <div>
            <h2 style={{ fontSize: fs(19) }}>Ingredients</h2>
            {sections(r.ingredients).map((g) => (
              <div key={g.name || '-'}>
                {g.name && <div style={{ fontWeight: 700, color: 'var(--text-dim)', marginTop: 8, fontSize: fs(13) }}>{g.name}</div>}
                {g.items.map((ing) => (
                  <label key={ing.idx} style={{ display: 'flex', gap: 8, padding: '4px 0', fontSize: fs(15), cursor: 'pointer', opacity: ticked[ing.idx] ? 0.45 : 1, textDecoration: ticked[ing.idx] ? 'line-through' : 'none' }}>
                    <input type="checkbox" checked={!!ticked[ing.idx]} onChange={() => setTicked((t) => ({ ...t, [ing.idx]: !t[ing.idx] }))} />
                    <span><b>{amount(ing)}</b> {ing.item}{ing.note ? <span style={{ color: 'var(--text-dim)' }}>, {ing.note}</span> : null}</span>
                  </label>
                ))}
              </div>
            ))}
            {units !== 'as-written' && <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>≈ converted amounts are approximate</div>}
          </div>
          <div>
            <h2 style={{ fontSize: fs(19) }}>Steps</h2>
            {r.steps.map((st, i) => (
              <div key={i} style={{ display: 'flex', gap: 12, padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
                <b style={{ color: 'var(--accent)', fontSize: fs(18), minWidth: 22 }}>{i + 1}</b>
                <div>
                  {stepIng(st).length > 0 && <div style={{ color: 'var(--accent)', fontWeight: 700, fontSize: fs(13), marginBottom: 4 }}>{stepIng(st).map((x) => `${amount(x)} ${x.item}`.trim()).join(' · ')}</div>}
                  <div style={{ fontSize: fs(15), lineHeight: 1.55 }}>{st.text}</div>
                  {st.timerSec ? <button style={{ ...ghost, marginTop: 6, padding: '4px 10px' }} onClick={() => startTimer(i)}>⏱ Start {clock(st.timerSec)} timer</button> : null}
                </div>
              </div>
            ))}
          </div>
        </div>
        {r.log?.length > 0 && <>
          <h2 style={{ fontSize: fs(17) }}>Family notes</h2>
          {r.log.map((l) => <div key={l.id} style={{ display: 'flex', gap: 10, padding: '6px 0', fontSize: fs(14) }}>
            {l.photoUrl && <Pic url={l.photoUrl} style={{ width: 56, height: 56, borderRadius: 8 }} />}
            <div><b>{l.by}</b>{l.rating ? ` ${'★'.repeat(l.rating)}` : ''} <span style={{ color: 'var(--text-dim)' }}>{new Date(l.at).toLocaleDateString()}</span><div>{l.note}</div></div>
          </div>)}
        </>}
      </div>
    </>
  );
}

const toDraft = (r) => ({
  title: r.title || '', description: r.description || '', servings: r.servings || '', prepMin: r.prepMin || '', cookMin: r.cookMin || '',
  tags: (r.tags || []).join(', '), story: r.story || '', photoUrl: r.photoUrl || null, originalPhotoUrl: r.originalPhotoUrl || null,
  voiceNoteUrl: r.voiceNoteUrl || null, sourceUrl: r.sourceUrl || null, sourceKind: r.sourceKind || 'manual',
  ingText: (r.ingredients || []).map(ingredientLine).join('\n'), stepText: (r.steps || []).map((s) => s.text).join('\n\n'),
  origIng: r.ingredients || [], origSteps: r.steps || [],
});

function Edit({ id, onBack, onSaved }) {
  const [d, setD] = useState(id ? null : undefined);
  const [mode, setMode] = useState('link');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [warn, setWarn] = useState([]);
  const fileRef = useRef(null);
  const docRef = useRef(null);
  const picRef = useRef(null);
  useEffect(() => { if (id) recipeGet(id).then((r) => setD(toDraft(r))).catch((e) => setErr(e.message)); }, [id]);
  const run = async (fn) => {
    setBusy(true); setErr('');
    try {
      const r = await fn();
      if (!r || r.error) { setErr(r?.error || 'Could not read that'); if (r?.needsText) setMode('text'); }
      else { setWarn(r.warnings || []); setD(toDraft(r.recipe)); }
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  const save = async () => {
    if (!d.title.trim()) { setErr('Give it a name first'); return; }
    // unchanged lines keep what the importer worked out (sections, step links)
    const ingredients = d.ingText.split('\n').map((x) => x.trim()).filter(Boolean)
      .map((line) => d.origIng.find((o) => ingredientLine(o) === line) || parseIngredient(line));
    const steps = d.stepText.split(/\n\s*\n|\n(?=\d+[.)]\s)/).map((x) => x.replace(/^\d+[.)]\s*/, '').trim()).filter(Boolean)
      .map((t) => d.origSteps.find((o) => o.text === t) || { text: t, timerSec: timerFrom(t), ingredientRefs: [] });
    const num = (v) => (v && +v > 0 ? +v : null);
    setBusy(true);
    try {
      const newId = await recipeSave(id, {
        title: d.title.trim(), description: d.description.trim() || null, servings: num(d.servings), prepMin: num(d.prepMin), cookMin: num(d.cookMin),
        tags: d.tags.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean), story: d.story.trim() || null,
        photoUrl: d.photoUrl, originalPhotoUrl: d.originalPhotoUrl, voiceNoteUrl: d.voiceNoteUrl, sourceUrl: d.sourceUrl, sourceKind: d.sourceKind, ingredients, steps,
      });
      onSaved(newId || id);
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  const set = (key) => (e) => setD({ ...d, [key]: e.target.value });

  if (d === undefined) {
    return (
      <>
        <Head title="Add a recipe" onBack={onBack} />
        <div style={{ padding: '0 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 6 }}>{[['link', 'Link'], ['photo', 'Photo'], ['file', 'File'], ['text', 'Text']].map(([m, l]) => <button key={m} style={pill(mode === m)} onClick={() => setMode(m)}>{l}</button>)}</div>
          {busy ? <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-dim)' }}>Reading the recipe… (usually under 20 seconds)</div> : <>
            {mode === 'link' && <><input style={input} autoFocus placeholder="https://… (recipe site, Instagram, Pinterest)" value={text} onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && text.trim() && run(() => recipeImportUrl(text.trim()))} />
              <div><button style={btn} disabled={!text.trim()} onClick={() => run(() => recipeImportUrl(text.trim()))}>Get recipe</button></div></>}
            {mode === 'photo' && <><div style={{ color: 'var(--text-dim)' }}>A scan or photo of a recipe card or cookbook page. Handwriting works.</div>
              <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={async (e) => { const f = e.target.files?.[0]; if (f) run(async () => recipeImportPhoto(await compressImage(f, { maxEdge: 1800, quality: 0.82 }))); }} />
              <div><button style={btn} onClick={() => fileRef.current?.click()}>Choose photo…</button></div></>}
            {mode === 'file' && <><div style={{ color: 'var(--text-dim)' }}>A PDF, Word (.docx) or text file, up to 4 MB. If it holds several recipes, I read the first one.</div>
              <input ref={docRef} type="file" accept=".pdf,.docx,.txt,.md" style={{ display: 'none' }} onChange={(e) => {
                const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
                const kind = documentKind(f.name, f.type);
                if (!kind) setErr('Choose a PDF, a Word (.docx) or a text file.');
                else if (f.size > 4000000) setErr('That file is over 4 MB. Save just the recipe pages, or take a photo of the page.');
                else run(() => recipeImportDocument(f, kind));
              }} />
              <div><button style={btn} onClick={() => docRef.current?.click()}>Choose a document…</button></div></>}
            {mode === 'text' && <><textarea style={{ ...input, minHeight: 200 }} autoFocus placeholder="Paste the recipe or an Instagram caption" value={text} onChange={(e) => setText(e.target.value)} />
              <div style={{ display: 'flex', gap: 8 }}><button style={btn} disabled={!text.trim()} onClick={() => run(() => recipeImportText(text.trim()))}>Sort it out for me</button>
                <button style={ghost} onClick={() => setD(toDraft({}))}>Start blank</button></div></>}
          </>}
          {err && <div style={{ color: 'var(--danger)' }}>{err}</div>}
        </div>
      </>
    );
  }
  if (!d) return <><Head title="Edit recipe" onBack={onBack} /><div style={{ padding: 20 }}>{err || 'Loading…'}</div></>;
  const lbl = { fontSize: 12, fontWeight: 700, color: 'var(--text-dim)', marginTop: 8, display: 'block' };
  return (
    <>
      <Head title={id ? 'Edit recipe' : 'Check the recipe'} onBack={onBack}><button style={btn} disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button></Head>
      <div style={{ flex: 1, overflowY: 'auto', padding: '0 20px 20px' }}>
        {warn.length > 0 && <div style={{ background: '#FFF4D6', color: '#7a5300', borderRadius: 8, padding: 10, marginBottom: 8 }}><b>Please check — I wasn’t sure:</b>{warn.map((w, i) => <div key={i}>• {w}</div>)}</div>}
        {err && <div style={{ color: 'var(--danger)' }}>{err}</div>}
        <div style={{ display: 'flex', gap: 16 }}>
          <div onClick={() => picRef.current?.click()} style={{ cursor: 'pointer' }} title="Change picture"><Pic url={d.photoUrl} style={{ width: 150, height: 120, borderRadius: 10 }} /></div>
          <input ref={picRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={async (e) => {
            const f = e.target.files?.[0]; if (!f) return;
            try {
              const { url } = await recipeUpload(await compressImage(f, { maxEdge: 1400, quality: 0.8 })); setD((x) => ({ ...x, photoUrl: url }));
              if (id) await recipeSetPhoto(id, url);   // existing recipe: the picture is saved at once
            } catch (er) { setErr(er.message); }
            e.target.value = '';
          }} />
          <div style={{ flex: 1 }}>
            <label style={lbl}>Name</label><input style={input} value={d.title} onChange={set('title')} />
            <div style={{ display: 'flex', gap: 8 }}>
              {[['servings', 'Serves'], ['prepMin', 'Prep min'], ['cookMin', 'Cook min']].map(([key, l]) => <div key={key} style={{ flex: 1 }}><label style={lbl}>{l}</label><input style={input} type="number" min="0" value={d[key]} onChange={set(key)} /></div>)}
            </div>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: 16 }}>
          <div><label style={lbl}>Ingredients — one per line, amount first</label><textarea style={{ ...input, minHeight: 260 }} value={d.ingText} onChange={set('ingText')} placeholder={'1½ cups flour, sifted\n2 eggs'} /></div>
          <div><label style={lbl}>Steps — blank line between steps (mention a time to get a timer)</label><textarea style={{ ...input, minHeight: 260 }} value={d.stepText} onChange={set('stepText')} /></div>
        </div>
        <label style={lbl}>Tags (comma separated)</label><input style={input} value={d.tags} onChange={set('tags')} placeholder="dinner, chicken" />
        <label style={lbl}>Short description</label><input style={input} value={d.description} onChange={set('description')} />
        <label style={lbl}>The story — whose recipe is it? (voice notes are recorded on the phone)</label><textarea style={{ ...input, minHeight: 70 }} value={d.story} onChange={set('story')} />
        {d.sourceUrl && <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 6 }}>From: {d.sourceUrl}</div>}
      </div>
    </>
  );
}
