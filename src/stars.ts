import * as T from "three/webgpu";

/** A scatter of stars for the night. Not a star chart. */
export function starLayer() {
  let seed = 4157;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const points: number[] = [];
  for (let i = 0; i < 1400; i++) {
    // Even over the sky above the hills.
    const y = 0.08 + random() * 0.92,
      turn = random() * Math.PI * 2,
      flat = Math.sqrt(1 - y * y);
    points.push(
      36000 * flat * Math.cos(turn),
      36000 * y,
      36000 * flat * Math.sin(turn),
    );
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(points, 3));
  const stars = new T.Points(
    geometry,
    new T.PointsMaterial({
      color: 0xaab4cc,
      sizeAttenuation: false,
      fog: false,
    }),
  );
  stars.frustumCulled = false;
  return stars;
}
