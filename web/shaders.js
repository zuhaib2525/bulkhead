const noise = `
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }
    return v;
  }`;

const plain = `varying vec2 at; varying vec3 face, eyeward; void main() { at = uv; vec4 p = modelViewMatrix * vec4(position, 1.0);
  face = normalize(normalMatrix * normal); eyeward = normalize(-p.xyz); gl_Position = projectionMatrix * p; }`;

// The sea outside the hull, with light falling in from above.
export const abyss = {
  vertex: plain,
  fragment: `varying vec2 at; uniform float time, danger; ${noise}
    void main() {
      vec2 p = (at - 0.5) * vec2(3.2, 1.9);
      vec3 c = mix(vec3(0.004, 0.012, 0.030), vec3(0.012, 0.105, 0.150), smoothstep(-0.7, 1.1, p.y));
      float a = atan(p.x - 0.25, 1.9 - p.y);
      float ray = fbm(vec2(a * 9.0, time * 0.10)) * fbm(vec2(a * 23.0 + 4.0, time * 0.16));
      c += vec3(0.10, 0.34, 0.38) * smoothstep(0.14, 0.52, ray) * smoothstep(-0.85, 1.0, p.y);
      c = mix(c, c * vec3(1.7, 0.35, 0.40), danger * 0.45);
      gl_FragColor = vec4(c, 1.0);
    }`,
};

// The mind in the middle of the room: an eye behind glass.
export const mind = {
  vertex: plain,
  fragment: `varying vec3 face, eyeward; uniform float time, evil, jolt; uniform vec2 look; ${noise}
    void main() {
      vec3 n3 = normalize(face), e3 = normalize(eyeward);  // Antialiasing can stretch them.
      float rim = pow(1.0 - clamp(dot(n3, e3), 0.0, 1.0), 2.4);
      vec2 p = n3.xy - look * 0.34;
      p += evil * 0.07 * (vec2(noise(p * 9.0 + time * 5.0), noise(p * 9.0 - time * 5.0)) - 0.5);
      float r = length(p), a = atan(p.y, p.x);
      vec3 calm = vec3(0.25, 0.95, 1.0), rage = vec3(1.0, 0.10, 0.09), c = mix(calm, rage, evil);
      float iris = smoothstep(0.56, 0.50, r) * smoothstep(0.17, 0.23, r);
      float threads = 0.35 + 0.85 * fbm(vec2(a * 7.0, r * 5.0 - time * (0.3 + evil * 1.7)));
      float ring = exp(-pow((r - 0.54) * 34.0, 2.0)) + 0.6 * exp(-pow((r - 0.205) * 40.0, 2.0));
      float ticks = step(0.62, fract(a * 7.64 + time * 0.12)) * smoothstep(0.70, 0.68, r) * smoothstep(0.615, 0.63, r);
      vec3 light = c * (iris * threads * 0.62 + ring * 1.15 + ticks * 0.5 + rim * 0.95);
      light += vec3(1.0) * exp(-dot(p - vec2(-0.09, 0.11), p - vec2(-0.09, 0.11)) * 260.0) * 1.5;
      light += c * jolt * 0.9;
      light *= 0.9 + 0.1 * sin(n3.y * 90.0 - time * 7.0);
      gl_FragColor = vec4(light + vec3(0.004, 0.010, 0.016), 1.0);
    }`,
};

// A value nobody has looked into. The colours swirling inside say where it came from.
export const orb = {
  vertex: plain,
  fragment: `varying vec3 face, eyeward; uniform float time, seed, heat; uniform vec3 one, two; ${noise}
    void main() {
      vec3 n3 = normalize(face), e3 = normalize(eyeward);  // Antialiasing can stretch them.
      float f = clamp(dot(n3, e3), 0.0, 1.0), rim = pow(1.0 - f, 2.2);
      vec2 p = n3.xy * 1.7 + seed;
      float n = fbm(p + fbm(p * 1.6 + time * 0.22) * 1.9 - time * 0.09);
      vec3 c = mix(one, two, smoothstep(0.40, 0.60, n));
      vec3 light = c * (0.06 + 1.15 * pow(n, 2.6) + rim * 1.15 + heat * 0.8);
      light += vec3(1.0) * pow(max(dot(n3, normalize(vec3(-0.45, 0.65, 0.62))), 0.0), 46.0) * 1.1;
      gl_FragColor = vec4(light, 1.0);
    }`,
};

