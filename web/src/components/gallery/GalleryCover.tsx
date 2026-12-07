import { useId, useMemo, type ReactNode } from 'react'
import { FitText } from '@/components/ui/FitText'
import { cn } from '@/lib/utils'
import { hashSeed, seededRandom } from './galleryModel'

/** The 18 avatar orb families (index.css `--orb-<family>-<slot>`): each cover paints with one family. */
const FAMILIES = 18

type Region = { x: number; y: number; w: number; h: number }
type Paint = { c: [string, string, string, string]; ink: string }
type Composition = (rnd: () => number, r: Region, paint: Paint, clipId: string) => ReactNode

function pick<T>(rnd: () => number, list: readonly T[]): T {
    return list[Math.floor(rnd() * list.length)] as T
}

/** Bauhaus: one large disc, a half disc against it, a bar and a dot, tied by one thin line. */
const bauhaus: Composition = (rnd, r, { c, ink }) => {
    const m = Math.min(r.w, r.h)
    const cx = r.x + r.w * (0.32 + rnd() * 0.36)
    const cy = r.y + r.h * (0.36 + rnd() * 0.22)
    const big = m * (0.3 + rnd() * 0.08)
    const half = m * (0.2 + rnd() * 0.08)
    const angle = pick(rnd, [0, 90, 180, 270])
    const hx = cx + (rnd() > 0.5 ? 1 : -1) * big * 0.75
    const hy = cy + big * 0.55
    const vertical = rnd() > 0.5
    const barX = r.x + r.w * (0.08 + rnd() * 0.12)
    return (
        <>
            {vertical
                ? <rect x={rnd() > 0.5 ? barX : r.x + r.w - barX + r.x - m * 0.08} y={r.y + r.h * 0.12} width={m * 0.08} height={r.h * 0.72} fill={c[3]} />
                : <rect x={r.x + r.w * 0.1} y={r.y + r.h * (0.78 + rnd() * 0.08)} width={r.w * 0.8} height={m * 0.07} fill={c[3]} />}
            <circle cx={cx} cy={cy} r={big} fill={c[0]} />
            <path d={`M ${hx - half} ${hy} A ${half} ${half} 0 0 1 ${hx + half} ${hy} Z`} fill={c[1]} transform={`rotate(${angle} ${hx} ${hy})`} />
            <circle cx={r.x + r.w * (0.15 + rnd() * 0.7)} cy={r.y + r.h * (0.1 + rnd() * 0.15)} r={m * 0.045} fill={ink} />
            <line x1={r.x} y1={r.y + r.h * (0.2 + rnd() * 0.5)} x2={r.x + r.w} y2={r.y + r.h * (0.3 + rnd() * 0.5)} stroke={ink} strokeWidth={0.5} />
        </>
    )
}

/** Rings: thick concentric arcs out of one corner, in the family's four colours. */
const rings: Composition = (rnd, r, { c, ink }, clipId) => {
    const corner = pick(rnd, [[0, 0], [1, 0], [0, 1], [1, 1]] as const)
    const ox = r.x + corner[0] * r.w
    const oy = r.y + corner[1] * r.h
    const step = Math.max(r.w, r.h) * (0.1 + rnd() * 0.03)
    const order = [0, 1, 2, 3].sort(() => rnd() - 0.5)
    const count = 7
    return (
        <g clipPath={`url(#${clipId})`}>
            {Array.from({ length: count }, (_, i) => count - i).map((n) => (
                <circle key={n} cx={ox} cy={oy} r={n * step} fill={c[order[n % 4] as number]} />
            ))}
            <circle cx={ox} cy={oy} r={step * 0.45} fill={ink} />
        </g>
    )
}

/** Horizon: soft colour fields stacked like a Rothko, with a low sun on one edge. */
const horizon: Composition = (rnd, r, { c }, clipId) => {
    const split = 0.38 + rnd() * 0.24
    const inset = r.w * 0.07
    const top = r.h * split
    const sunR = Math.min(r.w, r.h) * (0.14 + rnd() * 0.06)
    return (
        <g clipPath={`url(#${clipId})`}>
            <rect x={r.x + inset} y={r.y + inset} width={r.w - inset * 2} height={top - inset * 1.4} rx={3} fill={c[0]} filter={`url(#${clipId}-soft)`} />
            <rect x={r.x + inset} y={r.y + top} width={r.w - inset * 2} height={r.h - top - inset} rx={3} fill={c[3]} filter={`url(#${clipId}-soft)`} />
            <rect x={r.x + inset} y={r.y + top - inset * 0.25} width={r.w - inset * 2} height={inset * 0.5} fill={c[1]} opacity={0.85} />
            <circle cx={r.x + r.w * (0.25 + rnd() * 0.5)} cy={r.y + top} r={sunR} fill={c[2]} />
        </g>
    )
}

