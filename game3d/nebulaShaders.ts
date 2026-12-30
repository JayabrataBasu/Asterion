/** P6: the large nebulae of the sky bake (FS_SKY_BAKE): pillars of creation, emission clouds with filaments, supernova
 *  remnant shells, planetary nebula rings, reflection nebulae and dark clouds silhouetted against a glowing backdrop.
 *  Laid in a plane facing uNebC (p = tangent coordinates / size, 1 at the edge). `nebula` returns the light; occ is how much
 *  of the stars behind it shows; feat the knot (> 0) or lit rim (< 0) that picks the character class. Drawn once per system. */
export const NEBULA_GLSL = `
uniform vec4 uNeb;    // x type, y size, z aspect
uniform vec3 uNebC, uNebU, uNebA, uNebB, uNebD;   // centre, up, the palette's three colours
uniform vec4 uNebL;   // xy toward the lighting stars, zw noise offsets
#ifndef NEB_TY
#define NEB_TY int(uNeb.x + 0.5)
#endif
/** Three octaves, not fbm3's five: the nebulae call it dozens of times, and compile time grows with every copy. */
float fb(vec2 p, float z){ vec3 q = vec3(p, z + uNebL.z); float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * vn3(q); q = q * 2.07 + 3.7; a *= 0.5; } return s / 0.875; }
float rdg(float n){ float r = 1.0 - abs(n * 2.0 - 1.0); return r * r; }
vec2 warp(vec2 p, float k){ return p + k * vec2(fb(p * 1.3, 3.1) - 0.5, fb(p * 1.3 + 5.2, 7.7) - 0.5); }
/** An embedded star: a hot core, a halo, a glow, and the knot it marks. */
vec3 nebStar(vec2 p, vec2 s, float k, out float kn){
  vec2 q = p - s; float r2 = dot(q, q), r = sqrt(r2);
  kn = exp(-r2 / 0.0016) * k;
  float sp = exp(-abs(q.y) / 0.010 - abs(q.x) / 0.24) + exp(-abs(q.x) / 0.010 - abs(q.y) / 0.24);   // diffraction cross
  return mix(vec3(1.0), uNebB, 0.35) * k * (exp(-r2 / 0.0012) * 3.0 + exp(-r / 0.04) * 0.5 + exp(-r / 0.22) * 0.10 + sp * 0.9);
}
float pillarD(vec2 p){
  vec2 nl = uNebL.xy, P = vec2(-nl.y, nl.x);
  float dens = 0.0;
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    float h1 = hash13(vec3(fk * 3.7, uNebL.z, 1.0)), h2 = hash13(vec3(fk * 5.1, uNebL.w, 4.0)), h3 = hash13(vec3(fk * 2.3, uNebL.z, 9.0));
    vec2 q = p + nl * 1.0 - P * ((fk - 1.0) * 0.42 + (h1 - 0.5) * 0.18);   // from this column's base
    float t = dot(q, nl), s = dot(q, P);
    float len = 0.55 + 0.9 * h2 - 0.15 * abs(fk - 1.0) * 0.0;
    float w = (0.10 + 0.07 * h3) * (1.0 + 1.5 * (1.0 - smoothstep(0.0, 1.1, t)));
    float edge = 0.14 * (fb(p * 4.0, 2.0) - 0.5), tip = 0.2 * (fb(p * 5.5, 5.0) - 0.5);
    float c = smoothstep(w, w * 0.9, abs(s) + edge) * smoothstep(len, len - 0.035, t + tip);
    dens = max(dens, c);
  }
  float wall = smoothstep(0.55, 0.15, dot(p + nl * 1.0, nl) + 0.5 * (fb(p * 2.0, 3.0) - 0.5));
  return max(dens, wall);
}
float darkD(vec2 p){
  vec2 w = warp(p, 0.5);
  float f = fb(w * 1.1, 3.0) + 0.55 * smoothstep(0.1, -0.9, p.y);
  float mass = smoothstep(0.62, 0.66, f);
  vec2 a = vec2(0.10, -1.0), b = vec2(0.26, -0.12), ab = b - a;
  float h = clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0);
  float neck = smoothstep(0.17, 0.12, length(p - a - ab * h) + 0.07 * (fb(p * 5.0, 8.0) - 0.5));
  float head = smoothstep(0.23, 0.18, length((p - b - vec2(0.03, 0.02)) * vec2(1.0, 1.25)) + 0.1 * (fb(p * 6.0, 9.0) - 0.5));
  float bok = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    vec2 c = (vec2(hash13(vec3(fi, uNebL.z, 2.0)), hash13(vec3(fi, uNebL.w, 3.0))) - 0.5) * 1.6;
    bok = max(bok, smoothstep(0.1, 0.06, length(c - p) + 0.05 * (fb(p * 7.0, 6.0) - 0.5)) * step(0.5, hash13(vec3(fi, 7.0, uNebL.z))));
  }
  return max(max(mass, neck), max(head, bok));
}
vec3 nebula(vec3 d, out float occ, out float feat){
  occ = 1.0; feat = 0.0;
  float cz = dot(d, uNebC);
  if (cz < 0.15) return vec3(0.0);
  vec3 V = normalize(cross(uNebU, uNebC)), U = cross(uNebC, V);
  vec2 p = vec2(dot(d, V), dot(d, U)) / cz / uNeb.y;
  vec2 q0 = p / vec2(1.0, uNeb.z);
  float m = smoothstep(1.0, 0.5, length(q0) + 0.4 * (fb(p * 1.6, 5.0) - 0.5));
  int ty = NEB_TY;
  if (ty == 6) m = smoothstep(1.3, 1.0, length(q0) + 0.2 * (fb(p * 1.6, 5.0) - 0.5));
  if (m <= 0.0) return vec3(0.0);
  vec2 nl = uNebL.xy;
  vec3 res = vec3(0.0); float kn = 0.0, rimv = 0.0, k1;
  if (ty == 0) {            // pillars: dark columns, thin hot rims on the lit side, a warm glowing backdrop with filaments
    vec2 pw = warp(p, 0.18);
    float D = pillarD(pw) * m, Dl = pillarD(pw + nl * 0.016) * m, Dg = pillarD(pw + nl * 0.07) * m;
    float bg = (0.30 + 0.70 * smoothstep(0.15, 0.75, fb(pw * 1.3, 2.0))) * (0.40 + 0.9 * smoothstep(-0.6, 0.9, dot(p, nl)));
    vec3 warm = mix(vec3(1.0, 0.50, 0.12), uNebA, 0.35), cool = mix(vec3(0.55, 0.9, 0.5), uNebD, 0.4);
    vec3 bc = mix(warm, cool, 0.35 * smoothstep(0.45, 0.7, fb(pw * 0.8, 9.0))) * 1.3;
    float rim = clamp((D - Dl) * 3.0, 0.0, 1.0), halo = clamp(D - Dg, 0.0, 1.0);
    float fine = pow(rdg(fb(pw * 5.0, 6.0)), 3.0);
    res = bc * (bg + fine * bg * 0.9) * m * (1.0 - D) + vec3(1.0, 0.82, 0.55) * rim * 3.4 + warm * halo * 0.8 * (1.0 - D);
    res += uNebA * D * 0.04 * (0.3 + rdg(fb(pw * 6.0, 4.0)));
    res += nebStar(p, nl * 0.95, 1.0, k1) * m; kn += k1;
    rimv = rim; occ = 1.0 - 0.95 * D;
  } else if (ty == 1) {     // emission cloud: warped hydrogen, oxygen and sulphur fields, filaments, lanes, young stars
    vec2 pw = warp(warp(p, 0.5), 0.35);
    float dens = smoothstep(0.22, 0.65, fb(pw * 1.2, 1.0)) * m;
    float Hh = smoothstep(0.30, 0.75, fb(pw * 0.9 + 3.0, 2.0)), Oo = smoothstep(0.35, 0.80, fb(pw * 1.1 + 9.0, 3.0)), Ss = smoothstep(0.45, 0.85, fb(pw * 1.7, 4.0));
    vec3 col = uNebA * pow(Hh, 1.3) + uNebB * pow(Oo, 1.5) * 0.8 + uNebD * Ss * 0.7;
    float fil = pow(rdg(fb(pw * 4.0, 5.0)), 3.5);
    float lane = smoothstep(0.52, 0.55, fb(pw * 1.0 + 4.0, 6.0));
    float head = smoothstep(0.62, 0.86, fb(pw * 0.9 + 1.0, 1.0)) * dens;   // the luminous star-forming head
    float edge = lane * (1.0 - lane) * 4.0; edge *= edge;
    res = col * dens * (1.4 + 4.0 * fil) * (1.0 - 0.95 * lane) + mix(uNebA, uNebD, 0.5) * edge * dens * 1.3 + mix(uNebD, vec3(1.0), 0.6) * head * head * 1.6;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      vec2 c = floor(p * 2.2) + vec2(float(i), float(j));
      float hs = hash13(vec3(c, uNebL.w));
      if (hs > 0.80) {
        vec2 sp = (c + 0.2 + 0.6 * vec2(hash13(vec3(c, 1.3)), hash13(vec3(c, 2.9)))) / 2.2;
        res += nebStar(p, sp, (0.5 + dens) * (0.5 + hs - 0.8) * 2.0 * m, k1); kn += k1;
      }
    }
    rimv = edge * dens * (1.0 - lane); occ = 1.0 - 0.8 * lane * dens;
  } else if (ty == 2) {     // supernova remnant: a broken shell of filaments, red outside and blue-green within
    vec2 qw = warp(q0, 0.25);
    float r = length(qw), R = 0.62;
    float shell = exp(-pow((r - R) / 0.075, 2.0)), edgeb = exp(-pow((r - R - 0.05) / 0.016, 2.0));
    float fil = pow(rdg(fb(qw * 4.5, 1.0)), 3.5), fil2 = pow(rdg(fb(qw * 9.0 + 5.0, 2.0)), 4.0);
    float a = atan(qw.y, qw.x);
    float arc = smoothstep(0.30, 0.65, fbm3(vec3(cos(a), sin(a), 0.0) * 1.5 + uNebL.z));
    float body = shell * (0.22 + 0.95 * fil + 0.55 * fil2) * (0.3 + 0.7 * arc);
    vec3 col = mix(uNebB, uNebA, smoothstep(R - 0.12, R + 0.14, r));
    col = mix(col, uNebD, smoothstep(0.55, 0.8, fb(qw * 2.0, 5.0)) * 0.6);
    res = col * body * 2.8 * m + uNebB * 0.12 * smoothstep(R, 0.0, r) * fb(qw * 2.0, 6.0) * m;
    res += uNebA * exp(-pow((r - R - 0.22) / 0.2, 2.0)) * fil2 * 0.7 * m + mix(uNebA, vec3(1.0), 0.4) * edgeb * (0.3 + fil + fil2) * 1.4 * m * (0.3 + 0.7 * arc);
    float ks = smoothstep(0.66, 0.88, fb(qw * 7.0, 8.0)) * shell * m;
    res += vec3(1.0, 0.9, 0.8) * ks * 0.9; kn += ks;
    res += nebStar(p, vec2(0.0), 0.35, k1) * m; kn += k1;
    rimv = body * fil * m; occ = 1.0 - 0.3 * shell * fil * m;
  } else if (ty == 3) {     // planetary nebula: a bright ring, blue-green inside, red halo, radial knots, a white dwarf
    vec2 qw = warp(q0, 0.12);
    float r = length(qw), R = 0.4;
    float a = atan(qw.y, qw.x);
    float rad = rdg(fbm3(vec3(cos(a), sin(a), 0.0) * 4.0 + vec3(0.0, 0.0, r * 1.5) + uNebL.z));
    float ring = exp(-pow((r - R) / 0.06, 2.0)) * (0.4 + 0.8 * rad);
    float inner = smoothstep(R, 0.0, r) * (0.35 + 0.35 * fb(qw * 3.0, 2.0));
    float halo = exp(-pow((r - R * 1.55) / 0.13, 2.0)) * (0.2 + 0.8 * fb(qw * 3.0, 4.0)) * 0.6;
    float tails = pow(rad, 2.0) * exp(-pow((r - R * 1.15) / 0.17, 2.0));
    res = (mix(uNebD, uNebA, 0.7) * ring * 1.1 + uNebB * inner * 0.9 + uNebA * halo + mix(uNebA, vec3(1.0), 0.4) * tails * 0.7) * m;
    res += nebStar(p, vec2(0.0), 1.1, k1) * m; kn += k1;
    rimv = ring * rad * m; occ = 1.0 - 0.2 * ring * m;
  } else if (ty == 4) {     // reflection nebula: blue light scattered round bright stars, wisps and dark dust
    vec2 pw = warp(p, 0.35), s0 = nl * 0.35;
    float r = length(pw - s0);
    float halo = exp(-r / 0.38);
    float n = smoothstep(0.30, 0.70, fb(pw * 1.5, 1.0));
    float wisp = pow(rdg(fb(pw * 3.2, 3.0)), 2.0);
    vec3 col = mix(uNebA, vec3(1.0), exp(-r / 0.12));
    float lane = smoothstep(0.55, 0.65, fb(pw * 1.4 + 3.0, 2.0)) * m;
    res = col * 0.7 * (halo * (0.45 + 0.95 * n) + wisp * halo * 1.1 + 0.18 * n * m) * m * (1.0 - 0.85 * lane);
    res += uNebB * lane * (1.0 - lane) * 2.5 * halo * 0.3;
    res += nebStar(p, s0, 1.3, k1); kn += k1;
    res += nebStar(p, s0 + vec2(-0.5, -0.25) * nl.yx, 0.5, k1); kn += k1;
    rimv = wisp * halo * m; occ = 1.0 - 0.7 * lane;
  } else if (ty == 6) {     // the Hand of God (MSH 15-52): a pulsar, an X-ray jet to the wrist, three fingers of threads, a radio cloud behind
    vec2 ax = nl, pp = vec2(-nl.y, nl.x);
    vec2 pw = warp(p, 0.10) + ax * 0.62;           // pw: the pulsar at the origin, the fingers up the axis
    float u = dot(pw, ax), v = dot(pw, pp);
    float jetL = 0.46;
    // radio / hydrogen supernova-remnant cloud at the top, with a gold spiderweb lattice in its breaks
    float cloud = smoothstep(0.30, 0.72, fb(pw * 1.1 + 4.0, 2.0)) * smoothstep(0.25, 1.0, u) * m;
    float lat = pow(rdg(fb(pw * 5.0, 3.0)), 3.0) + pow(rdg(fb(pw * 5.0 + 9.0, 4.0)), 3.0);
    vec3 radio = vec3(1.0, 0.20, 0.14) * cloud * (0.55 + 0.5 * fb(pw * 3.0, 6.0));
    res = radio * 0.9 + vec3(1.0, 0.72, 0.2) * lat * smoothstep(0.1, 0.9, u) * (1.0 - cloud * 0.6) * m * 0.4;
    // the jet: pulsar to wrist, bright, narrow, knotted
    float jw = 0.022 * (1.0 + u * 0.8), jet = exp(-pow(v / jw, 2.0)) * smoothstep(-0.02, 0.03, u) * smoothstep(jetL + 0.04, jetL - 0.06, u);
    jet *= 0.6 + 0.7 * pow(rdg(fb(vec2(u * 9.0, 0.0), 5.0)), 2.0);
    res += mix(uNebA, vec3(1.0), 0.45) * jet * 2.6 + uNebA * exp(-pow(v / 0.09, 2.0)) * smoothstep(jetL, 0.0, u) * smoothstep(-0.05, 0.05, u) * 0.18;
    // three fingers fanning from the wrist, curving, each a bundle of field-aligned threads
    vec2 w = vec2(u - jetL, v);
    float rho = length(w), ang = atan(w.y, max(w.x, 0.0001));
    float fing = 0.0, thr = 0.0;
    for (int k = 0; k < 3; k++) {
      float fk = float(k) - 1.0;
      float th = fk * 0.42 + 0.35 * rho * rho * fk + 0.06 * (fb(vec2(rho * 3.0, fk), 7.0) - 0.5);
      float wd = 0.10 + 0.10 * rho;
      float f = exp(-pow((ang - th) / wd, 2.0)) * smoothstep(0.0, 0.12, rho) * smoothstep(0.98 - 0.12 * abs(fk), 0.55, rho);
      float t = rdg(fb(vec2((ang - th) * 22.0, rho * 1.6), 8.0 + fk));   // threads along the finger
      fing = max(fing, f); thr = max(thr, f * (0.35 + 0.9 * pow(t, 1.5)));
    }
    fing *= step(0.0, w.x + 0.12);
    vec3 xin = mix(uNebA, vec3(1.0), 0.35), xout = mix(uNebB, uNebD, smoothstep(0.3, 0.9, rho));
    vec3 fc = mix(xin, xout, smoothstep(0.05, 0.6, rho));
    fc = mix(fc, vec3(0.62, 0.30, 0.95), cloud * 0.4 * smoothstep(0.5, 0.9, rho));   // hazy purple where the fingers overlap the red radio cloud
    res += fc * thr * 3.0 * m + fc * fing * 0.45 * m;
    res += nebStar(p, -ax * 0.62 * 1.0, 1.2, k1) * m; kn += k1;   // the pulsar
    rimv = jet * 0.5 + thr * 0.3; occ = 1.0;
  } else {                  // dark cloud: a glowing backdrop of ionised hydrogen, with opaque silhouettes lit along their edges
    vec2 pw = warp(p, 0.3);
    float bg = (0.30 + 0.65 * smoothstep(0.25, 0.80, fb(pw * 0.9, 1.0))) * smoothstep(1.0, 0.1, length(q0));
    float fil = pow(rdg(fb(pw * 2.6, 4.0)), 2.0);
    vec3 col = mix(uNebA, uNebB, smoothstep(0.35, 0.7, fb(pw * 1.1 + 2.0, 6.0)));
    col = mix(col, uNebD, 0.25 * smoothstep(0.5, 0.8, fb(pw * 1.8, 7.0)));
    float D = darkD(p) * m, Dl = darkD(p + nl * 0.04) * m;
    float rim = clamp(D - Dl, 0.0, 1.0);
    float glow = clamp(D - darkD(p + nl * 0.12) * m, 0.0, 1.0);
    res = col * (bg * 1.6 + fil * bg * 0.9) * m * (1.0 - D) + mix(uNebA, vec3(1.0, 0.85, 0.8), 0.25) * (rim * 1.5 + glow * 0.6);
    res += nebStar(p, vec2(-nl.x, -nl.y) * 0.8, 0.8, k1); kn += k1;
    rimv = rim; occ = 1.0 - 0.97 * D;
  }
  feat = clamp(kn, 0.0, 1.0) - clamp(rimv * 2.0, 0.0, 1.0);
  return res;
}
`;
