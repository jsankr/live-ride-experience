// Independent presentation preferences. No ride-controller mutations.
export const THEMES = Object.freeze({"dashboard":[["original","Original"],["emerald","Emerald Glass"],["teal","Neon Teal 3D"],["pearl","Pearl White"],["cyber","Cyber Technical"],["amber","Amber Touring"],["adventure","Adventure Explorer"],["aqua","Aqua Liquid Glass"],["midnight","Midnight Analytics"],["sport","Neon Sport"],["obsidian","Obsidian Green Glass"]],"hud":[["original","Original"],["cyan","Cyan HUD"],["amber","Amber AR"],["crimson","Crimson Sport"],["magenta","Magenta HUD"],["lime","Lime Tactical"],["violet","Violet Night"],["crystal","Crystal Minimal"],["liquid","Liquid Glass"],["carbon","Carbon Sport"],["bento","Modular Bento"],["hologram","Blue Gold Hologram"],["frost","Frost White HUD"],["adventure","Adventure HUD"],["sunset","Sunset Glass"],["aurora","Aurora HUD"],["titanium","Titanium HUD"]]});
export function normalize(kind, value) {
  return THEMES[kind]?.some(([id]) => id === value) ? value : 'original';
}
export function readTheme(kind, storage) {
  try { return normalize(kind, storage.getItem('ridelens.lab.' + kind)); } catch { return 'original'; }
}
export function applyAppearance(root, kind, value, storage) {
  const id = normalize(kind, value);
  if (id === 'original') delete root.dataset[kind + 'Theme'];
  else root.dataset[kind + 'Theme'] = id;
  try { storage.setItem('ridelens.lab.' + kind, id); } catch {}
  return id;
}
export function mountAppearance(doc, storage) {
  if (doc.getElementById('appearanceLab')) return;
  const root = doc.documentElement;
  const base = doc.getElementById('theme');
  const anchor = base?.closest('label');
  if (!anchor) return;
  const panel = doc.createElement('fieldset');
  panel.id = 'appearanceLab';
  const legend = doc.createElement('legend');
  legend.textContent = 'UI/UX Theme Lab';
  panel.append(legend);
  const note = doc.createElement('p');
  note.className = 'fine';
  note.textContent = 'Choose dashboard and transparent camera HUD independently while parked. Original follows the system / light / dark setting.';
  panel.append(note);
  for (const kind of ['dashboard', 'hud']) {
    const label = doc.createElement('label');
    label.textContent = kind === 'dashboard' ? 'Live dashboard' : 'Camera HUD';
    const select = doc.createElement('select');
    select.id = kind + 'Appearance';
    for (const [id, name] of THEMES[kind]) {
      const option = doc.createElement('option');
      option.value = id;
      option.textContent = name;
      select.append(option);
    }
    select.value = applyAppearance(root, kind, readTheme(kind, storage), storage);
    select.addEventListener('change', () => {
      if (doc.getElementById('recBtn')?.getAttribute('aria-pressed') === 'true') {
        select.value = readTheme(kind, storage);
        note.textContent = 'Stop the ride before changing appearance.';
        return;
      }
      select.value = applyAppearance(root, kind, select.value, storage);
      note.textContent = 'Appearance saved on this device.';
    });
    label.append(select);
    panel.append(label);
  }
  const reset = doc.createElement('button');
  reset.type = 'button'; reset.className = 'ghost'; reset.textContent = 'Restore original appearances';
  reset.addEventListener('click', () => {
    if (doc.getElementById('recBtn')?.getAttribute('aria-pressed') === 'true') { note.textContent = 'Stop the ride before changing appearance.'; return; }
    for (const kind of ['dashboard', 'hud']) doc.getElementById(kind + 'Appearance').value = applyAppearance(root, kind, 'original', storage);
    note.textContent = 'Original appearances restored.';
  });
  panel.append(reset);
  anchor.after(panel);
}
if (typeof document !== 'undefined') {
  // The checked-in React bundle mounts the shell asynchronously. Observe only until mounted.
  let storage; try { storage = window.localStorage; } catch {}
  const start = () => {
    if (!document.getElementById('theme')) return false;
    mountAppearance(document, storage);
    return !!document.getElementById('appearanceLab');
  };
  if (!start()) {
    const observer = new MutationObserver(() => { if (start()) observer.disconnect(); });
    observer.observe(document.documentElement, {childList:true, subtree:true});
  }
}
