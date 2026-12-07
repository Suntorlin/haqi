/**
 * Liquid-glass page edge, drawn by WebGL. Independent of React: the caller gives it page pictures and a position.
 *
 * Shader ported from the B prototype (b-webgl.html, sections 6-7): stacked parallax (the page below moves 20% left,
 * scales to 0.96 and darkens), and on the leading edge of the page on top a bent rim that refracts the page below,
 * splits colour over 5 samples and adds a Fresnel highlight. With glass = 0 and a whole page, the shader copies the
 * texture pixels unchanged.
 *
 * It never throws to the caller. When WebGL is missing, fails to start or loses its context, `available` turns
 * false and `onUnavailable` fires once; the caller then goes back to the plain sliding pager.
 */

export type GlassTextureSource = HTMLCanvasElement | ImageBitmap | HTMLImageElement | OffscreenCanvas | ImageData

export type GlassUnavailableReason = 'no-context' | 'init-error' | 'context-lost' | 'render-error' | 'disposed'

export interface GlassRendererOptions {
    /** Fires once each time the renderer stops working. Fires in a microtask, so it is safe to call during creation. */
    onUnavailable?: (reason: GlassUnavailableReason, detail?: string) => void
    /** Fires when the browser gives a lost context back. All texture slots are empty again: call setTextures. */
    onRestored?: () => void
    /** Override for tests; defaults to window.devicePixelRatio. */
    devicePixelRatio?: number
}

export interface GlassRenderer {
    /** False after any failure. The caller must not show the canvas while false. */
    readonly available: boolean
    unavailableReason(): GlassUnavailableReason | null
    /**
     * Pages left of, at, and right of the current one. Null means "no page there" (first or last page).
     * At most 3 textures exist; a source already uploaded (the same object) keeps its slot and is not uploaded again.
     * Pass `reupload: true` when the same canvas object was drawn again.
     */
    setTextures(prev: GlassTextureSource | null, cur: GlassTextureSource | null, next: GlassTextureSource | null, opts?: { reupload?: boolean }): boolean
    /**
     * position: offset from the current page in pages, -1..1 (+1 = fully on next, -1 = fully on prev).
     * Past a missing neighbour the value is the overscroll pull (give it already rubber-banded).
     * glass: 0..1 strength. Returns false when it did not draw.
     */
    render(position: number, glass: number): boolean
    /** Sets the drawing buffer for a CSS size; returns the pixel ratio used (snapshots must use the same one). */
    resize(cssWidth: number, cssHeight: number): number
    pixelRatio(): number
    /** Number of GL textures created so far (never more than 3). */
    textureCount(): number
    /** Glass strength of the last frame drawn (after the fade near page boundaries). */
    glass(): number
    dispose(): void
}

export const MAX_GLASS_TEXTURES = 3

/** DPR cap: 2 on a GPU (iPhone 3x would use too much texture memory); 1 on a software rasteriser for large screens. */
export function glassPixelRatio(deviceRatio: number, cssWidth: number, cssHeight: number, softwareRenderer: boolean): number {
    const max = softwareRenderer && cssWidth * cssHeight > 400_000 ? 1 : 2
    const ratio = Number.isFinite(deviceRatio) && deviceRatio > 0 ? deviceRatio : 1
    return Math.min(ratio, max)
}

export const GLASS_VERTEX_SHADER = `attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`

