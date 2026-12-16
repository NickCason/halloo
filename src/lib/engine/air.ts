/**
 * Atmospheric absorption of sound, ISO 9613-1:1993, equations (3)-(5).
 *
 * Returns the attenuation coefficient in dB per metre for a pure tone of
 * frequency f (Hz) in air at temperature T (deg C), relative humidity RH (%)
 * and pressure p (kPa). This is what makes a distant echo sound dull: the
 * high frequencies are eaten by the air on the way out and back.
 */
export function airAbsorptionDbPerM(f: number, tempC = 20, rh = 50, pKpa = 101.325): number {
  const T = tempC + 273.15;
  const T0 = 293.15; // reference temperature
  const T01 = 273.16; // triple-point isotherm temperature
  const pr = 101.325;
  const pa = pKpa;
  // Molar concentration of water vapour, h (%), from relative humidity.
  const C = -6.8346 * Math.pow(T01 / T, 1.261) + 4.6151;
  const psat = Math.pow(10, C) * pr; // saturation vapour pressure, kPa
  const h = (rh * psat) / pa;
  // Relaxation frequencies of oxygen and nitrogen.
  const frO = (pa / pr) * (24 + (4.04e4 * h * (0.02 + h)) / (0.391 + h));
  const frN =
    (pa / pr) *
    Math.pow(T / T0, -0.5) *
    (9 + 280 * h * Math.exp(-4.17 * (Math.pow(T / T0, -1 / 3) - 1)));
  const f2 = f * f;
  const alpha =
    8.686 *
    f2 *
    (1.84e-11 * (pr / pa) * Math.sqrt(T / T0) +
      Math.pow(T / T0, -2.5) *
        (0.01275 * Math.exp(-2239.1 / T) / (frO + f2 / frO) +
          0.1068 * Math.exp(-3352 / T) / (frN + f2 / frN)));
  return alpha; // dB/m
}

/** Speed of sound in dry-ish air (m/s) at temperature T (deg C). */
export function speedOfSound(tempC = 20): number {
  return 331.3 * Math.sqrt(1 + tempC / 273.15);
}
