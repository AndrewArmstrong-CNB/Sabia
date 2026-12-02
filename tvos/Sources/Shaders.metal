#include <metal_stdlib>
using namespace metal;

static float3 linearToSRGB(float3 c) {
    float3 lo = c * 12.92;
    float3 hi = 1.055 * pow(c, float3(1.0 / 2.4)) - 0.055;
    return mix(lo, hi, step(float3(0.0031308), c));
}

static float hash1(float2 p) {
    return fract(sin(dot(p, float2(127.1, 311.7))) * 43758.5453);
}

static float noise2(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    float2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash1(i), hash1(i + float2(1, 0)), u.x),
               mix(hash1(i + float2(0, 1)), hash1(i + float2(1, 1)), u.x), u.y);
}

static float fbm(float2 p) {
    float value = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 6; i++) {
        value += amp * noise2(p);
        p *= 2.2;
        amp *= 0.45;
    }
    return value;
}

[[ stitchable ]] half4 plasma(float2 position, half4 color, float2 size, float time) {
    float t = time * 0.1;
    float2 uv = (position / size) * 2.0 - 1.0;
    uv.x *= 16.0 / 9.0;
    float2 uv0 = uv;
    float3 result = float3(0.0);
    for (int i = 0; i < 3; i++) {
        uv = fract(uv * 1.2) - 0.5;
        float d = length(uv) * exp(-length(uv0));
        float3 col = float3(0.03, 0.02, 0.06) + float3(0.1, 0.1, 0.18) * cos(6.28318 * (length(uv0) + float(i) * 0.4 + t + float3(0.263, 0.416, 0.557)));
        d = abs(sin(d * 5.0 + t) / 5.0);
        d = pow(0.006 / max(d, 0.0001), 1.05);
        result += col * d;
    }
    result = clamp(result * 0.45, 0.0, 0.55);
    return half4(half3(linearToSRGB(result)), 1.0h);
}

[[ stitchable ]] half4 waves(float2 position, half4 color, float2 size, float time) {
    float t = time * 0.4;
    float2 uv = (position / size) * 2.0 - 1.0;
    uv.x *= 16.0 / 9.0;
    float3 result = float3(0.0);
    for (int i = 0; i < 6; i++) {
        float fi = float(i);
        float waveY = sin(uv.x * (2.0 + fi * 0.5) + t * (0.8 + fi * 0.15) + fi * 1.2) * 0.15;
        float dist = abs(uv.y - waveY - (fi - 2.5) * 0.2);
        float intensity = 0.012 / max(dist, 0.0001);
        float hue = fi / 6.0 + t * 0.05;
        float3 rgb = 0.5 + 0.5 * cos(6.28318 * (hue + float3(0.0, 0.333, 0.667)));
        result += rgb * intensity * 0.4;
    }
    result = clamp(result + float3(0.02, 0.02, 0.06), 0.0, 1.0);
    return half4(half3(linearToSRGB(result)), 1.0h);
}

[[ stitchable ]] half4 nebula(float2 position, half4 color, float2 size, float time) {
    float t = time * 0.06;
    float2 vUv = position / size;
    float2 uv = vUv;
    uv.x *= 16.0 / 9.0;
    float n1 = fbm(uv * 2.5 + float2(t, t * 0.4));
    float n2 = fbm(uv * 3.0 + float2(t * -0.3, t * 0.7) + n1 * 0.5);
    float n3 = fbm(uv * 1.8 - float2(t * 0.2, t * -0.5));
    float warm = 0.5;
    float3 purple = float3(0.12, 0.03, 0.18) * n1 * 1.8 * (0.7 + warm * 0.6);
    float3 teal = float3(0.02, 0.08, 0.12) * n2 * 1.5 * (1.3 - warm * 0.6);
    float3 dust = float3(0.08, 0.04, 0.02) * n3 * 0.8;
    float3 result = purple + teal + dust;
    result += float3(0.08, 0.04, 0.15) * smoothstep(0.45, 0.75, n1 * n2) * 0.3;
    float vignette = 1.0 - length((vUv - 0.5) * 1.6);
    result *= smoothstep(0.0, 0.6, vignette);
    result = clamp(result, 0.0, 0.55);
    return half4(half3(linearToSRGB(result)), 1.0h);
}

static float hash21(float2 p) {
    float3 p3 = fract(float3(p.x, p.y, p.x) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
}

static float2 hash22(float2 p) {
    return float2(hash21(p), hash21(p + 17.31));
}

static float vnoise(float2 p) {
    float2 i = floor(p);
    float2 f = fract(p);
    float2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + float2(1, 0)), u.x),
               mix(hash21(i + float2(0, 1)), hash21(i + float2(1, 1)), u.x), u.y);
}