/** GLSL ES 1.00 (runs on WebGL1 and WebGL2). ASCII only: some drivers reject other bytes even in comments. */
export const GLASS_FRAGMENT_SHADER = `precision highp float;
varying vec2 vUv;
uniform sampler2D uPrevTex;
uniform sampler2D uNextTex;
uniform float uT;
uniform float uGlass;
uniform float uDir;
uniform float uOverscroll;
uniform float uTime;

vec4 sampleClamped(sampler2D tex, vec2 uv) {
  vec2 c = clamp(uv, vec2(0.0005), vec2(0.9995));
  return texture2D(tex, c);
}

vec2 prevParallaxUv(vec2 uv, float t) {
  float sc = 1.0 - 0.04 * t;
  vec2 centered = (uv - 0.5) / sc + 0.5;
  centered.x += 0.20 * t;
  return centered;
}

vec3 sampleSpectral(sampler2D tex, vec2 baseUv, vec2 disp) {
  vec3 c0 = sampleClamped(tex, baseUv + disp * 1.00).rgb;
  vec3 c1 = sampleClamped(tex, baseUv + disp * 0.50).rgb;
  vec3 c2 = sampleClamped(tex, baseUv).rgb;
  vec3 c3 = sampleClamped(tex, baseUv - disp * 0.50).rgb;
  vec3 c4 = sampleClamped(tex, baseUv - disp * 1.00).rgb;
  float r = c0.r * 0.44 + c1.r * 0.36 + c2.r * 0.20;
  float g = c1.g * 0.24 + c2.g * 0.52 + c3.g * 0.24;
  float b = c2.b * 0.20 + c3.b * 0.36 + c4.b * 0.44;
  return vec3(r, g, b);
}

void main() {

  if (uGlass < 0.0005 && abs(uOverscroll) < 0.0005) {
    if (uT <= 0.0005) {
      gl_FragColor = texture2D(uPrevTex, vUv);
      return;
    }
    if (uT >= 0.9995) {
      gl_FragColor = texture2D(uNextTex, vUv);
      return;
    }
  }

  if (abs(uOverscroll) > 0.0005) {
    float pull = uOverscroll;
    float absPull = abs(pull);
    float g = clamp(max(uGlass, absPull * 3.2), 0.0, 1.0);
    float yc = vUv.y - 0.5;
    float edgeDist = pull < 0.0 ? vUv.x : (1.0 - vUv.x);
    float zone = 0.06 + 0.22 * g;
    float s = clamp(edgeDist / zone, 0.0, 1.0);
    float rim = pow(1.0 - s, 2.0) * g;
    float signDir = pull < 0.0 ? -1.0 : 1.0;
    vec2 warpUv = vUv;
    warpUv.x += pull * 0.55 + signDir * rim * 0.045;
    warpUv.y += yc * rim * 0.09;
    vec2 disp = vec2(signDir * 0.018 * rim, yc * 0.010 * rim);
    vec3 col = sampleSpectral(uPrevTex, warpUv, disp);

    float fresnel = pow(1.0 - s, 4.5) * g;
    vec3 prism = vec3(0.45 + 0.55 * sin(vUv.y * 5.0 + 0.0),
                      0.55 + 0.45 * sin(vUv.y * 5.0 + 2.1),
                      0.65 + 0.35 * sin(vUv.y * 5.0 + 4.2));
    col = mix(col, mix(vec3(1.0), prism, 0.45), fresnel * 0.24);

    float outMask = smoothstep(-0.002, 0.004, pull < 0.0 ? (-warpUv.x) : (warpUv.x - 1.0));
    vec3 bg = vec3(0.955, 0.96, 0.975);
    gl_FragColor = vec4(mix(col, bg, outMask), 1.0);
    return;
  }

  float seam = 1.0 - uT;
  float yc = vUv.y - 0.5;

  float edgeEnvelope = smoothstep(0.0, 0.06, uT) * smoothstep(1.0, 0.94, uT);
  float g = uGlass * (0.25 + 0.75 * edgeEnvelope);

  float arch = (0.25 - yc * yc) * 0.085 * g * uDir;
  float flare = (yc * yc) * 0.035 * g * (-uDir);
  float ripple = sin(vUv.y * 10.5 - uTime * 4.2) * 0.0022 * g;
  float curvedSeam = seam + arch + flare + ripple;

  float d = vUv.x - curvedSeam;
  float rimW = 0.032 + 0.145 * g;

  vec2 pUv = prevParallaxUv(vUv, uT);
  float dimFactor = 1.0 - 0.18 * uT;

  if (d < 0.0) {
    float wakeW = 0.025 + 0.065 * g;
    float wake = clamp(1.0 + d / wakeW, 0.0, 1.0);
    float wakePow = pow(wake, 2.4) * g;

    vec2 wakeUv = pUv + vec2(-0.016 * wakePow, yc * 0.028 * wakePow);
    vec2 wakeDisp = vec2(0.008 * wakePow, yc * 0.004 * wakePow);
    vec3 baseCol = (wakePow > 0.01) ? sampleSpectral(uPrevTex, wakeUv, wakeDisp) : sampleClamped(uPrevTex, pUv).rgb;
    baseCol *= dimFactor;

    float shadow = exp(d * (22.0 - 8.0 * g)) * (0.14 + 0.06 * g) * smoothstep(0.0, 0.04, uT);
    baseCol *= (1.0 - shadow);

    float outerRim = pow(wake, 5.5) * g;
    vec3 caustic = vec3(0.42, 0.72, 1.0) * 0.55 + vec3(0.95, 0.45, 0.85) * 0.45;
    baseCol += caustic * outerRim * 0.12;
    gl_FragColor = vec4(baseCol, 1.0);
    return;
  }

  float s = clamp(d / rimW, 0.0, 1.0);

  if (s >= 0.999 || g < 0.001) {
    vec2 cleanTopUv = vec2(vUv.x - seam, vUv.y);
    gl_FragColor = sampleClamped(uNextTex, cleanTopUv);
    return;
  }

  float smoothS = smoothstep(0.0, 1.0, s);
  float falloff = 1.0 - smoothS;
  float rim = pow(falloff, 1.75) * g;
  float nx = -pow(falloff, 1.55);
  float ny = yc * 0.82 * pow(falloff, 1.45);

  float effectiveSeam = mix(curvedSeam, seam, smoothS);
  vec2 topUv = vec2(vUv.x - effectiveSeam, vUv.y);
  topUv.x += nx * 0.056 * g;
  topUv.y += ny * 0.092 * g;

  vec2 topDisp = vec2(0.028 * rim, ny * 0.020 * g);
  vec3 topCol = sampleSpectral(uNextTex, topUv, topDisp);

  float refractZone = clamp(1.0 - s / 0.78, 0.0, 1.0);
  float refractMask = pow(refractZone, 1.6) * 0.78 * g;
  vec3 finalCol = topCol;
  if (refractMask > 0.005) {
    vec2 bgRefractUv = pUv + vec2(-nx * 0.072 * g, -ny * 0.080 * g);
    vec2 bgDisp = vec2(-0.036 * rim, -ny * 0.024 * g);
    vec3 bgCol = sampleSpectral(uPrevTex, bgRefractUv, bgDisp) * (dimFactor * 0.96 + 0.04);
    finalCol = mix(topCol, bgCol, refractMask);
  }

  float bevelRidge = exp(-pow((s - 0.13) / 0.10, 2.0)) * g * falloff;
  float edgeSharp = pow(falloff, 5.2) * g;
  float phase = vUv.y * 5.6 + s * 11.0 + uT * 3.14159;
  vec3 spectrum = vec3(
    0.58 + 0.42 * sin(phase + 0.2),
    0.55 + 0.45 * sin(phase + 2.3),
    0.66 + 0.34 * sin(phase + 4.4)
  );

  finalCol = mix(finalCol, spectrum, bevelRidge * 0.28);
  finalCol += vec3(1.0, 0.99, 1.0) * (bevelRidge * 0.20 + edgeSharp * 0.26);

  float rimLine = exp(-pow(s / 0.032, 2.0)) * g;
  finalCol = mix(finalCol, spectrum * 0.76, rimLine * 0.34);

  float aa = smoothstep(0.0, 0.0022, d);
  vec3 seamPrev = sampleClamped(uPrevTex, pUv).rgb * dimFactor;
  finalCol = mix(seamPrev, finalCol, aa);

  gl_FragColor = vec4(finalCol, 1.0);
}`

