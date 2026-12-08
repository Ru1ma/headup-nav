import type { NavigationDirection } from './navigation.ts'

export interface TurnTile {
  distance: string
  instruction: string
  lanes: string
  direction?: NavigationDirection
}

export function navTone(brightness: number, fraction: number) {
  const level = Math.round(255 * brightness / 4 * fraction)
  return 'rgb(' + level + ',' + level + ',' + level + ')'
}

type Direction = NavigationDirection | 'none'
function directionOf(instruction: string): Direction {
  const text = instruction.toLowerCase()
  if (/^(?:arriv|you have arrived|your destination)/.test(text)) return 'arrival'
  if (/^((?:make|take) (?:a |the )?)?(?:u-turn|uturn|u turn)/.test(text)) return 'none'
  if (/^(?:enter (?:the )?|at the |take the )?(?:roundabout|traffic circle)/.test(text)) return 'roundabout'
  const direction = text.match(/^((?:turn |continue |slight |sharp |bear |keep |stay |take (?:the )?(?:exit|ramp) )*)(?:to the )?(right|left)\b/)
  if (direction) {
    const side = direction[2] === 'right' ? 'right' : 'left'
    return /slight|bear|keep|stay|exit|ramp/.test(direction[1]) ? side === 'right' ? 'slight-right' : 'slight-left' : side
  }
  return /^(?:continue(?: straight| on|\s*[·.,]|$)|straight\b|head (?:north|south|east|west)\w*\b|depart\b)/.test(text) ? 'straight' : 'none'
}

function drawArrow(ctx: CanvasRenderingContext2D, direction: Direction) {
  ctx.save()
  ctx.translate(36, 38)
  ctx.lineWidth = 6
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  const left = direction === 'left' || direction === 'slight-left' || direction === 'reverse-right'
  if (left) ctx.scale(-1, 1)
  const arrowhead = (x: number, y: number, angle: number) => {
    ctx.moveTo(x - Math.cos(angle - Math.PI / 4) * 10, y - Math.sin(angle - Math.PI / 4) * 10)
    ctx.lineTo(x, y)
    ctx.lineTo(x - Math.cos(angle + Math.PI / 4) * 10, y - Math.sin(angle + Math.PI / 4) * 10)
  }
  ctx.beginPath()
  switch (direction) {
    case 'right':
    case 'left':
      ctx.moveTo(-15, 20); ctx.lineTo(-15, 2); ctx.quadraticCurveTo(-15, -12, -3, -12); ctx.lineTo(18, -12)
      arrowhead(18, -12, 0)
      break
    case 'slight-right':
    case 'slight-left':
      ctx.moveTo(-13, 20); ctx.lineTo(-13, 8); ctx.quadraticCurveTo(-13, 3, -8, -2); ctx.lineTo(13, -21)
      arrowhead(13, -21, -Math.PI / 4)
      break
    case 'reverse-right':
    case 'reverse-left':
      ctx.moveTo(-15, 20); ctx.lineTo(-15, -8); ctx.arc(-1, -8, 14, Math.PI, 2 * Math.PI); ctx.lineTo(13, 15)
      arrowhead(13, 15, Math.PI / 2)
      break
    case 'roundabout':
      ctx.arc(0, 0, 15, 0, 2 * Math.PI)
      ctx.moveTo(0, -15); ctx.lineTo(0, -22); ctx.moveTo(-15, 0); ctx.lineTo(-21, 0); ctx.moveTo(15, 0); ctx.lineTo(21, 0)
      break
    case 'arrival':
      ctx.moveTo(-10, 20); ctx.lineTo(-10, -20); ctx.lineTo(15, -20); ctx.lineTo(9, -10); ctx.lineTo(15, 0); ctx.lineTo(-10, 0)
      break
    case 'straight':
      ctx.moveTo(0, 20); ctx.lineTo(0, -20); arrowhead(0, -20, -Math.PI / 2)
      break
    default:
      ctx.arc(0, 0, 8, 0, 2 * Math.PI)
  }
  ctx.stroke()
  ctx.restore()
}

function wrapInstruction(ctx: CanvasRenderingContext2D, instruction: string, width: number, maxLines = 2) {
  const tokens = instruction.match(/\p{Script=Han}|[^\p{Script=Han}\s]+|\s+/gu) ?? []
  const lines = ['']
  for (const token of tokens) {
    const i = lines.length - 1
    const text = lines[i] + (lines[i] ? token : token.trimStart())
    if (ctx.measureText(text).width <= width) {
      lines[i] = text
    } else if (lines.length < maxLines && ctx.measureText(token).width <= width) {
      lines.push(token.trimStart())
    } else {
      const final = [...text.trimEnd()]
      while (final.length && ctx.measureText(final.join('') + '…').width > width) final.pop()
      lines[i] = final.join('') + '…'
      break
    }
  }
  return lines
}