static float3 huePalette(float h) {
    return float3(0.5 + 0.5 * cos(6.28318 * h),
                  0.5 + 0.5 * cos(6.28318 * h + 2.094),
                  0.5 + 0.5 * cos(6.28318 * h + 4.188));
}

static float2 flippedUV(float2 position, float2 size) {
    return float2(position.x / size.x, 1.0 - position.y / size.y);
}

static float starLayer(float2 uv, float scale, float brightness, float speed, float time) {
    float2 grid = uv * scale;
    float2 cell = floor(grid);
    float2 local = fract(grid) - 0.5;
    float stars = 0.0;
    for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
            float2 offset = float2(float(x), float(y));
            float2 neighbor = cell + offset;
            float rnd = hash21(neighbor);
            float2 pos = float2(hash21(neighbor + 100.0) - 0.5, hash21(neighbor + 200.0) - 0.5);
            float d = length(local - offset - pos * 0.7);
            float twinkle = sin(time * speed * (rnd * 3.0 + 1.0) + rnd * 6.28318) * 0.5 + 0.5;
            float size = rnd * 0.03 + 0.008;
            stars += smoothstep(size, 0.0, d) * brightness * (0.5 + 0.5 * twinkle);
        }
    }
    return stars;
}

[[ stitchable ]] half4 starfield(float2 position, half4 color, float2 size, float time) {
    float2 vUv = flippedUV(position, size);
    float2 uv = vUv;
    uv.x *= 16.0 / 9.0;
    float2 drift = float2(time * 0.008, time * 0.003);
    float stars = starLayer(uv + drift, 12.0, 0.6, 0.8, time)
                + starLayer(uv + drift * 0.5, 24.0, 0.35, 1.2, time)
                + starLayer(uv + drift * 0.2, 48.0, 0.15, 1.6, time);
    float3 bg = mix(float3(0.01, 0.01, 0.04), float3(0.04, 0.02, 0.06), uv.y);
    float3 result = clamp(bg + float3(0.7, 0.8, 1.0) * stars, 0.0, 0.7);
    return half4(half3(linearToSRGB(result)), 1.0h);
}

[[ stitchable ]] half4 sonar(float2 position, half4 color, float2 size, float time) {
    float2 vUv = flippedUV(position, size);
    float2 uv = vUv * 2.0 - 1.0;
    uv.x *= 16.0 / 9.0;
    float dist = length(uv);
    float angle = atan2(uv.y, uv.x);
    float t = time * 0.6;
    float ring = pow(sin(dist * 11.0 - t * 1.2) * 0.5 + 0.5, 6.0);
    float halo = pow(sin(dist * 3.0 - t * 0.4) * 0.5 + 0.5, 3.0) * 0.3;
    float falloff = smoothstep(2.5, 0.0, dist);
    ring *= falloff;
    halo *= falloff;
    ring *= sin(angle * 3.0 + t * 0.2) * 0.06 + 1.0;
    float3 baseRing = mix(float3(0.05, 0.18, 0.32), float3(0.32, 0.18, 0.10), 0.5);
    float3 result = float3(0.005, 0.01, 0.02) + baseRing * ring + float3(0.04, 0.05, 0.10) * halo;
    result *= smoothstep(0.0, 0.7, 1.0 - length((vUv - 0.5) * 1.5));
    result = clamp(result, 0.0, 0.55);
    return half4(half3(linearToSRGB(result)), 1.0h);
}

[[ stitchable ]] half4 voronoi(float2 position, half4 color, float2 size, float time) {
    float2 vUv = flippedUV(position, size);
    float2 uv = vUv * 2.0 - 1.0;
    uv.x *= 16.0 / 9.0;
    float2 grid = uv * 3.0;
    float2 cell = floor(grid);
    float2 local = fract(grid);
    float3 total = float3(0.0);
    float weight = 0.0;
    float minDist = 10.0;
    for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
            float2 offset = float2(float(x), float(y));
            float2 neighbor = cell + offset;
            float2 r = hash22(neighbor);
            float2 pos = offset + 0.5 + 0.4 * float2(sin(time * (0.3 + r.x * 0.4) + r.x * 6.28318),
                                                     cos(time * (0.25 + r.y * 0.45) + r.y * 6.28318));
            float d = length(local - pos);
            minDist = min(minDist, d);
            float h = hash21(neighbor);
            float3 cellColor = huePalette(h * 0.55 - 0.05) * 0.34;
            float w = exp(-d * 8.0);
            total += cellColor * w;
            weight += w;
        }
    }
    float3 cellColor = total / weight;
    cellColor *= 1.0 + exp(-minDist * 5.5) * 0.32;
    float grain = vnoise(uv * 18.0 + time * 0.05) - 0.5;
    cellColor *= 1.0 + grain * 0.12;
    float3 result = (float3(0.015, 0.020, 0.034) + cellColor) * 0.95;
    result *= smoothstep(0.0, 0.7, 1.0 - length((vUv - 0.5) * 1.6));
    result = clamp(result, 0.0, 0.55);
    return half4(half3(linearToSRGB(result)), 1.0h);
}

