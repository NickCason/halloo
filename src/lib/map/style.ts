/** The map you choose a spot on: a relief map in the same paper-and-ink palette as the scene. */
import type { StyleSpecification } from 'maplibre-gl';
import { TERRAIN_URL } from '../engine/terrain';

export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function isDark(): boolean {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
}

export function mapStyle(): StyleSpecification {
  const dark = isDark();
  const paper = cssVar('--paper');
  const ink = cssVar('--ink');
  const ink2 = cssVar('--ink-2');
  const shadow = cssVar('--shadow');
  const water = dark ? '#22324a' : '#c9d6dc';
  const wood = dark ? '#243041' : '#d3dbcb';
  const ice = dark ? '#2b3547' : '#f2f4f2';
  const road = dark ? 'rgba(231,234,240,0.35)' : 'rgba(29,40,51,0.38)';
  const halo = dark ? 'rgba(27,34,48,0.85)' : 'rgba(234,237,230,0.9)';
  return {
    version: 8,
    projection: { type: 'globe' },
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: {
      omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
      dem: {
        type: 'raster-dem',
        tiles: [TERRAIN_URL],
        encoding: 'terrarium',
        tileSize: 256,
        maxzoom: 14,
        attribution: 'Terrain: <a href="https://registry.opendata.aws/terrain-tiles/">AWS Terrain Tiles</a> (Mapzen)',
      },
    },
    sky: {
      'sky-color': dark ? '#0f141e' : '#dfe6ea',
      'horizon-color': dark ? '#1b2230' : '#eef1ec',
      'fog-color': paper,
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.6,
      'fog-ground-blend': 0.9,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.9, 5, 0.4, 8, 0],
    },
    layers: [
      { id: 'paper', type: 'background', paint: { 'background-color': paper } },
      {
        id: 'cover-wood',
        type: 'fill',
        source: 'omt',
        'source-layer': 'landcover',
        filter: ['==', ['get', 'class'], 'wood'],
        paint: { 'fill-color': wood, 'fill-opacity': 0.7 },
      },
      {
        id: 'cover-ice',
        type: 'fill',
        source: 'omt',
        'source-layer': 'landcover',
        filter: ['==', ['get', 'class'], 'ice'],
        paint: { 'fill-color': ice, 'fill-opacity': 0.85 },
      },
      {
        id: 'relief',
        type: 'hillshade',
        source: 'dem',
        paint: {
          'hillshade-shadow-color': shadow,
          'hillshade-highlight-color': dark ? '#3a4660' : '#ffffff',
          'hillshade-accent-color': shadow,
          'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 1, 0.75, 6, 0.62, 10, 0.55, 14, 0.45],
          'hillshade-illumination-direction': 315,
        },
      },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': water } },
      {
        id: 'rivers',
        type: 'line',
        source: 'omt',
        'source-layer': 'waterway',
        minzoom: 8,
        paint: { 'line-color': water, 'line-width': ['interpolate', ['linear'], ['zoom'], 8, 0.6, 14, 2] },
      },
      {
        id: 'buildings',
        type: 'fill',
        source: 'omt',
        'source-layer': 'building',
        minzoom: 14,
        paint: { 'fill-color': dark ? '#2e3a4f' : '#cfd5cc', 'fill-outline-color': road },
      },
      {
        id: 'roads-minor',
        type: 'line',
        source: 'omt',
        'source-layer': 'transportation',
        minzoom: 12,
        filter: ['match', ['get', 'class'], ['minor', 'service', 'track', 'path'], true, false],
        paint: { 'line-color': road, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.3, 16, 1.2], 'line-dasharray': [3, 2] },
      },
      {
        id: 'roads-major',
        type: 'line',
        source: 'omt',
        'source-layer': 'transportation',
        minzoom: 7,
        filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'], true, false],
        paint: { 'line-color': road, 'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.4, 14, 2.2] },
      },
      {
        id: 'borders',
        type: 'line',
        source: 'omt',
        'source-layer': 'boundary',
        filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
        paint: { 'line-color': ink2, 'line-width': 0.8, 'line-dasharray': [4, 2, 1, 2], 'line-opacity': 0.6 },
      },
      {
        id: 'water-names',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'water_name',
        layout: { 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']], 'text-font': ['Noto Sans Italic'], 'text-size': 12 },
        paint: { 'text-color': dark ? '#8fa7c8' : '#3f5f80', 'text-halo-color': halo, 'text-halo-width': 1.2 },
      },
      {
        id: 'peaks',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'mountain_peak',
        minzoom: 9,
        layout: {
          'text-field': ['format', '▲ ', {}, ['coalesce', ['get', 'name:en'], ['get', 'name']], {}],
          'text-font': ['Noto Sans Regular'],
          'text-size': 11,
          'text-anchor': 'top',
          'text-offset': [0, 0.2],
        },
        paint: { 'text-color': ink2, 'text-halo-color': halo, 'text-halo-width': 1.2 },
      },
      {
        id: 'places',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'place',
        filter: ['match', ['get', 'class'], ['city', 'town', 'village', 'country'], true, false],
        layout: {
          'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']],
          'text-font': ['match', ['get', 'class'], 'country', ['literal', ['Noto Sans Bold']], ['literal', ['Noto Sans Regular']]],
          'text-size': ['match', ['get', 'class'], 'country', 12, 'city', 13, 11],
          'text-transform': 'none',
          'text-max-width': 8,
        },
        paint: { 'text-color': ink, 'text-halo-color': halo, 'text-halo-width': 1.4 },
      },
    ],
  };
}
