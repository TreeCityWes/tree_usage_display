(() => {
  const endpoint = '/api/device';
  const rail = document.querySelector('.rail');
  const status = document.querySelector('#status');
  const color = level => level === 'crit' ? '#ff4d5e' : level === 'warn' ? '#ffb347' : '#72c7a0';
  const element = (tag, cls, text) => {
    const el = document.createElement(tag); el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  };
  async function poll() {
    let delay = 7000;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(endpoint, {cache:'no-store', signal:controller.signal, credentials:'omit'});
      if (response.status === 401 || response.status === 403) {
        rail.querySelectorAll('.feed,.placeholder').forEach(el => el.remove());
        status.textContent = 'SIGN IN REQUIRED';
        document.documentElement.dataset.usageState = 'locked';
        return;
      }
      if (!response.ok) throw new Error('Usage unavailable');
      const data = await response.json();
      if (!Array.isArray(data.f)) throw new Error('Invalid usage payload');
      const providerOrder = ['CODEX', 'CLAUDE', 'FABLE', 'OPENCODE', 'SUPERGROK'];
      const rank = feed => {
        const index = providerOrder.indexOf(String(feed.n).trim().toUpperCase());
        return index < 0 ? providerOrder.length : index;
      };
      const feeds = data.f.filter(f => f.pg === 'S' && f.g !== 1)
        .sort((a, b) => rank(a) - rank(b)).slice(0,5);
      rail.querySelectorAll('.feed,.placeholder').forEach(el => el.remove());
      status.textContent = data.demo === 1 ? 'DEMO DATA' : 'PLAN % USED';
      status.classList.remove('linkDown');
      for (const feed of feeds) {
        const row = element('section', 'feed' + (feed.st === 1 ? ' stale' : ''));
        const top = element('div','feedTop');
        top.append(element('span','feedName',feed.n));
        const max = element('span','worst', feed.st === 1 ? 'STALE' : Math.round(feed.p) + '%');
        max.style.color = color(feed.lv); top.append(max); row.append(top);
        const windows = element('div','windows');
        for (const w of feed.w.slice(0,2)) {
          const win = element('div','window');
          win.append(element('span','windowCode',w.k));
          const track = element('span','track');
          const fill = element('span','fill');
          fill.style.width = Math.max(0,Math.min(100,w.p)) + '%'; fill.style.background = color(w.lv);
          track.append(fill); win.append(track);
          const value = element('span','windowValue',Math.round(w.p)+'%'); value.style.color=color(w.lv);
          win.append(value); windows.append(win);
        }
        row.append(windows); rail.append(row);
      }
      if (!feeds.length) rail.append(element('div','placeholder','NO SUBSCRIPTION FEEDS'));
      document.documentElement.dataset.usageState = data.demo === 1 ? 'demo' : 'ready';
      delay = Math.max(3000,Math.min(60000,Number(data.i)||7000));
    } catch {
      status.textContent='LINK DOWN'; status.classList.add('linkDown');
      rail.querySelectorAll('.feed').forEach(el=>el.classList.add('stale'));
      document.documentElement.dataset.usageState='offline';
    } finally { clearTimeout(timeout); setTimeout(poll,delay); }
  }
  poll();
})();