function drawTurnTile(canvas: HTMLCanvasElement, turn: TurnTile, brightness: number, compact: boolean) {
  const ctx = canvas.getContext('2d')!
  const tone = (fraction: number) => navTone(brightness, fraction)
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = ctx.strokeStyle = tone(1)
  drawArrow(ctx, turn.direction ?? directionOf(turn.instruction))
  const [distance, unit] = turn.distance.split(' ')
  ctx.font = 'bold 44px sans-serif'
  ctx.fillText(distance, 76, 49)
  const labelX = 76 + ctx.measureText(distance).width + 5
  if (unit) {
    ctx.font = 'bold 18px sans-serif'
    ctx.fillStyle = tone(0.78)
    ctx.fillText(unit, labelX, 48)
  }

  ctx.fillStyle = tone(0.92)
  ctx.font = compact ? 'bold 17px sans-serif' : 'bold 19px sans-serif'
  wrapInstruction(ctx, turn.instruction, canvas.width - 14, compact ? 1 : 2)
    .forEach((line, i) => ctx.fillText(line, 7, (compact ? 72 : 78) + i * 21))
  if (!turn.lanes) return

  const lanes = turn.lanes.trim().split(/\s+/)
  const width = Math.min(36, Math.floor((canvas.width - 13) / lanes.length) - 3)
  for (const [i, lane] of lanes.entries()) {
    const active = lane.startsWith('[')
    const valid = lane.startsWith('(')
    const arrows = lane.replace(/[[\]()]/g, '')
    const x = 7 + i * (width + 3)
    ctx.fillStyle = active ? tone(0.12) : '#000'
    ctx.strokeStyle = tone(active ? 0.94 : valid ? 0.34 : 0.17)
    ctx.lineWidth = active ? 1.5 : 1
    ctx.beginPath()
    ctx.roundRect(x + 0.5, 111.5, width, 26, 4)
    ctx.fill()
    ctx.stroke()
    ctx.font = 'bold 18px "Segoe UI Symbol", sans-serif'
    ctx.textAlign = 'center'
    ctx.fillStyle = tone(active ? 1 : valid ? 0.74 : 0.5)
    ctx.fillText(arrows, x + width / 2, 131, width - 3)
  }
  const active = lanes.flatMap((lane, i) => lane.startsWith('[') ? [i] : [])
  const offset = 15 + lanes.length * (width + 3)
  if (active.length === 1 && lanes.length > 1 && canvas.width - offset >= 90) {
    const edge = active[0] === 0 ? 'Left lane' : active[0] === lanes.length - 1 ? 'Right lane' : ''
    ctx.font = 'bold 14px sans-serif'
    ctx.fillStyle = tone(0.80)
    ctx.textAlign = 'left'
    ctx.fillText(edge, offset, 130)
  }
}

export function drawSpeedTile(canvas: HTMLCanvasElement, speed: string, brightness: number) {
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = navTone(brightness, 1)
  ctx.font = 'bold 39px sans-serif'
  ctx.fillText(speed, 5, 41)
  const x = 11 + ctx.measureText(speed).width
  ctx.fillStyle = navTone(brightness, 0.72)
  ctx.font = 'bold 13px sans-serif'
  ctx.fillText('km/h', x, 40)
}

export function drawNavigationGuide(canvas: HTMLCanvasElement, guide: string, brightness: number,
  turn?: TurnTile, transit = false) {
  const ctx = canvas.getContext('2d')!
  if (turn) {
    drawTurnTile(canvas, turn, brightness, transit)
    if (!transit) return
  } else {
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }
  ctx.font = (turn ? 'bold 16px' : '18px') + ' sans-serif'
  ctx.fillStyle = navTone(brightness, 0.92)
  let y = turn ? 93 : 21
  for (const label of guide.split('\n')) {
    ctx.fillText(wrapInstruction(ctx, label, canvas.width - 12, 1)[0], 6, y)
    y += turn ? 19 : 24
  }
}

export function drawTransitSummary(canvas: HTMLCanvasElement, title: string,
  steps: { label: string; active: boolean; passed: boolean }[], brightness: number) {
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.font = 'bold 16px sans-serif'
  ctx.fillStyle = navTone(brightness, 0.86)
  ctx.fillText(title, 3, 16)
  for (const [index, step] of steps.entries()) {
    const y = 35 + index * 19
    ctx.fillStyle = navTone(brightness, step.active ? 1 : step.passed ? 0.52 : 0.76)
    ctx.font = (step.active ? 'bold ' : '') + '16px sans-serif'
    ctx.fillRect(4, y - 8, step.active ? 7 : 3, step.active ? 7 : 3)
    ctx.fillText(wrapInstruction(ctx, step.label, canvas.width - 19, 1)[0], 15, y)
  }
}
