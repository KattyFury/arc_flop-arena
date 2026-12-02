/** Small flat illustrations for the install guide (design system colours: canvas, tile, dark tile, accent). */
import type { ReactNode } from 'react'

const C = { canvas: '#E8E8E6', tile: '#FFFFFF', dark: '#161616', accent: '#F5B301', hair: '#ECECEA', grey: '#525252' }

function Frame({ label, children }: { label: string; children: ReactNode }) {
  return (
    <svg viewBox="0 0 480 220" className="h-auto w-full rounded-2xl bg-bg" role="img" aria-label={label}>
      {children}
    </svg>
  )
}

function Window({ x = 40, y = 28, w = 400, h = 164, title, dark = false, children }: { x?: number; y?: number; w?: number; h?: number; title: string; dark?: boolean; children: ReactNode }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={14} fill={dark ? C.dark : C.tile} />
      <rect x={x} y={y} width={w} height={28} rx={14} fill={dark ? '#2A2A2A' : C.canvas} />
      <rect x={x} y={y + 14} width={w} height={14} fill={dark ? '#2A2A2A' : C.canvas} />
      {[0, 1, 2].map((i) => (
        <circle key={i} cx={x + 16 + i * 14} cy={y + 14} r={4} fill={i === 0 ? C.accent : dark ? '#555' : '#B5B5B2'} />
      ))}
      <text x={x + w / 2} y={y + 18} textAnchor="middle" fontSize={11} fill={dark ? '#BDBDBD' : C.grey} fontFamily="system-ui, sans-serif">
        {title}
      </text>
      {children}
    </g>
  )
}

/** A terminal with typed lines. */
export function TerminalArt({ lines, label }: { lines: string[]; label: string }) {
  return (
    <Frame label={label}>
      <Window title="Terminal" dark>
        {lines.map((l, i) => (
          <text key={i} x={58} y={78 + i * 24} fontSize={13} fontFamily="ui-monospace, Menlo, monospace" fill={l.startsWith('$') || l.startsWith('>') ? '#FFFFFF' : C.accent}>
            {l}
          </text>
        ))}
        <rect x={58} y={78 + lines.length * 24 - 12} width={8} height={15} fill={C.accent} />
      </Window>
    </Frame>
  )
}

/** A browser window with an address bar and a few blocks. */
export function BrowserArt({ url, label, blocks }: { url: string; label: string; blocks: Array<{ text: string; accent?: boolean }> }) {
  return (
    <Frame label={label}>
      <Window title="Browser">
        <rect x={60} y={64} width={360} height={22} rx={11} fill={C.canvas} />
        <text x={76} y={79} fontSize={12} fontFamily="ui-monospace, Menlo, monospace" fill={C.dark}>
          {url}
        </text>
        {blocks.map((b, i) => (
          <g key={i}>
            <rect x={60 + (i % 2) * 184} y={100 + Math.floor(i / 2) * 40} width={176} height={32} rx={10} fill={b.accent ? C.accent : C.canvas} />
            <text x={72 + (i % 2) * 184} y={121 + Math.floor(i / 2) * 40} fontSize={12} fontWeight={600} fontFamily="system-ui, sans-serif" fill={C.dark}>
              {b.text}
            </text>
          </g>
        ))}
      </Window>
    </Frame>
  )
}

/** A phone with a chat. */
export function PhoneArt({ messages, label }: { messages: Array<{ text: string; me?: boolean }>; label: string }) {
  return (
    <Frame label={label}>
      <rect x={170} y={10} width={140} height={200} rx={22} fill={C.dark} />
      <rect x={178} y={22} width={124} height={176} rx={14} fill={C.tile} />
      {messages.map((m, i) => (
        <g key={i}>
          <rect x={m.me ? 214 : 186} y={32 + i * 34} width={m.me ? 80 : 98} height={26} rx={10} fill={m.me ? C.accent : C.canvas} />
          <text x={(m.me ? 214 : 186) + 8} y={49 + i * 34} fontSize={10} fontWeight={600} fontFamily="system-ui, sans-serif" fill={C.dark}>
            {m.text}
          </text>
        </g>
      ))}
    </Frame>
  )
}

/** Docker download. */
export function DockerArt({ label }: { label: string }) {
  return (
    <Frame label={label}>
      <Window title="docker.com">
        <rect x={60} y={74} width={360} height={90} rx={14} fill={C.canvas} />
        <rect x={86} y={96} width={150} height={44} rx={10} fill={C.dark} />
        <text x={161} y={123} textAnchor="middle" fontSize={14} fontWeight={600} fontFamily="system-ui, sans-serif" fill="#FFFFFF">
          Docker Desktop
        </text>
        <text x={262} y={116} fontSize={12} fontFamily="system-ui, sans-serif" fill={C.grey}>
          Windows · Mac · Linux
        </text>
        <text x={262} y={136} fontSize={12} fontFamily="system-ui, sans-serif" fill={C.grey}>
          Free for personal use
        </text>
      </Window>
    </Frame>
  )
}
