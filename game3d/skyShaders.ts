/** P9: the system's backdrop beyond its nebula (FS_SKY_BAKE, drawn once per system into the sky cube map): a field of
 *  distant galaxies, a few resolved ones, a Milky Way with dark dust rifts and a bright core, star clusters, a haze, and
 *  rarely one huge feature: a gas giant (with a ringed variant that throws its ring's shadow on itself), a red giant, a white
 *  dwarf or a black hole whose lens bends the sky behind it. All analytic, a few noise calls a pixel; light only (the
 *  resolve turns it into backdrop colour and light glyphs), so ships and the target stay the brightest. */
import { MAX_BIG, MAX_CLU } from './skyField';

export const GAL_LOOP = 54 + MAX_BIG;
export const SKY_GLSL = `
uniform int uCluN;      // MAX_CLU: likewise
uniform int uGalLoop;   // 54 + MAX_BIG (a uniform, so that the loop stays a loop and does not compile 58 times)
uniform vec4 uSkyM;   // x mood, y the Milky Way's strength, z the core's glow, w the far galaxies' density
uniform vec4 uSkyS;   // x the stars' number, y nebula clouds, z the sky's light, w haze
uniform vec3 uGalN, uGalC, uHaze, uHazeAx;
uniform vec4 uBigA[${MAX_BIG}], uBigB[${MAX_BIG}];   // direction + size | angle, ratio, kind, seed
uniform vec3 uBigC[${MAX_BIG}];
uniform vec4 uCluA[${MAX_CLU}], uCluB[${MAX_CLU}];    // direction + size | colour + kind
uniform vec4 uFeat;   // x kind (0 none, 1 giant, 2 ringed, 3 red giant, 4 white dwarf, 5 black hole), y tan(radius), z tilt, w seed
uniform vec3 uFeatD, uFeatL, uFeatA, uFeatB;   // direction, light (in its view frame), two colours
#define GAL_N uGalN
#define GAL_C uGalC
#ifndef SKY_FT
#define SKY_FT int(uFeat.x + 0.5)
#endif
vec2 tanXY(vec3 d, vec3 c, out float cz){
  cz = dot(d, c);
  vec3 t1 = normalize(cross(c, abs(c.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0))), t2 = cross(c, t1);
  return vec2(dot(d, t1), dot(d, t2)) / max(cz, 0.05);
}
/** A galaxy of angular radius R at c: tilt ang, flattening ratio, kind 0 elliptical, 1 spiral (any tilt, 2 as thin), 3 ring. */
vec3 galaxy(vec3 d, vec3 c, float R, float ang, float ratio, int kind, vec3 tint, float sd, float detail, out float knot){
  knot = 0.0;
  float cz; vec2 p = tanXY(d, c, cz) / R;
  if (cz < 0.3 || dot(p, p) > 12.0) return vec3(0.0);
  float ca = cos(ang), sa = sin(ang);
  p = vec2(ca * p.x + sa * p.y, -sa * p.x + ca * p.y); p.y /= ratio;
  float r = length(p), th = atan(p.y, p.x), cut = smoothstep(2.6, 1.4, r);
  vec3 warm = vec3(1.0, 0.85, 0.6);
  if (kind == 0) return mix(tint, warm, exp(-r * 2.5)) * (exp(-3.4 * sqrt(r)) * 1.3) * cut;
  if (kind == 3) {
    float rr = exp(-pow((r - 0.55) / 0.14, 2.0)) * (0.6 + 0.4 * sin(th * 7.0 + sd) + 0.3 * sin(th * 13.0 - sd * 2.0)), nuc = exp(-r * r * 45.0);
    knot = nuc * 0.6 * detail;
    return (tint * rr * 0.9 + mix(tint, warm, 0.7) * nuc * 1.4 + tint * exp(-r * 2.0) * 0.12) * cut;
  }
  float bulge = exp(-r * r * 18.0), disc = exp(-r * 2.7);
  float n = detail > 0.5 ? 0.5 + 0.22 * sin(p.x * 7.0 + sd) * sin(p.y * 8.0 + sd * 1.7) + 0.2 * sin(p.x * 17.0 - p.y * 13.0 + sd * 3.1) * sin(p.y * 15.0 + p.x * 9.0 + sd) : 0.5;
  float arms = 0.55 + 0.45 * cos(2.0 * (th + 3.6 * log(r + 0.12)) + sd), clump = 0.7 + 0.7 * n;
  float lane = exp(-p.y * p.y / 0.03) * smoothstep(1.1, 0.1, abs(p.x)) * smoothstep(0.75, 0.2, ratio);
  float hii = detail > 0.5 ? smoothstep(0.72, 0.88, n) * disc * arms : 0.0;
  knot = hii * 0.8 + bulge * 0.4 * detail;
  vec3 dc = mix(tint, vec3(0.6, 0.76, 1.0), 0.45);
  vec3 res = dc * disc * arms * clump * 0.85 + warm * bulge * 1.5 + vec3(1.0, 0.45, 0.6) * hii * 1.2;
  return res * (1.0 - 0.8 * lane) * cut;
}
/** All the galaxies in one loop (one inlined copy of galaxy(), compile time grows with every copy): tiny ones on two jittered 3D
 *  grids of cells k to the unit sphere (each cell may hold one, at most half a cell across), then the system's resolved ones. */
vec3 galaxies(vec3 d, out float knot){
  vec3 b1 = floor(d * 70.0), b2 = floor(d * 26.0), acc = vec3(0.0); knot = 0.0;
  for (int i = 0; i < uGalLoop; i++) {
    vec3 c, tint; float R, ang, ratio, br, sd, detail = 0.0; int kind;
    if (i < 54) {
      int k = i % 27; bool far = i < 27;
      vec3 cell = (far ? b1 : b2) + vec3(float(k % 3 - 1), float((k / 3) % 3 - 1), float(k / 9 - 1)) + (far ? 0.0 : 100.0);   // the second grid's cells hash apart
      if (hash13(cell * 1.37 + 7.1) > (far ? 0.05 : 0.075) * uSkyM.w) continue;
      c = normalize(cell - (far ? 0.0 : 100.0) + vec3(hash13(cell + 1.1), hash13(cell + 2.2), hash13(cell + 3.3)));
            float h = hash13(cell + 4.4), h2 = hash13(cell + 5.5), h3 = hash13(cell + 6.6), h4 = hash13(cell + 7.7);
      R = far ? mix(0.0022, 0.0078, h * h) : mix(0.0060, 0.0170, h * h);
      br = (far ? 2.6 : 3.2) * (0.3 + 0.7 * h3 * h3);
      kind = h2 < 0.35 ? 0 : h2 < 0.96 ? 1 : 3;
      tint = kind == 0 ? mix(vec3(1.0, 0.7, 0.4), vec3(1.0, 0.9, 0.75), h4) : mix(vec3(0.55, 0.72, 1.0), vec3(1.0, 0.85, 0.7), h4 * h4);
      if (h4 > 0.93) tint = vec3(1.0, 0.5, 0.55);   // the odd red one
      ang = h4 * 6.2832; ratio = kind == 0 ? 0.55 + 0.45 * h3 : 0.25 + 0.75 * h4 * h3; sd = h * 40.0;
    } else {
      int j = i - 54;
      if (uBigC[j].x + uBigC[j].y + uBigC[j].z <= 0.0) continue;
      c = uBigA[j].xyz; R = uBigA[j].w; ang = uBigB[j].x; ratio = uBigB[j].y; kind = int(uBigB[j].z + 0.5); sd = uBigB[j].w; tint = uBigC[j]; br = 2.4; detail = 1.0;
    }
    float kn;
    vec3 g = galaxy(d, c, R, ang, ratio, kind, tint, sd, detail, kn) * br;
    acc += g; knot = max(knot, kn * length(g) * 2.0);
  }
  return acc;
}
float cluGlow(vec3 d, vec3 c, float R, float kind, out float dens){
  float cz; vec2 p = tanXY(d, c, cz) / R; float r2 = dot(p, p);
  dens = 0.0;
  if (cz < 0.5 || r2 > 9.0) return 0.0;
  if (kind < 0.5) { dens = 1.6 / (1.0 + r2 * 6.0); return (1.0 / (1.0 + r2 * 10.0)) * (0.8 + 0.4 * hash13(floor(d * 300.0))) * smoothstep(3.0, 1.0, sqrt(r2)); }
  dens = 1.2 * exp(-r2 * 1.6); return exp(-r2 * 2.0) * 0.25 * (0.7 + 0.6 * hash13(floor(d * 120.0)));
}
/** The Milky Way round the system's own pole: star clouds, a bright warm core, dark dust rifts lit red along their edges. */
float sfb(vec3 p){ return 0.55 * vn3(p) + 0.3 * vn3(p * 2.03 + 5.1) + 0.15 * vn3(p * 4.1 + 9.7); }   // soft: three octaves, mostly the first
vec3 milkyWay(vec3 d, out float rift, out float prof){
  vec3 S = cross(GAL_N, GAL_C);
  float b = dot(d, GAL_N), ang = atan(dot(d, S), dot(d, GAL_C));
  float coreD = exp(-ang * ang / 0.5), w = 0.13 + 0.17 * coreD;
  prof = exp(-b * b / (w * w));
  vec3 cq = vec3(cos(ang) * 2.2, sin(ang) * 2.2, b * 7.0);
  float big = sfb(cq * 0.7 + 2.0);                                   // P11: the band's large patches (Scutum, Carina, the Cygnus rift)
  float clouds = smoothstep(0.30, 0.66, sfb(cq * 1.3 + 4.0));
  float cloudsB = smoothstep(0.40, 0.70, vn3(cq * 3.4 + 41.0));      // finer star clouds inside them
  float grain = vn3(cq * 2.6 + 17.0), fine = vn3(cq * 6.0 + 23.0);
  float wob = 0.13 * (vn3(vec3(cos(ang), sin(ang), 3.0) * 1.6) - 0.5);
  float mainW = w * (0.20 + 0.14 * coreD);
  float lane = exp(-pow((b - wob) / mainW, 2.0)) * smoothstep(0.20, 0.58, vn3(cq * vec3(1.0, 1.0, 0.5) + 9.0));
  // P11: a branching dust network (the Great Rift's side lanes): ridged noise stretched along the band
  float rg = 1.0 - abs(vn3(cq * vec3(2.4, 2.4, 0.9) + 61.0) * 2.0 - 1.0);
  float side = smoothstep(0.80, 0.97, rg) * prof * (0.5 + 0.5 * smoothstep(0.35, 0.65, big));
  float dn = vn3(cq * vec3(1.1, 1.1, 0.8) + 31.0);
  rift = clamp(max(max(lane, side * 0.85), smoothstep(0.54, 0.84, dn) * prof * 0.85), 0.0, 1.0);
  float bulge = exp(-ang * ang / 0.14 - b * b / 0.012) * 1.5;
  float glow = prof * (0.06 + 0.5 * clouds + 0.5 * cloudsB * (0.4 + 0.6 * clouds)) * (0.30 + 0.9 * coreD) * (0.25 + 1.3 * grain * grain + 0.3 * grain) * (0.7 + 0.6 * fine) * (0.55 + 0.9 * big);
  glow = pow(glow * 1.9, 1.25) * 0.62;   // contrast: bright knots and dim gaps, not an even band
  // colour: warm old stars at the core, blue young ones in the arms, pink star-forming patches, a faint green airglow edge
  vec3 cool = vec3(0.48, 0.66, 1.0), warm = vec3(1.0, 0.82, 0.56), pink = vec3(1.0, 0.36, 0.55);
  float hot = clamp(coreD * 1.25 - 0.3 + bulge * 0.5 + (big - 0.5) * 0.9 + (grain - 0.5) * 0.6, 0.0, 1.0);
  vec3 col = mix(cool, warm, hot);
  col = mix(col, pink, smoothstep(0.66, 0.86, vn3(cq * 3.0 + 77.0)) * prof * 0.55 * (1.0 - coreD * 0.6));
  col = mix(col, vec3(0.5, 0.95, 0.8), smoothstep(0.5, 0.9, 1.0 - prof) * 0.0);
  vec3 res = col * (glow * 1.05 + bulge * 0.7);
  res += cool * exp(-b * b / (w * w * 7.0)) * 0.05 * (0.6 + 0.8 * big);   // a wide faint halo of unresolved stars
  res *= 1.0 - 0.93 * rift;
  float edge = rift * (1.0 - rift) * 4.0 * prof;
  res += mix(vec3(0.85, 0.3, 0.14), vec3(1.0, 0.55, 0.25), coreD) * edge * 0.16;   // dust lit red-brown along its edge
  return res * uSkyM.y;
}
vec3 lensBG(vec3 d){   // the black hole's lens: the sky behind it seen at its Einstein ring
  vec3 c = uFeatD; float th0 = atan(uFeat.y) * 1.38;
  float cs = clamp(dot(d, c), -1.0, 1.0);
  if (cs < 0.6) return d;
  float th = acos(cs), s = sin(th);
  vec3 e = s > 1e-4 ? (d - c * cs) / s : vec3(0.0);
  float be = th - th0 * th0 / max(th, 0.002);
  return normalize(c * cos(be) + e * sin(be));
}
float ringDens(float rho, float sd){
  float dens = smoothstep(1.35, 1.45, rho) * smoothstep(2.5, 2.38, rho);
  dens *= 1.0 - 0.95 * exp(-pow((rho - 1.97) / 0.035, 2.0));   // the gap
  dens *= 0.62 + 0.38 * sin(rho * 26.0 + fbm3(vec3(rho * 5.0, 1.0, sd)) * 7.0);
  return dens * (0.4 + 0.6 * smoothstep(1.35, 1.9, rho));
}
/** The huge feature at p (tangent plane over the feature's radius: 1 at its edge). res: light; occ: the stars behind it that show. */
vec3 feature(vec3 d, out float occ, out float feat){
  occ = 1.0; feat = 0.0;
  int ft = SKY_FT;
  if (ft == 0) return vec3(0.0);
  float cz; vec2 p = tanXY(d, uFeatD, cz);
  if (cz < 0.1) return vec3(0.0);
  vec3 res = vec3(0.0);
  float R = uFeat.y;
  if (ft == 4) {   // white dwarf: a hard point, a close glow and a long blue haze
    float ang = acos(clamp(cz, -1.0, 1.0));
    float cross4 = exp(-abs(p.x) / 0.0022 - abs(p.y) / 0.11) + exp(-abs(p.y) / 0.0022 - abs(p.x) / 0.11);
    res = mix(uFeatB, vec3(1.0), 0.6) * (exp(-ang * ang / 0.00004) * 3.0 + exp(-ang / 0.012) * 2.2 + exp(-ang / 0.04) * 0.5 + cross4 * 1.0)
        + uFeatA * (exp(-ang / 0.06) * 0.30 + exp(-ang / 0.28) * 0.07);
    feat = clamp(exp(-ang * ang / 0.00006) * 1.5, 0.0, 1.0);
    occ = 1.0 - clamp(exp(-ang / 0.03) * 1.5, 0.0, 1.0);
    return res;
  }
  p /= R;
  float r2 = dot(p, p), r = sqrt(r2);
  if (ft == 3) {   // red giant: a huge boiling disc with a limb and a glow
    float limb = sqrt(max(1.0 - r2, 0.0));
    vec3 n = vec3(p, limb);
    float gran = fbm3(n * 5.5 + uFeat.w) * 0.65 + fbm3(n * 14.0 + uFeat.w + 5.0) * 0.35;
    float lim = 0.38 + 0.62 * pow(limb, 0.6);
    vec3 disc = mix(uFeatA, uFeatB, smoothstep(0.35, 0.8, gran)) * (0.65 + 0.9 * gran) * lim * 1.55;
    float inD = smoothstep(1.0, 0.97, r);
    float halo = exp(-(r - 1.0) * 2.2) * 0.34 * smoothstep(5.0, 1.5, r) + exp(-(r - 1.0) * 9.0) * 0.5;
    res = disc * inD + uFeatA * halo * (1.0 - inD) * (0.8 + 0.4 * fbm3(vec3(p * 2.0, uFeat.w)));
    occ = 1.0 - clamp(inD + halo * 1.5, 0.0, 1.0);
    return res;
  }
  if (ft == 5) {   // black hole: shadow at radius 1, photon ring, lensed disc arches, the flat disc crossing in front
    float tilt = (fract(uFeat.w * 0.173) - 0.5) * 0.9, ci = 0.11 + 0.1 * fract(uFeat.w * 0.37);
    vec2 q = vec2(cos(tilt) * p.x + sin(tilt) * p.y, -sin(tilt) * p.x + cos(tilt) * p.y);
    float dop = clamp(q.x / max(r, 0.3), -1.0, 1.0);
    float beam = 1.0 + 0.62 * dop;
    float rho = sqrt(q.x * q.x + q.y * q.y / (ci * ci));
    float turb = 0.6 + 0.8 * fbm3(vec3(rho * 3.0, atan(q.y / ci, q.x) * 1.5 + 7.0 / rho, uFeat.w));
    float temp = pow(1.18 / max(rho, 1.0), 1.4);
    vec3 hotc = mix(uFeatB, uFeatA, smoothstep(0.1, 0.8, temp));
    hotc = mix(hotc, vec3(1.0), smoothstep(0.55, 1.0, temp) * 0.7);
    bool inDisc = rho > 1.15 && rho < 4.8;
    float fade = smoothstep(4.8, 3.8, rho) * smoothstep(1.15, 1.3, rho);
    vec3 disc = vec3(0.0);
    if (inDisc && (q.y < 0.0 || r > 1.0)) disc = hotc * temp * turb * beam * fade * 1.9;
    float lensed = exp(-(r - 1.0) / 0.07) * 1.1 + exp(-(r - 1.0) / 0.38) * 0.36 * (0.7 + 0.3 * smoothstep(-0.5, 0.8, q.y)) + exp(-(r - 1.0) / 1.2) * 0.05;
    float arch = exp(-(r - 1.0) / 0.3) * smoothstep(0.25, 0.9, abs(q.y) / max(r, 0.001)) * (0.8 + 0.6 * fbm3(vec3(q * 3.0, uFeat.w)));
    lensed += arch * 1.1;
    lensed *= smoothstep(0.985, 1.02, r) * beam;
    res = disc + mix(uFeatA, vec3(1.0), 0.45) * lensed * 0.9 + uFeatB * exp(-(r - 1.0) / 2.0) * 0.04 * step(1.0, r);
    feat = clamp(exp(-pow((r - 1.02) / 0.03, 2.0)) * 0.9, 0.0, 1.0);
    occ = 1.0 - clamp(smoothstep(2.4, 1.0, r) * 0.85 + smoothstep(1.02, 0.97, r), 0.0, 1.0);
    return res;
  }
  // a giant planet, with a ring if ft == 2
  float tilt = uFeat.z, el = 0.22 + 0.2 * fract(uFeat.w * 0.31);
  vec3 N = vec3(sin(tilt) * cos(el), cos(tilt) * cos(el), sin(el));   // its spin axis, tipped toward the pilot
  vec3 Ld = normalize(uFeatL);
  float inP = smoothstep(1.0, 0.985, r);
  float zS = sqrt(max(1.0 - r2, 0.0));
  vec3 n = vec3(p, zS);
  if (inP > 0.0) {
    float lat = dot(n, N);
    vec3 nn = vec3(dot(n, normalize(cross(N, vec3(0.0, 0.0, 1.0)))), lat, dot(n, normalize(cross(normalize(cross(N, vec3(0.0, 0.0, 1.0))), N))));
    float turb = fbm3(vec3(nn.x * 2.0, lat * 9.0, nn.z * 2.0) + uFeat.w);
    float band = 0.5 + 0.5 * sin(lat * 15.0 + 3.2 * (turb - 0.5) + uFeat.w);
    float fine = fbm3(vec3(nn.x * 6.0, lat * 34.0, nn.z * 6.0) + uFeat.w * 2.0);
    vec3 alb = mix(uFeatB, uFeatA, smoothstep(0.25, 0.75, band * 0.75 + fine * 0.5)) * (0.75 + 0.5 * fine);
    vec3 sp = normalize(N * 0.35 + vec3(0.4, 0.0, 0.0) * 0.0 + normalize(cross(N, vec3(0.0, 0.0, 1.0))) * 0.8 + normalize(cross(normalize(cross(N, vec3(0.0, 0.0, 1.0))), N)) * 0.3);
    alb = mix(alb, vec3(0.85, 0.42, 0.3), exp(-dot(n - sp, n - sp) / 0.012) * 0.7);   // one great storm
    float lam = dot(n, Ld);
    float lit = smoothstep(-0.08, 0.5, lam), limb = 0.55 + 0.45 * zS;
    float shade = 0.0;
    if (ft == 2) {   // the ring's shadow on the planet: from the surface point along the light to the ring's plane
      float dn = dot(Ld, N);
      if (abs(dn) > 0.02) { float t = -dot(n, N) / dn; vec3 X = n + t * Ld; if (t > 0.0) shade = ringDens(length(X), uFeat.w) * 0.85; }
    }
    vec3 day = alb * lit * limb * 1.15 * (1.0 - 0.8 * shade);
    vec3 night = alb * 0.025 + uFeatB * 0.02 * (1.0 - lit);
    res = (day + night) * inP + mix(uFeatA, vec3(0.7, 0.85, 1.0), 0.5) * pow(1.0 - zS, 3.0) * smoothstep(-0.3, 0.6, lam) * 0.45 * inP;
  }
  float halo = exp(-(r - 1.0) / 0.035) * (1.0 - inP) * smoothstep(-0.3, 0.6, dot(normalize(vec3(p, 0.001)), Ld.xyz)) * 0.28;
  res += mix(uFeatA, vec3(0.7, 0.85, 1.0), 0.5) * halo;
  occ = 1.0 - inP;
  if (ft == 2) {
    float zr = -(p.x * N.x + p.y * N.y) / N.z;
    vec3 X = vec3(p, zr); float rho = length(X);
    float front = zr > zS ? 1.0 : 0.0, behind = r2 < 1.0 ? 0.0 : 1.0;
    if (rho > 1.35 && rho < 2.5 && (front > 0.5 || behind > 0.5)) {
      float dens = ringDens(rho, uFeat.w);
      float tca = dot(-X, Ld); bool inShadow = tca > 0.0 && dot(X, X) - tca * tca < 1.0;
      float lightOn = inShadow ? 0.07 : 1.0;
      vec3 rc = mix(uFeatA, vec3(0.95, 0.9, 0.8), 0.45) * (0.6 + 0.45 * smoothstep(1.4, 2.2, rho));
      res = mix(res, rc * lightOn * 1.0 * dens, dens * 0.92);
      occ *= 1.0 - dens * 0.9;
    }
  }
  return res;
}
`;