type GL = WebGLRenderingContext | WebGL2RenderingContext

interface Slot { tex: WebGLTexture; source: GlassTextureSource | null }

interface Uniforms {
    uT: WebGLUniformLocation | null
    uGlass: WebGLUniformLocation | null
    uDir: WebGLUniformLocation | null
    uOverscroll: WebGLUniformLocation | null
    uTime: WebGLUniformLocation | null
}

const CONTEXT_OPTIONS: WebGLContextAttributes = {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance'
}

function clamp(v: number, lo: number, hi: number): number {
    return v < lo ? lo : v > hi ? hi : v
}

function detectSoftwareRenderer(gl: GL): boolean {
    try {
        let r = String(gl.getParameter(gl.RENDERER) ?? '')
        const ext = gl.getExtension('WEBGL_debug_renderer_info')
        if (ext) r += ' ' + String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '')
        return /SwiftShader|llvmpipe|Software|Subzero/i.test(r)
    } catch {
        return false
    }
}

function compile(gl: GL, type: number, src: string): WebGLShader {
    const sh = gl.createShader(type)
    if (!sh) throw new Error('createShader returned null')
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(sh)
        gl.deleteShader(sh)
        throw new Error('shader compile failed: ' + log)
    }
    return sh
}

function getContext(canvas: HTMLCanvasElement): GL | null {
    try {
        const gl2 = canvas.getContext('webgl2', CONTEXT_OPTIONS) as WebGL2RenderingContext | null
        if (gl2) return gl2
    } catch { /* try WebGL1 */ }
    try {
        return (canvas.getContext('webgl', CONTEXT_OPTIONS) ?? canvas.getContext('experimental-webgl', CONTEXT_OPTIONS)) as WebGLRenderingContext | null
    } catch {
        return null
    }
}

