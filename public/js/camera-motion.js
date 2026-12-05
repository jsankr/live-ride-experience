// The camera's turn and nod from the phone gyro, for the wrong-side tracker: the picture
// slides sideways whenever the handlebar sways or steers, and up and down over every bump,
// and the tracker takes that out before it predicts where a vehicle will be or measures its
// road contact.
//
//   yaw   = the gyro rate about the vertical (gravity), integrated
//   pitch = the rate about the camera's sideways axis (horizontal, across the picture),
//           integrated: the rear camera looks out of the back of the phone (-z), so that axis
//           is gravity × (0, 0, -1), whatever way the phone is mounted
// Signs differ between browsers and mounts; the tracker learns them from the picture itself.
//
//   pushImu(tMs, acc {x,y,z} m/s² incl. gravity, gyro {x,y,z} deg/s)
//   angles() -> { yawDeg, pitchDeg } (any zero), or {} until the gyro has reported
export function createCameraMotion() {
  let g = null, lastT = null, yaw = 0, pitch = 0, live = false;
  function pushImu(tMs, acc, gyro) {
    if (!acc || !gyro || ![acc.x, acc.y, acc.z, gyro.x, gyro.y, gyro.z].every(Number.isFinite)) return;
    g = g ? { x: g.x + 0.03 * (acc.x - g.x), y: g.y + 0.03 * (acc.y - g.y), z: g.z + 0.03 * (acc.z - g.z) } : { ...acc };
    const n = Math.hypot(g.x, g.y, g.z);
    const dt = lastT == null ? 0 : (tMs - lastT) / 1000;
    lastT = tMs;
    if (n < 5 || !(dt > 0 && dt < 0.5)) return;
    const ux = g.x / n, uy = g.y / n, uz = g.z / n;
    yaw += (gyro.x * ux + gyro.y * uy + gyro.z * uz) * dt;
    // sideways axis: gravity × (0,0,-1) = (-uy, ux, 0); undefined when the camera looks straight down
    const s = Math.hypot(uy, ux);
    if (s > 0.3) pitch += ((-uy * gyro.x + ux * gyro.y) / s) * dt;
    live = true;
  }
  return { pushImu, angles: () => (live ? { yawDeg: yaw, pitchDeg: pitch } : {}) };
}
