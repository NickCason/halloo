/** Places that answer: real spots famous for their echoes. (Filled from sourced research.) */
export interface Place {
  id: string;
  name: string;
  country: string;
  lat: number;
  lon: number;
  /** Ear height override (m above the ground) or absolute when onWater. */
  height?: number;
  onWater?: boolean;
  /** Which way to face first (compass degrees). */
  facing?: number;
  story: string;
  sources: { title: string; url: string }[];
  /** A built wonder modelled into the ground (its acoustics come from its geometry). */
  structure?: import('./engine/structures').Structure;
  /** Suggested call for this place. */
  call?: string;
  /** Echoes closer than this (m) still count: at a wonder you stand right beside it. */
  minRange?: number;
}

export const PLACES: Place[] = [
  {
    id: 'el-castillo',
    name: 'El Castillo, Chichén Itzá',
    country: 'Mexico',
    // you stand on the plaza, 10 m north of the foot of the north staircase
    lat: 20.68338,
    lon: -88.56865,
    height: 1.6,
    facing: 180,
    call: 'clap',
    minRange: 4,
    story: 'PROVISIONAL',
    sources: [],
    structure: {
      kind: 'stepPyramid',
      east: 0,
      north: -43.4,
      base: 55.3,
      terraces: 9,
      platformHeight: 24,
      top: 19.5,
      steps: 91,
      rise: 0.264,
      tread: 0.26,
      stairWidth: 8.5,
      templeSide: 13,
      templeHeight: 6,
      terraceFace: 72,
    },
  },
];
