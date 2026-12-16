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
}

export const PLACES: Place[] = [];