/** Grid: a quiet grid of quarter discs, dots and squares, one cell enlarged. */
const grid: Composition = (rnd, r, { c, ink }) => {
    const cols = 4
    const rows = Math.max(3, Math.round((r.h / r.w) * cols))
    const cw = r.w / cols
    const ch = r.h / rows
    const size = Math.min(cw, ch) * 0.78
    const hero = { col: Math.floor(rnd() * (cols - 1)), row: Math.floor(rnd() * (rows - 1)) }
    const cells: ReactNode[] = []
    for (let row = 0; row < rows; row += 1) {
        for (let col = 0; col < cols; col += 1) {
            const inHero = (col === hero.col || col === hero.col + 1) && (row === hero.row || row === hero.row + 1)
            if (inHero) continue
            const x = r.x + col * cw + (cw - size) / 2
            const y = r.y + row * ch + (ch - size) / 2
            const fill = c[Math.floor(rnd() * 4)] as string
            const kind = Math.floor(rnd() * 5)
            const key = `${row}-${col}`
            if (kind === 0) cells.push(<path key={key} d={`M ${x} ${y + size} A ${size} ${size} 0 0 1 ${x + size} ${y} L ${x + size} ${y + size} Z`} fill={fill} />)
            else if (kind === 1) cells.push(<circle key={key} cx={x + size / 2} cy={y + size / 2} r={size / 2} fill={fill} />)
            else if (kind === 2) cells.push(<rect key={key} x={x + size * 0.1} y={y + size * 0.1} width={size * 0.8} height={size * 0.8} fill={fill} />)
            else if (kind === 3) cells.push(<circle key={key} cx={x + size / 2} cy={y + size / 2} r={size * 0.12} fill={ink} />)
        }
    }
    const hx = r.x + hero.col * cw + cw * 0.08
    const hy = r.y + hero.row * ch + ch * 0.08
    const hs = Math.min(cw, ch) * 1.84
    return (
        <>
            {cells}
            <path d={`M ${hx} ${hy + hs} A ${hs} ${hs} 0 0 1 ${hx + hs} ${hy} L ${hx + hs} ${hy + hs} Z`} fill={c[0]} />
        </>
    )
}

const COMPOSITIONS: readonly Composition[] = [bauhaus, rings, horizon, grid]

/**
 * A report's cover: an abstract composition drawn from its id, so each report keeps the same picture. With a key
 * number the picture keeps to the top and the number sits large on the paper below it, like a poster.
 * `wide` lays it out for the 16:9 featured work.
 */
export function GalleryCover(props: {
    seed: string
    keyStat?: { value: string; label: string } | null
    imageUrl?: string | null
    wide?: boolean
    className?: string
}) {
    const clipId = `gc${useId().replace(/[^a-zA-Z0-9]/g, '')}`
    const W = props.wide ? 160 : 100
    const H = props.wide ? 90 : 125
    const hasNumber = Boolean(props.keyStat) && !props.wide
    const art = useMemo(() => {
        const hash = hashSeed(props.seed)
        const rnd = seededRandom(hash)
        const family = hash % FAMILIES
        const paint: Paint = {
            c: [0, 1, 2, 3].map((slot) => `var(--orb-${family}-${slot})`) as Paint['c'],
            ink: 'var(--social-fg)'
        }
        const compose = COMPOSITIONS[Math.floor(hash / FAMILIES) % COMPOSITIONS.length] as Composition
        const region: Region = hasNumber
            ? { x: 8, y: 8, w: W - 16, h: H * 0.6 }
            : { x: 8, y: 8, w: W - 16, h: H - 16 }
        return { family, node: compose(rnd, region, paint, clipId), region }
    }, [props.seed, hasNumber, W, H, clipId])

    if (props.imageUrl) {
        return (
            <div className={cn('relative overflow-hidden bg-[var(--social-muted)]', props.className)}>
                <img src={props.imageUrl} alt="" loading="lazy" className="gallery-cover-img h-full w-full object-cover" />
            </div>
        )
    }

    return (
        <div
            className={cn('gallery-grain relative overflow-hidden', props.className)}
            style={{ background: `color-mix(in oklab, var(--orb-${art.family}-2) 16%, var(--social-surface))` }}
        >
            <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMin slice" className="gallery-cover-art absolute inset-0 h-full w-full" aria-hidden="true">
                <defs>
                    <clipPath id={clipId}>
                        <rect x={art.region.x} y={art.region.y} width={art.region.w} height={art.region.h} rx={2} />
                    </clipPath>
                    <filter id={`${clipId}-soft`} x="-10%" y="-10%" width="120%" height="120%">
                        <feGaussianBlur stdDeviation="0.9" />
                    </filter>
                </defs>
                {art.node}
            </svg>
            {hasNumber && props.keyStat ? (
                <div className="absolute inset-x-0 bottom-0 px-3 pb-2.5 md:px-3.5 md:pb-3">
                    <div className="gallery-serif text-title leading-none text-[var(--social-fg)] md:text-display">{props.keyStat.value}</div>
                    {props.keyStat.label ? (
                        <FitText kind="preview" lines={1} text={props.keyStat.label} className="mt-1 text-caption text-[var(--social-fg-muted)]" />
                    ) : null}
                </div>
            ) : null}
        </div>
    )
}