let lastRenderer: GlassRenderer | null = null

export function createGlassRenderer(canvas: HTMLCanvasElement, options: GlassRendererOptions = {}): GlassRenderer {
    let gl: GL | null = null
    let program: WebGLProgram | null = null
    let uniforms: Uniforms | null = null
    let software = false
    let available = false
    let reason: GlassUnavailableReason | null = null
    let ratio = 1
    let slots: Slot[] = []
    // Sources the last setTextures asked for, mapped to slot indexes (or -1 for "no page").
    let bound: [number, number, number] = [-1, -1, -1]
    let lastPosition = 0
    let dirSmooth = -1
    let lastGlass = 0
    let disposed = false
    const startTime = typeof performance !== 'undefined' ? performance.now() : 0

    const fail = (why: GlassUnavailableReason, detail?: string) => {
        const wasAvailable = available || reason === null
        available = false
        reason = why
        lastGlass = 0
        if (!wasAvailable) return
        const cb = options.onUnavailable
        if (cb) queueMicrotask(() => { try { cb(why, detail) } catch { /* the caller's problem, not ours */ } })
    }

    const init = (): boolean => {
        gl = getContext(canvas)
        if (!gl) {
            fail('no-context')
            return false
        }
        try {
            const vs = compile(gl, gl.VERTEX_SHADER, GLASS_VERTEX_SHADER)
            const fs = compile(gl, gl.FRAGMENT_SHADER, GLASS_FRAGMENT_SHADER)
            const prog = gl.createProgram()
            if (!prog) throw new Error('createProgram returned null')
            gl.attachShader(prog, vs)
            gl.attachShader(prog, fs)
            gl.linkProgram(prog)
            if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('program link failed: ' + gl.getProgramInfoLog(prog))
            gl.useProgram(prog)
            program = prog

            const buf = gl.createBuffer()
            gl.bindBuffer(gl.ARRAY_BUFFER, buf)
            gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW)
            const aPos = gl.getAttribLocation(prog, 'aPos')
            gl.enableVertexAttribArray(aPos)
            gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0)

            uniforms = {
                uT: gl.getUniformLocation(prog, 'uT'),
                uGlass: gl.getUniformLocation(prog, 'uGlass'),
                uDir: gl.getUniformLocation(prog, 'uDir'),
                uOverscroll: gl.getUniformLocation(prog, 'uOverscroll'),
                uTime: gl.getUniformLocation(prog, 'uTime')
            }
            gl.uniform1i(gl.getUniformLocation(prog, 'uPrevTex'), 0)
            gl.uniform1i(gl.getUniformLocation(prog, 'uNextTex'), 1)
            software = detectSoftwareRenderer(gl)
            slots = []
            bound = [-1, -1, -1]
            available = true
            reason = null
            return true
        } catch (err) {
            fail('init-error', err instanceof Error ? err.message : String(err))
            return false
        }
    }

    const onLost = (event: Event) => {
        // preventDefault asks the browser to give the context back later (webglcontextrestored).
        event.preventDefault()
        slots = []
        bound = [-1, -1, -1]
        fail('context-lost')
    }
    const onRestored = () => {
        if (disposed) return
        reason = null
        if (init()) {
            const cb = options.onRestored
            if (cb) queueMicrotask(() => { try { cb() } catch { /* ignore */ } })
        }
    }

    const upload = (tex: WebGLTexture, source: GlassTextureSource) => {
        const g = gl as GL
        g.bindTexture(g.TEXTURE_2D, tex)
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE)
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE)
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR)
        g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR)
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, source as TexImageSource)
    }

    const isUsable = (): boolean => {
        if (!available || !gl || disposed) return false
        try {
            if (gl.isContextLost()) {
                slots = []
                bound = [-1, -1, -1]
                fail('context-lost')
                return false
            }
        } catch { /* ignore */ }
        return true
    }

    const renderer: GlassRenderer = {
        get available() { return available },
        unavailableReason: () => reason,

        setTextures(prev, cur, next, opts) {
            if (!isUsable()) return false
            const g = gl as GL
            try {
                const wanted = [prev, cur, next]
                const nextBound: [number, number, number] = [-1, -1, -1]
                const taken = new Set<number>()
                const fresh = new Set<number>()
                // 1. Keep slots whose picture is already uploaded (a page turn shifts prev/cur/next by one).
                wanted.forEach((src, i) => {
                    if (!src) return
                    const hit = slots.findIndex((s, k) => s.source === src && !taken.has(k))
                    if (hit >= 0) { nextBound[i] = hit; taken.add(hit) }
                })
                // 2. Put new pictures into free slots; create a texture only while fewer than 3 exist.
                wanted.forEach((src, i) => {
                    if (!src || nextBound[i] >= 0) return
                    // The same object asked for twice (e.g. cur === next) shares one slot.
                    const dup = wanted.indexOf(src)
                    if (dup < i && nextBound[dup] >= 0) { nextBound[i] = nextBound[dup]; return }
                    let k = slots.findIndex((_, j) => !taken.has(j))
                    if (k < 0) {
                        if (slots.length >= MAX_GLASS_TEXTURES) throw new Error('no free texture slot')
                        const tex = g.createTexture()
                        if (!tex) throw new Error('createTexture returned null')
                        slots.push({ tex, source: null })
                        k = slots.length - 1
                    }
                    upload(slots[k].tex, src)
                    slots[k].source = src
                    fresh.add(k)
                    nextBound[i] = k
                    taken.add(k)
                })
                if (opts?.reupload) {
                    for (const k of new Set(nextBound)) {
                        if (k >= 0 && !fresh.has(k)) upload(slots[k].tex, slots[k].source as GlassTextureSource)
                    }
                }
                bound = nextBound
                return true
            } catch (err) {
                fail('render-error', err instanceof Error ? err.message : String(err))
                return false
            }
        },

        render(position, glassIn) {
            if (!isUsable() || !uniforms) return false
            const g = gl as GL
            const [prevK, curK, nextK] = bound
            if (curK < 0) return false
            const pos = Number.isFinite(position) ? clamp(position, -1, 1) : 0
            const glassReq = Number.isFinite(glassIn) ? clamp(glassIn, 0, 1) : 0

            // Direction of travel, smoothed like the prototype: toward next = -1, toward prev = +1.
            const delta = pos - lastPosition
            if (Math.abs(delta) > 1e-4) dirSmooth += ((delta > 0 ? -1 : 1) - dirSmooth) * 0.35
            lastPosition = pos

            let bottom = curK
            let top = curK
            let t = 0
            let overscroll = 0
            if (pos > 0) {
                if (nextK >= 0) { bottom = curK; top = nextK; t = pos } else overscroll = pos
            } else if (pos < 0) {
                if (prevK >= 0) { bottom = prevK; top = curK; t = 1 + pos } else overscroll = pos
            }
            // The band sits on the edge of the page on top; fade it near a page boundary so it never jumps sides.
            let edgeFade = 1
            if (overscroll === 0) {
                const near = Math.min(t, 1 - t)
                const f = clamp(near / 0.12, 0, 1)
                edgeFade = f * f * (3 - 2 * f)
            }
            const glass = glassReq * edgeFade
            try {
                g.useProgram(program)
                g.activeTexture(g.TEXTURE0)
                g.bindTexture(g.TEXTURE_2D, slots[bottom].tex)
                g.activeTexture(g.TEXTURE1)
                g.bindTexture(g.TEXTURE_2D, slots[top].tex)
                g.uniform1f(uniforms.uT, t)
                g.uniform1f(uniforms.uGlass, glass)
                g.uniform1f(uniforms.uDir, dirSmooth)
                g.uniform1f(uniforms.uOverscroll, overscroll)
                g.uniform1f(uniforms.uTime, ((typeof performance !== 'undefined' ? performance.now() : 0) - startTime) * 0.001)
                g.drawArrays(g.TRIANGLES, 0, 6)
                lastGlass = glass
                return true
            } catch (err) {
                fail('render-error', err instanceof Error ? err.message : String(err))
                return false
            }
        },

        resize(cssWidth, cssHeight) {
            const w = Math.max(1, Math.round(cssWidth))
            const h = Math.max(1, Math.round(cssHeight))
            const device = options.devicePixelRatio ?? (typeof window !== 'undefined' ? window.devicePixelRatio : 1)
            ratio = glassPixelRatio(device, w, h, software)
            canvas.width = Math.round(w * ratio)
            canvas.height = Math.round(h * ratio)
            if (isUsable()) {
                try { (gl as GL).viewport(0, 0, canvas.width, canvas.height) } catch (err) { fail('render-error', String(err)) }
            }
            return ratio
        },

        pixelRatio: () => ratio,
        textureCount: () => slots.length,
        glass: () => lastGlass,

        dispose() {
            if (disposed) return
            canvas.removeEventListener('webglcontextlost', onLost)
            canvas.removeEventListener('webglcontextrestored', onRestored)
            try {
                if (gl && !gl.isContextLost()) {
                    for (const s of slots) gl.deleteTexture(s.tex)
                    if (program) gl.deleteProgram(program)
                }
            } catch { /* ignore */ }
            slots = []
            bound = [-1, -1, -1]
            disposed = true
            available = false
            reason = 'disposed'
            lastGlass = 0
            if (lastRenderer === renderer) lastRenderer = null
        }
    }

    canvas.addEventListener('webglcontextlost', onLost)
    canvas.addEventListener('webglcontextrestored', onRestored)
    init()
    lastRenderer = renderer
    return renderer
}

export interface GlassDebugState {
    available: boolean
    reason: GlassUnavailableReason | null
    textureCount: number
    glass: number
}

/** State of the renderer created last (for Playwright). `available: false` when none exists. */
export function getGlassDebugState(): GlassDebugState {
    const r = lastRenderer
    if (!r) return { available: false, reason: null, textureCount: 0, glass: 0 }
    return { available: r.available, reason: r.unavailableReason(), textureCount: r.textureCount(), glass: r.glass() }
}

/** Puts `__haqiGlass()` on window so a Playwright test can read the state. */
export function exposeGlassDebug(target: Record<string, unknown> = globalThis as unknown as Record<string, unknown>): void {
    target.__haqiGlass = getGlassDebugState
}
