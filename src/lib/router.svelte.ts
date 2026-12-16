/** Hash routes: #/ the map, #/at/<lat>,<lon>?h=<bearing>&s=<sound> a spot, #/about. */

export type Route =
  | { view: 'atlas' }
  | { view: 'about' }
  | { view: 'listen'; lat: number; lon: number; heading: number | null; sound: string | null; place: string | null; name?: string | null };

export function parse(hash: string): Route {
  const h = hash.replace(/^#/, '');
  if (h.startsWith('/about')) return { view: 'about' };
  const m = h.match(/^\/at\/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:\?(.*))?$/);
  if (m) {
    const lat = Number(m[1]);
    const lon = Number(m[2]);
    if (Math.abs(lat) <= 85 && Math.abs(lon) <= 180) {
      const q = new URLSearchParams(m[3] ?? '');
      const hd = q.get('h');
      return {
        view: 'listen',
        lat,
        lon,
        heading: hd !== null && Number.isFinite(Number(hd)) ? ((Number(hd) % 360) + 360) % 360 : null,
        sound: q.get('s'),
        place: q.get('p'),
        name: q.get('n'),
      };
    }
  }
  return { view: 'atlas' };
}

export function hrefFor(r: Route): string {
  if (r.view === 'about') return '#/about';
  if (r.view === 'atlas') return '#/';
  const q = new URLSearchParams();
  if (r.heading !== null) q.set('h', String(Math.round(r.heading)));
  if (r.sound) q.set('s', r.sound);
  if (r.place) q.set('p', r.place);
  else if (r.name) q.set('n', r.name.slice(0, 80));
  const qs = q.toString();
  return `#/at/${r.lat.toFixed(5)},${r.lon.toFixed(5)}${qs ? `?${qs}` : ''}`;
}

class Router {
  route = $state<Route>(parse(typeof location !== 'undefined' ? location.hash : ''));
  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('hashchange', () => (this.route = parse(location.hash)));
    }
  }
  /** Change the address only (no navigation), e.g. after nudging the spot out of a building. */
  quietly(r: Route) {
    history.replaceState(null, '', hrefFor(r));
  }
  go(r: Route, replace = false) {
    const href = hrefFor(r);
    if (replace) history.replaceState(null, '', href);
    else history.pushState(null, '', href);
    this.route = r;
  }
}

export const router = new Router();