[[ stitchable ]] half4 vortex(float2 position, half4 color, float2 size, float time) {
    float2 vUv = flippedUV(position, size);
    float2 uv = vUv * 2.0 - 1.0;
    uv.x *= 16.0 / 9.0;
    float r = length(uv);
    float a = atan2(uv.y, uv.x);
    float t = time * 0.6;
    float depth = 1.0 / max(r, 0.05);
    float ring = pow(sin(depth * 2.5 - t + a * 2.0) * 0.5 + 0.5, 4.0);
    float spokes = pow(sin(a * 6.0 + t * 0.3) * 0.5 + 0.5, 4.0) * 0.15;
    float3 base = mix(float3(0.10, 0.05, 0.18), float3(0.005, 0.010, 0.025), smoothstep(0.0, 1.0, r));
    float3 ringColor = float3(0.12, 0.10, 0.22);
    float falloff = smoothstep(2.0, 0.0, r);
    float3 result = base * 1.5 + ringColor * ring * falloff * 0.9 + ringColor * spokes * falloff * 0.4;
    result += float3(0.10, 0.06, 0.18) * exp(-r * 4.0) * 0.25;
    result *= smoothstep(0.0, 0.6, 1.0 - length((vUv - 0.5) * 1.5));
    result = clamp(result, 0.0, 0.6);
    return half4(half3(linearToSRGB(result)), 1.0h);
}

constant float blobKX[6] = {0.27, 0.41, 0.33, 0.19, 0.47, 0.23};
constant float blobKY[6] = {0.34, 0.22, 0.45, 0.31, 0.18, 0.38};
constant float blobOX[6] = {0.0, 1.7, 3.1, 4.6, 0.9, 5.2};
constant float blobOY[6] = {1.2, 4.4, 0.5, 2.8, 5.7, 3.6};

[[ stitchable ]] half4 metaballs(float2 position, half4 color, float2 size, float time) {
    float2 vUv = flippedUV(position, size);
    float2 p = vUv * 2.0 - 1.0;
    p.x *= 16.0 / 9.0;
    float t = time * 0.5;
    float field = 0.0;
    float2 grad = float2(0.0);
    for (int i = 0; i < 6; i++) {
        float radius = (i >= 4 ? 0.32 * 0.85 : 0.32);
        float2 c = float2(cos(t * blobKX[i] + blobOX[i]) * 1.1, sin(t * blobKY[i] + blobOY[i]) * 0.7);
        float2 d = p - c;
        float d2 = max(dot(d, d), 0.0001);
        float r2 = radius * radius;
        float inv = 1.0 / d2;
        field += r2 * inv;
        grad += -2.0 * r2 * d * inv * inv;
    }
    float surface = smoothstep(0.97, 1.03, field);
    float rim = 1.0 - smoothstep(0.0, 0.04, abs(field - 1.0));
    float interior = smoothstep(1.1, 1.6, field);
    float gradLen = length(grad);
    float highlight = 0.0;
    if (gradLen > 0.0001) {
        float2 n = grad / gradLen;
        highlight = pow(max(0.0, dot(n, normalize(float2(0.6, 0.7)))), 4.0);
        highlight *= surface * (1.0 - smoothstep(1.4, 1.9, field));
    }
    float3 fill = float3(0.10, 0.12, 0.22);
    float3 result = float3(0.010, 0.015, 0.030) + fill * surface * 0.7 + fill * interior * 0.35
                  + float3(0.40, 0.42, 0.55) * rim * 0.55 + float3(0.55, 0.55, 0.65) * highlight * 0.9;
    result *= smoothstep(0.0, 0.7, 1.0 - length((vUv - 0.5) * 1.6));
    result = clamp(result, 0.0, 0.65);
    return half4(half3(linearToSRGB(result)), 1.0h);
}
