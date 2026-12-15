import type { H01Frame } from './H01'
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
// Original Companion H01 geometry. The display is the only dynamic texture.
type Finish = string | T.Material
type Point = [number, number, number]
function model(canvas: HTMLCanvasElement, colour: (name: string) => string) {
    const shell = colour('shell'),
        soft = colour('soft'),
        ink = colour('ink'),
        amber = colour('amber'),
        teal = colour('teal')
    const root = new T.Group()
    root.name = 'H01'
    const head = new T.Group()
    head.name = 'Tilting head'
    head.position.y = 0.64
    root.add(head)
    function mesh(
        p: T.Group,
        name: string,
        geometry: T.BufferGeometry,
        color: Finish,
        x: number,
        y: number,
        z: number
    ) {
        const obj = new T.Mesh(
            geometry,
            typeof color === 'object' ? color : new T.MeshStandardMaterial({ color, roughness: 0.64 })
        )
        p.add(obj)
        obj.name = name
        obj.position.set(x, y, z)
        return obj
    }
    const box = (p: T.Group, n: string, w: number, h: number, d: number, r: number, c: Finish, ...pos: Point) =>
        mesh(p, n, new RoundedBoxGeometry(w, h, d, 5, r), c, ...pos)
    const disc = (p: T.Group, n: string, a: number, b: number, h: number, c: Finish, ...pos: Point) =>
        mesh(p, n, new T.CylinderGeometry(a, b, h, 64), c, ...pos)
    const ball = (p: T.Group, n: string, s: number, c: Finish, ...pos: Point) =>
        mesh(p, n, new T.SphereGeometry(s, 32, 18), c, ...pos)
    disc(root, 'Grip ring', 0.88, 0.88, 0.08, ink, 0, -1.19, 0)
    disc(root, 'Foot', 0.96, 0.91, 0.12, shell, 0, -1.11, 0)
    const lamp = new T.MeshBasicMaterial({ color: teal })
    disc(root, 'Breathing LED', 0.925, 0.925, 0.05, lamp, 0, -1.034, 0)
    box(root, 'Body', 1.91, 0.88, 1.68, 0.41, shell, 0, -0.67, 0)
    disc(root, 'Turntable', 0.67, 0.72, 0.12, ink, 0, -0.245, 0)
    disc(root, 'Collar', 0.73, 0.72, 0.12, amber, 0, -0.165, 0)
    for (const s of [-1, 1]) {
        const paw = ball(root, 'Paw', 0.265, soft, s * 0.59, -0.95, 0.61)
        paw.scale.set(1.08, 0.8, 1.08)
        const ear = box(head, 'Ear', 0.56, 0.64, 0.56, 0.18, shell, s * 0.91, 1.13, 0.045)
        ear.rotation.z = s * -0.26
        const inside = box(head, 'Ear inlay', 0.32, 0.39, 0.15, 0.075, amber, s * 0.924, 1.17, 0.293)
        inside.rotation.z = ear.rotation.z
        const arm = ball(root, 'Flipper', 0.23, soft, s * 0.918, -0.7, 0.04)
        arm.scale.set(0.72, 1.45, 1)
        arm.rotation.z = s * 0.25
    }
    box(head, 'Helmet', 2.71, 1.99, 1.76, 0.51, shell, 0, 0.13, 0)
    box(head, 'Gasket', 2.39, 1.73, 0.35, 0.174, ink, 0, 0.12, 0.766)
    for (const s of [-1, 1]) {
        const pad = disc(head, 'Pivot', 0.283, 0.283, 0.09, soft, s * 1.351, 0.13, -0.045)
        pad.rotation.z = Math.PI / 2
        const pin = disc(head, 'Pivot cap', 0.16, 0.16, 0.097, amber, s * 1.36, 0.13, -0.045)
        pin.rotation.z = Math.PI / 2
    }
    for (let i = -3; i <= 3; i++)
        box(head, 'Speaker grille', 0.061, 0.32 - 0.02 * Math.abs(i), 0.04, 0.018, ink, i * 0.142, 0.17, -0.875)
    box(root, 'USB-C', 0.31, 0.118, 0.08, 0.04, ink, 0, -0.69, -0.83)
    box(root, 'Port inside', 0.209, 0.031, 0.01, 0.005, soft, 0, -0.69, -0.875)
    const button = disc(root, 'Touch', 0.14, 0.14, 0.062, amber, 0, -0.69, 0.835)
    button.rotation.x = Math.PI / 2
    const shape = new T.Shape(),
        w = 1.068,
        h = 0.801,
        r = 0.25
    shape.moveTo(-w + r, -h)
    shape.lineTo(w - r, -h)
    shape.quadraticCurveTo(w, -h, w, -h + r)
    shape.lineTo(w, h - r)
    shape.quadraticCurveTo(w, h, w - r, h)
    shape.lineTo(-w + r, h)
    shape.quadraticCurveTo(-w, h, -w, h - r)
    shape.lineTo(-w, -h + r)
    shape.quadraticCurveTo(-w, -h, -w + r, -h)
    const g = new T.ShapeGeometry(shape),
        a = g.getAttribute('position')
    for (let i = 0; i < a.count; i++)
        g.getAttribute('uv').setXY(i, (a.getX(i) + w) / (2 * w), (a.getY(i) + h) / (2 * h))
    const tex = new T.CanvasTexture(canvas)
    tex.generateMipmaps = false
    tex.minFilter = T.LinearFilter
    tex.colorSpace = T.SRGBColorSpace
    mesh(head, 'Display 4:3', g, new T.MeshBasicMaterial({ map: tex }), 0, 0.12, 0.944)
    return { root, head, tex, lamp }
}

