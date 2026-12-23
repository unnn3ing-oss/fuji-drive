/** Where the sun stands over Lake Kawaguchi (NOAA's approximation). */
const LAT = 35.517,
  LON = 138.75;

/**
 * date: "YYYY-MM-DD"; minutes: after midnight, Japan time. Elevation and
 * azimuth (clockwise from north) are in degrees.
 */
export function sunAt(date: string, minutes: number) {
  const rad = Math.PI / 180;
  // Julian centuries from 2000 January 1, 12:00 UT.
  const ms = Date.parse(date + "T00:00:00Z") + (minutes - 540) * 60000,
    c = (ms / 86400000 + 2440587.5 - 2451545) / 36525;
  const L = (280.46646 + c * (36000.76983 + c * 0.0003032)) % 360,
    M = (357.52911 + c * (35999.05029 - 0.0001537 * c)) * rad,
    centre =
      Math.sin(M) * (1.914602 - c * (0.004817 + 0.000014 * c)) +
      Math.sin(2 * M) * (0.019993 - 0.000101 * c) +
      Math.sin(3 * M) * 0.000289,
    node = (125.04 - 1934.136 * c) * rad,
    lambda = (L + centre - 0.00569 - 0.00478 * Math.sin(node)) * rad,
    tilt = (23.439291 - 0.0130042 * c + 0.00256 * Math.cos(node)) * rad;
  const declination = Math.asin(Math.sin(tilt) * Math.sin(lambda));
  const y = Math.tan(tilt / 2) ** 2,
    e = 0.016708634 - c * 0.000042037,
    l = L * rad;
  // Equation of time, in minutes.
  const equation =
    (4 *
      (y * Math.sin(2 * l) -
        2 * e * Math.sin(M) +
        4 * e * y * Math.sin(M) * Math.cos(2 * l) -
        0.5 * y * y * Math.sin(4 * l) -
        1.25 * e * e * Math.sin(2 * M))) /
    rad;
  const solar = minutes + equation + 4 * LON - 540,
    hour = (solar / 4 - 180) * rad,
    lat = LAT * rad;
  const up =
    Math.sin(lat) * Math.sin(declination) +
    Math.cos(lat) * Math.cos(declination) * Math.cos(hour);
  const azimuth =
    Math.atan2(
      Math.sin(hour),
      Math.cos(hour) * Math.sin(lat) - Math.tan(declination) * Math.cos(lat),
    ) /
      rad +
    180;
  return { elevation: Math.asin(up) / rad, azimuth: (azimuth + 360) % 360 };
}
