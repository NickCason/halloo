/**
 * Places that answer. "Known for their echo" are sourced (see each entry's sources, gathered and
 * checked for Halloo); "places to try" are simply dramatic ground; the wonder is modelled from
 * published dimensions. Coordinates are where you stand.
 */
import type { Structure } from './engine/structures';

export interface Place {
  id: string;
  name: string;
  country: string;
  group: 'known' | 'try' | 'wonder';
  lat: number;
  lon: number;
  /** Ear height (m above the ground, or above the water when onWater). */
  height?: number;
  onWater?: boolean;
  /** Which way to face first (compass degrees). */
  facing?: number;
  story: string;
  sources: { title: string; url: string }[];
  /** A built wonder modelled into the ground (its acoustics come from its geometry). */
  structure?: Structure;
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
    group: 'wonder',
    // on the plaza, 6 m in front of the foot of the north staircase ("a few meters in front", Lubman 1998);
    // the pyramid's centre is OpenStreetMap's Templo de Kukulkán (relation 3370923)
    lat: 20.68335,
    lon: -88.56864,
    height: 1.6,
    facing: 180,
    call: 'clap',
    minRange: 3,
    story:
      'Clap a few metres in front of the north staircase and the steps answer with a chirp that falls in pitch, often likened to the call of the quetzal. Each of the 91 steps (26.4 cm high and 26.2 cm deep, as measured by David Lubman) sends the clap back a little later than the one below it, and the gaps between those answers widen as the steps climb, so the pitch falls: F. A. Bilsen put the perceived pitch as falling from 796 to 471 Hz over 177 ms. Halloo builds the pyramid from these published dimensions; the width of the stair is an estimate.',
    sources: [
      { title: 'Lubman (1998), Archaeological acoustic study of chirped echo from the Mayan pyramid at Chichen Itza, Acoustical Society of America', url: 'https://acoustics.org/pressroom/httpdocs/136th/lubman.htm' },
      { title: 'Lubman, Acoustical solutions to archaeological mysteries at Chichen Itza', url: 'https://acoustics.org/pressroom/httpdocs/160th/lubman.html' },
      { title: 'El Castillo, Chichén Itzá (Wikipedia), including Bilsen’s repetition-pitch figures', url: 'https://en.wikipedia.org/wiki/El_Castillo,_Chichen_Itza' },
      { title: 'Declercq, Degrieck, Briers and Leroy (2004), J. Acoust. Soc. Am. 116, 3328–3335', url: 'https://www.researchgate.net/publication/8072114_A_theoretical_study_of_special_acoustic_effects_caused_by_the_staircase_of_the_EI_Castillo_pyramid_at_the_Maya_ruins_of_Chichen-Itza_in_Mexico' },
      { title: 'Templo de Kukulkán (OpenStreetMap)', url: 'https://www.openstreetmap.org/relation/3370923' },
    ],
    structure: {
      kind: 'stepPyramid',
      east: 0,
      north: -39.6,
      base: 55.3,
      terraces: 9,
      platformHeight: 24.02,
      top: 19.5,
      steps: 91,
      rise: 0.264,
      tread: 0.262,
      stairWidth: 8.5,
      templeSide: 13,
      templeHeight: 6,
      terraceFace: 72,
    },
  },
  {"id": "koenigssee", "name": "Königssee", "country": "Germany", "lat": 47.56906, "lon": 12.98285, "height": 1.5, "onWater": true, "call": "alphorn", "story": "Tour boats on the Königssee stop about halfway to St. Bartholomä so the boat driver can play a short tune on a trumpet or flugelhorn at the steep rock walls. The tune comes back once, sometimes twice, depending on the weather. Before black powder was banned on board, a shot fired from the boat was said to return up to seven times.", "sources": [{"title": "Königssee (German Wikipedia)", "url": "https://de.wikipedia.org/wiki/K%C3%B6nigssee"}, {"title": "Königssee – Bayerische Seenschifffahrt (operator)", "url": "https://www.seenschifffahrt.de/de/koenigssee/"}, {"title": "Königssee (German Wikivoyage)", "url": "https://de.wikivoyage.org/wiki/K%C3%B6nigssee"}, {"title": "Echowand Königssee – ADAC Maps", "url": "https://maps.adac.de/poi/echowand-koenigssee-schoenau-am-koenigssee"}, {"title": "OpenStreetMap node 274077307 'Echo vom Königssee'", "url": "https://www.openstreetmap.org/node/274077307"}, {"title": "Wenn der Berg zurück ruft – alpinwelt 3/2025 (DAV Sektion München & Oberland)", "url": "https://www.alpenverein-muenchen-oberland.de/alpinwelt/archiv/alpinwelt-3-2025-bergmagazin-alpenverein-muenchen-oberland/wenn-der-berg-zurueck-ruft-schwerpunkt-musik"}], "group": "known"},
  {"id": "lorelei", "name": "The Lorelei", "country": "Germany", "lat": 50.1394, "lon": 7.7256, "height": 1.5, "onWater": true, "call": "hoo", "story": "The Lorelei is a 132 m slate cliff on the right bank of the Rhine, at one of the river's narrowest points. Travellers have noted its echo since about the 16th century; in 1801 Clemens Brentano wrote that passing boatmen called out to the rock to enjoy its many-fold echo.", "sources": [{"title": "Lorelei (English Wikipedia)", "url": "https://en.wikipedia.org/wiki/Lorelei"}, {"title": "Zur Loreley-Sage – regionalgeschichte.net (Katrin Kober)", "url": "https://regionalgeschichte.net/mittelrhein/bornich/einzelaspekte/die-sage-von-der-loreley.html?L=1"}, {"title": "Lorelei texts collected by D. L. Ashliman (University of Pittsburgh)", "url": "https://sites.pitt.edu/~dash/lorelei.html"}, {"title": "OpenStreetMap node 3594972102 'Loreley' (peak)", "url": "https://www.openstreetmap.org/node/3594972102"}], "group": "known"},
  {"id": "echo-point-katoomba", "name": "Echo Point, Katoomba", "country": "Australia", "lat": -33.73272, "lon": 150.31202, "call": "hoo", "story": "The main lookout over the Jamison Valley, the Three Sisters and Mount Solitary. Whether it really has an echo has been argued for about a century: a 1934 local paper said to face west, give a long, loud cooee and wait two minutes for a faint reply from beyond Narrow Neck, which would mean cliffs some 20 km away. See what answers within 6 km.", "sources": [{"title": "Echo Point (lookout) – English Wikipedia", "url": "https://en.wikipedia.org/wiki/Echo_Point_(lookout)"}, {"title": "Searching for Echoes in the Blue Mountains – Blue Mountains Local Studies blog (John Merriman, 8 Aug 2018)", "url": "https://bmlocalstudies.blogspot.com/2018/08"}, {"title": "OpenStreetMap node 20973765 'Echo Point Lookout'", "url": "https://www.openstreetmap.org/node/20973765"}], "group": "known"},
  {"id": "echo-point-munnar", "name": "Echo Point, Munnar", "country": "India", "lat": 10.12075, "lon": 77.15174, "call": "hoo", "story": "A stop on the road from Munnar to Top Station, on the backwaters of the Mattupetty Dam reservoir in the Western Ghats tea hills. Visitors call out from the lake embankment and listen for the surrounding hills to answer.", "sources": [{"title": "Echo Point, Munnar – Kerala Tourism (official)", "url": "https://www.keralatourism.org/destination/echo-point-munnar/17"}, {"title": "Echo Point, Munnar – Kerala Tourism Munnar page", "url": "https://keralatourism.org/munnar/echo-point-munnar.php"}, {"title": "Echo Point – trawell.in", "url": "https://trawell.in/kerala/munnar/echo-point"}, {"title": "OpenStreetMap node 4528545689 'Echo point'", "url": "https://www.openstreetmap.org/node/4528545689"}], "group": "known"},
  {"id": "eagles-nest-killarney", "name": "The Eagle's Nest, Killarney", "country": "Ireland", "lat": 51.98936, "lon": -9.56814, "height": 1.5, "onWater": true, "call": "crack", "story": "Boats between Killarney's Upper Lake and the lower lakes pass a rocky hill called the Eagle's Nest. Eighteenth- and nineteenth-century visitors fired small cannon or played a bugle there and described the echoes rolling back like thunder. The boat's exact stopping place is not recorded; this spot is an estimate.", "sources": [{"title": "Upper Lake, Killarney – The Scenery and Antiquities of Ireland (Coyne & Willis, c.1841), Library Ireland", "url": "https://libraryireland.com/SceneryIreland/II-11.php"}, {"title": "A Tour in Ireland (Arthur Young, 1776-78) – CELT, University College Cork", "url": "https://celt.ucc.ie/published/E780001-001/text031.html"}, {"title": "OpenStreetMap node 9271873001 'Eagles Nest'", "url": "https://www.openstreetmap.org/node/9271873001"}], "group": "known"},
  {"id": "echo-park", "name": "Echo Park, Dinosaur National Monument", "country": "United States", "group": "known", "lat": 40.52056, "lon": -108.99038, "call": "hoo", "story": "Echo Park is the meeting of the Green and Yampa Rivers, overlooked by the sandstone wall of Steamboat Rock. When John Wesley Powell's river expedition rested here in 1869, the National Park Service says, they listened to their voices bouncing off the rock.", "sources": [{"title": "Harpers Corner Trail Stop 5 – NPS", "url": "https://www.nps.gov/places/harpers-corner-trail-stop-5.htm"}, {"title": "Echo Park – NPS", "url": "https://www.nps.gov/places/echo-park.htm"}, {"title": "OpenStreetMap node 12492892439 'Echo Park Boat Launch'", "url": "https://www.openstreetmap.org/node/12492892439"}]},
  {"id": "glacier-point", "name": "Glacier Point, Yosemite", "country": "United States", "group": "try", "lat": 37.73067, "lon": -119.57367, "call": "hoo", "story": "A viewpoint on the rim of Yosemite Valley, looking across the valley to Half Dome. The granite walls opposite are a kilometre or more away, so their answers take ten seconds and more.", "sources": [{"title": "Glacier Point (OpenStreetMap)", "url": "https://www.openstreetmap.org/?mlat=37.73067&mlon=-119.57367#map=15/37.73067/-119.57367"}]},
  {"id": "lauterbrunnen", "name": "Lauterbrunnen", "country": "Switzerland", "group": "try", "lat": 46.5939, "lon": 7.9078, "call": "alphorn", "story": "A village on the floor of a deep glacial valley in the Bernese Oberland, between near-vertical rock walls; Staubbach Falls drops from the western cliff.", "sources": [{"title": "Lauterbrunnen (Wikipedia)", "url": "https://en.wikipedia.org/wiki/Lauterbrunnen"}]},
  {"id": "mather-point", "name": "Mather Point, Grand Canyon", "country": "United States", "group": "try", "lat": 36.06165, "lon": -112.10795, "call": "hoo", "story": "A viewpoint on the South Rim of the Grand Canyon. The far side is many kilometres off; the buttes and temples within the canyon are what answer.", "sources": [{"title": "Mather Point (OpenStreetMap)", "url": "https://www.openstreetmap.org/?mlat=36.06165&mlon=-112.10795#map=15/36.06165/-112.10795"}]},
  {"id": "milford-sound", "name": "Milford Sound", "country": "New Zealand", "group": "try", "lat": -44.61902, "lon": 167.86876, "height": 1.5, "onWater": true, "call": "whistle", "story": "A fjord in Fiordland whose walls rise straight from the water. You stand on a boat in the middle of the sound.", "sources": [{"title": "Milford Sound (Wikipedia)", "url": "https://en.wikipedia.org/wiki/Milford_Sound"}]},
  {"id": "geirangerfjord", "name": "Geirangerfjord", "country": "Norway", "group": "try", "lat": 62.10314, "lon": 7.09886, "height": 1.5, "onWater": true, "call": "alphorn", "story": "A narrow fjord in western Norway between steep mountainsides. You stand on a boat on the water.", "sources": [{"title": "Geirangerfjord (Wikipedia)", "url": "https://en.wikipedia.org/wiki/Geirangerfjord"}]},
  {"id": "fifth-avenue", "name": "Fifth Avenue at 34th Street", "country": "United States", "group": "try", "lat": 40.74845, "lon": -73.98451, "call": "clap", "story": "Beside the Empire State Building in Manhattan: a canyon of facades. Every building that faces you answers, close and fast.", "sources": [{"title": "Empire State Building (Wikipedia)", "url": "https://en.wikipedia.org/wiki/Empire_State_Building"}]},
  {"id": "observation-point-zion", "name": "Observation Point, Zion", "country": "United States", "group": "try", "lat": 37.2795, "lon": -112.9408, "call": "hoo", "story": "High on the rim of Zion Canyon, looking down the canyon between sandstone walls.", "sources": [{"title": "Zion National Park (Wikipedia)", "url": "https://en.wikipedia.org/wiki/Zion_National_Park"}]},
];