// What strangers wrote, once it has been let in.
export const flood = {
  vertex: plain,
  fragment: `varying vec2 at; uniform float time, level, wide; ${noise}
    void main() {
      float x = at.x * wide;
      float top = level + 0.013 * sin(x * 2.1 + time * 1.7) + 0.009 * sin(x * 4.7 - time * 2.6) + 0.005 * sin(x * 11.0 + time * 4.1);
      float d = top - at.y;
      if (d < 0.0) discard;
      float n = fbm(vec2(x * 1.6 + time * 0.12, at.y * 5.0 - time * 0.30));
      float web = pow(max(0.0, 1.0 - abs(2.0 * fbm(vec2(x * 2.6, at.y * 7.0 + time * 0.22)) - 1.0)), 9.0);
      vec3 c = mix(vec3(0.52, 0.030, 0.018), vec3(0.045, 0.001, 0.009), smoothstep(0.0, 0.36, d));
      c = c * (0.40 + 0.75 * n) + vec3(1.0, 0.28, 0.12) * web * 0.16 * exp(-d * 5.0);
      c += vec3(1.0, 0.50, 0.32) * exp(-d * 130.0) * 1.3;
      gl_FragColor = vec4(c, 0.60 + 0.26 * smoothstep(0.0, 0.4, d));
    }`,
};

// The way out behind a door.
export const tunnel = {
  vertex: plain,
  fragment: `varying vec2 at; uniform float time; uniform vec3 color; ${noise}
    void main() {
      vec2 p = at - 0.5; float r = length(p) * 2.0, a = atan(p.y, p.x);
      if (r > 1.0) discard;
      float z = 0.35 / (r + 0.05);
      float ribs = smoothstep(0.72, 0.98, fract(z * 1.5 - time * 0.55));
      float lines = 0.55 + 0.45 * noise(vec2(a * 9.0, z * 4.0 - time * 1.4));
      vec3 c = color * (ribs * 0.55 + 0.25) * lines * smoothstep(0.0, 0.7, r) + color * exp(-r * r * 9.0) * 1.9;
      gl_FragColor = vec4(c, 1.0);
    }`,
};

export const points = {
  vertex: `attribute float size; attribute vec4 tint; varying vec4 color; uniform float scale;
    void main() { color = tint; vec4 p = modelViewMatrix * vec4(position, 1.0); gl_PointSize = min(size * scale / -p.z, 220.0); gl_Position = projectionMatrix * p; }`,
  fragment: `varying vec4 color;
    void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-d * d * 4.5) - 0.011; if (a <= 0.0) discard; gl_FragColor = vec4(color.rgb * color.a * a, a * color.a); }`,
};

export const finish = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, shock: { value: 0 }, evil: { value: 0 } },
  vertexShader: `varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: `
    varying vec2 at; uniform sampler2D tDiffuse; uniform float time, shock, evil;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec2 p = at, m = at - 0.5;
      float row = floor(at.y * 60.0), beat = floor(time * 14.0);
      float jump = step(0.965 - shock * 0.25, hash(vec2(row, beat))) * (evil * 0.35 + shock);
      p.x += jump * (hash(vec2(row, beat + 3.0)) - 0.5) * 0.06;
      vec2 split = m * (0.0014 + shock * 0.020 + evil * 0.0022) + vec2(jump * 0.005, 0.0);
      vec3 c = vec3(texture2D(tDiffuse, p + split).r, texture2D(tDiffuse, p).g, texture2D(tDiffuse, p - split).b);
      c *= 1.0 - dot(m, m) * (0.95 + evil * 0.5);
      c += (hash(at * 913.0 + fract(time)) - 0.5) * 0.022;
      gl_FragColor = vec4(c, 1.0);
    }`,
};