/** The body receives no text from the user, no work data, and no audio samples. */
export function mountH01(host: HTMLSpanElement, frame: () => H01Frame, onLost: () => void) {
    const css = getComputedStyle(host)
    const colour = (name: string) => css.getPropertyValue('--h01-' + name).trim()
    const screen = document.createElement('canvas')
    screen.width = 320
    screen.height = 240
    const display = screen.getContext('2d')
    if (!display) throw Error('No display context')
    const ctx = display
    const scene = new T.Scene()
    const camera = new T.OrthographicCamera(-2, 2, 2, -2, 0.1, 100)
    camera.position.set(0, 2.35, 11)
    camera.lookAt(0, 0.39, 0)
    const { root, head, tex, lamp } = model(screen, colour)
    const sun = new T.DirectionalLight(colour('sun'), 1.88)
    sun.position.set(-3, 6, 4)
    const rim = new T.DirectionalLight(colour('rim'), 1.2)
    rim.position.set(2, 4, -5)
    scene.add(root, new T.HemisphereLight(colour('sky'), colour('ground'), 1.58), sun, rim)
    const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    const canvas = renderer.domElement
    canvas.style.width = canvas.style.height = '100%'
    host.appendChild(canvas)
    const calm = matchMedia('(prefers-reduced-motion: reduce)')
    let last = ''
    let raf = 0
    let prev = -100
    function paint(time: number) {
        const { mode, level, board, caption, yaw } = frame()
        const listening = mode === 'listening'
        const talking = mode === 'speaking'
        const waiting = mode === 'thinking'
        const resting = mode === 'unavailable'
        const t = calm.matches ? 0 : time / 1000
        const blink = resting || t % 4.4 > 4.25
        const beat = talking ? 0.55 + 0.34 * Math.sin(t * 19) : listening ? Math.round(level * 10) / 10 : 0
        const light = waiting ? colour('waiting') : resting ? colour('asleep') : colour('accent')
        root.rotation.y = yaw
        head.rotation.y = waiting ? 0.15 * Math.sin(t * 3) : 0
        head.rotation.x = resting
            ? 0.14
            : listening
              ? -0.08 - beat * 0.06
              : talking
                ? 0.06 * Math.sin(t * 9)
                : -0.025 * Math.sin(t * 1.6)
        head.rotation.z = listening ? 0.09 : waiting ? -0.09 : 0.016 * Math.sin(t * 1.4)
        lamp.color.set(light)
        const key = [mode, blink, board, caption, beat, waiting ? Math.floor(t * 3) % 3 : 0].join(':')
        if (key !== last) {
            last = key
            const pill = (x: number, y: number, w: number, h: number, fill: string) => {
                ctx.fillStyle = fill
                ctx.beginPath()
                ctx.roundRect(x - w / 2, y - h / 2, w, h, Math.min(w, h) / 2)
                ctx.fill()
            }
            ctx.fillStyle = colour('screen')
            ctx.fillRect(0, 0, 320, 240)
            if (board) {
                ctx.fillStyle = light
                ctx.font = '600 34px system-ui'
                ctx.textAlign = 'center'
                ctx.fillText(caption, 160, 111, 268)
            } else {
                for (const x of [97, 223]) {
                    pill(x, 92, 36, blink ? 10 : listening ? 76 : 64, light)
                    if (!blink) pill(x + 5, 74, 10, 13, colour('white'))
                    if (!resting) pill(x, 146, 37, 8, colour('cheek'))
                }
                if (talking) pill(160, 133, 31, 12 + beat * 24, light)
                else {
                    ctx.lineWidth = 7
                    ctx.lineCap = 'round'
                    ctx.strokeStyle = light
                    ctx.beginPath()
                    ctx.moveTo(141, 123)
                    ctx.quadraticCurveTo(160, resting ? 123 : 148, 179, 123)
                    ctx.stroke()
                }
            }
            if (listening || talking) {
                for (let i = -4; i <= 4; i++) pill(160 + i * 15, 190, 8, 8 + (1 - Math.abs(i) / 5) * 42 * beat, light)
            } else if (waiting) {
                for (let i = 0; i < 3; i++) pill(135 + 25 * i, 190, 12, i === Math.floor(t * 3) % 3 ? 25 : 12, light)
            } else {
                ctx.fillStyle = light
                ctx.font = '600 21px system-ui'
                ctx.textAlign = 'center'
                ctx.fillText('H A Q I', 160, 202)
            }
            tex.needsUpdate = true
        }
        renderer.render(scene, camera)
    }
    function draw(time: number) {
        raf = 0
        if (document.hidden) return
        if (time - prev >= 64 || calm.matches) {
            paint(time)
            prev = time
        }
        if (!calm.matches) raf = requestAnimationFrame(draw)
    }
    function refresh() {
        if (!raf && !document.hidden) raf = requestAnimationFrame(draw)
    }
    function resize() {
        const w = host.clientWidth,
            h = host.clientHeight
        if (!w || !h) return
        const y = Math.max(1.91, (1.85 * h) / w)
        camera.top = y
        camera.bottom = -y
        camera.left = (-y * w) / h
        camera.right = -camera.left
        camera.updateProjectionMatrix()
        // Resizing clears the WebGL surface. Repaint before the next browser
        // composite instead of leaving the face blank until the next 16 fps tick.
        renderer.setSize(w, h, false)
        if (!document.hidden) {
            prev = performance.now()
            paint(prev)
        }
        refresh()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(host)
    resize()
    canvas.addEventListener('webglcontextlost', onLost)
    document.addEventListener('visibilitychange', refresh)
    calm.addEventListener('change', refresh)
    return {
        refresh,
        dispose() {
            canvas.removeEventListener('webglcontextlost', onLost)
            document.removeEventListener('visibilitychange', refresh)
            calm.removeEventListener('change', refresh)
            cancelAnimationFrame(raf)
            observer.disconnect()
            root.traverse((obj) => {
                if (obj instanceof T.Mesh) {
                    obj.geometry.dispose()
                    obj.material.dispose()
                }
            })
            tex.dispose()
            renderer.dispose()
            renderer.forceContextLoss()
            canvas.remove()
        }
    }
}
