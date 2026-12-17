import fs from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const nodeRequire = createRequire(import.meta.url)
const React = nodeRequire((process.env.DSH_CHECKOUT || '/root/dsh') + '/node_modules/.pnpm/react@18.3.1/node_modules/react')
const ReactDOMServer = nodeRequire((process.env.DSH_CHECKOUT || '/root/dsh') + '/node_modules/.pnpm/react-dom@18.3.1_react@18.3.1/node_modules/react-dom/server')

const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
let captured = null
vm.runInNewContext(source, { window: { __ModuleLoader__: { load(entry) { captured = entry } } }, console })
const module = captured.factory((spec) => {
  if (spec === 'react') return React
  throw new Error('unexpected require: ' + spec)
})
const internals = module.__internals
const {
  parseVerilog, generateVerilogFromTable, parseTransitionTableText, buildConditionNumbering,
  edgeModeMap, legendForEdgeModes, edgeDisplayLabels, normalizeTransitionPriorities,
  serializeProjectFile, parseProjectFile, tableFromFsm,
  svgDocument, layoutFsm, sessionState, sanitizeIdentifier,
} = internals

// The panel component comes from the registrations, like the browser does.
const registrations = []
const fakeContext = {
  effect(fn) { return fn() },
  locale: { register() { return () => {} }, bind() { return (key) => key } },
  slots: {
    inject(name, callback) { callback() },
    register(options, Component) { registrations.push({ options, Component }); return () => {} },
  },
}
module.apply(fakeContext)
const Page = registrations.find((entry) => entry.options.name === 'main').Component
const render = () => ReactDOMServer.renderToStaticMarkup(React.createElement(Page, { t: (key) => key }))

// ---------------------------------------------------------------------------
// Table -> Verilog generator round trip
// ---------------------------------------------------------------------------
const defaultTable = internals.createDefaultTable()
const generated = generateVerilogFromTable(defaultTable)
assert.equal(generated.empty, false)
assert.ok(generated.code.includes('module fsm_generated'), 'module header missing')
assert.ok(generated.code.includes('always @(posedge clk or negedge rst_n)'), 'clocked block missing')
assert.ok(generated.code.includes("localparam [1:0] IDLE = 2'd0;"), 'localparam encoding missing')
assert.ok(generated.code.includes('input  wire start'), 'condition signal start must become a port')
assert.ok(generated.code.includes('input  wire done'), 'condition signal done must become a port')
assert.ok(generated.code.includes('output wire [1:0] state_out'), 'state output port missing')
const parsed = parseVerilog(generated.code)
assert.equal(parsed.fsms.length, 1)
const fsm = parsed.fsms[0]
assert.equal(fsm.style, 'three')
assert.equal(fsm.clock, 'clk')
assert.equal(fsm.resetSignal, 'rst_n')
assert.equal(fsm.resetState, 'IDLE')
assert.deepEqual(Array.from(fsm.states, (state) => state.name), ['IDLE', 'START', 'RUN', 'STOP'])
const edgeList = Array.from(fsm.transitions, (edge) => edge.from + '->' + edge.to + ':' + edge.labels.join('|')).sort()
assert.deepEqual(edgeList, ['IDLE->START:start', 'RUN->STOP:done', 'START->RUN:done', 'STOP->IDLE:'])
console.log('table generator round trip: OK')

const empty = generateVerilogFromTable({ rows: [], moduleName: 'x', stateVar: 's', clock: 'clk', reset: 'rst_n' })
assert.equal(empty.empty, true)
assert.equal(empty.code, '')
const sanitized = generateVerilogFromTable({
  moduleName: 'my-fsm', stateVar: '2state', clock: 'clk', reset: 'rst_n',
  rows: [{ from: 'A-B', cond: '', to: 'C D' }],
})
assert.ok(sanitized.code.includes('module my_fsm'), 'module name not sanitized: ' + sanitized.code.split('\n')[0])
assert.ok(sanitized.code.includes('state_current_2state'), 'state register must be a legal identifier: ' + sanitized.code.split('\n')[9])
assert.ok(/reg \[0:0\]/.test(sanitized.code), 'single state must still get a one-bit range')
console.log('generator edge cases: OK')

// ---------------------------------------------------------------------------
// Pasted transition text
// ---------------------------------------------------------------------------
const arrowRows = parseTransitionTableText(`
// arrow form
IDLE -> START : start
START -> RUN if done
RUN -> STOP
`)
assert.deepEqual(Array.from(arrowRows, (row) => ({ from: row.from, cond: row.cond, to: row.to })), [
  { from: 'IDLE', cond: 'start', to: 'START' },
  { from: 'START', cond: 'done', to: 'RUN' },
  { from: 'RUN', cond: '', to: 'STOP' },
])
const csvRows = parseTransitionTableText('IDLE,start,START\nSTART,,\nRUN\tdone\tSTOP')
assert.deepEqual(Array.from(csvRows, (row) => ({ from: row.from, cond: row.cond, to: row.to })), [
  { from: 'IDLE', cond: 'start', to: 'START' },
  { from: 'RUN', cond: 'done', to: 'STOP' },
])
assert.deepEqual(Array.from(parseTransitionTableText('')), [])
const markdownRows = parseTransitionTableText('| From | Condition | To |\n|---|---|---|\n| A | go | B |')
assert.deepEqual(Array.from(markdownRows, (row) => ({ from: row.from, cond: row.cond, to: row.to })), [
  { from: 'A', cond: 'go', to: 'B' },
])
console.log('transition text import: OK')

// ---------------------------------------------------------------------------
// Condition numbering + legend inside the SVG
// ---------------------------------------------------------------------------
const info = buildConditionNumbering(fsm)
assert.deepEqual(Array.from(info.legend, (item) => ({ number: item.number, label: item.label })), [
  { number: 1, label: 'start' }, { number: 2, label: 'done' },
  { number: 3, label: 'done' }, { number: 4, label: 'else' },
], 'condition numbers must be the transition-table row indexes')
assert.deepEqual(JSON.parse(JSON.stringify(info.edgeNumbers)), {
  'IDLE\u0000START': [1],
  'START\u0000RUN': [2],
  'RUN\u0000STOP': [3],
})
assert.equal(info.fallbackNumbers['STOP\u0000IDLE'], 4)
const diagram = layoutFsm(fsm)
const colors = {
  surface: '#ffffff', node: '#f7f8fa', border: '#d0d5dd', borderSoft: '#e4e7ec',
  text: '#101828', muted: '#667085', accent: '#2563eb', labelBg: '#ffffff',
}
const plainSvg = svgDocument(diagram, { colors, selected: '', labels: { reset: 'reset', diagram: 'diagram', legend: 'Conditions' } })
const rowNumberedModes = edgeModeMap(fsm, true, {})
const numberedDiagram = layoutFsm(fsm, {
  labelModes: rowNumberedModes,
  edgeNumbers: info.edgeNumbers,
  fallbackNumbers: info.fallbackNumbers,
})
const numberedSvg = svgDocument(numberedDiagram, {
  colors, selected: '', labels: { reset: 'reset', diagram: 'diagram', legend: 'Conditions' },
  numbered: true, numberMap: info.numberMap, edgeNumbers: info.edgeNumbers,
  fallbackNumbers: info.fallbackNumbers, edgeModes: rowNumberedModes, legend: info.legend,
})
assert.ok(plainSvg.includes('>start</text>'), 'plain SVG must keep condition text')
assert.ok(!plainSvg.includes('class="vfsm-legend"'), 'plain SVG must have no legend')
for (const number of [1, 2, 3, 4]) {
  assert.ok(numberedSvg.includes('>' + number + '</text>'), 'numbered SVG missing row ' + number)
}
assert.ok(numberedSvg.includes('class="vfsm-legend"'), 'numbered SVG must contain the legend')
assert.ok(numberedSvg.includes('Conditions'), 'legend title missing')
assert.ok(numberedSvg.includes('>start</text>'), 'legend must spell conditions out')
assert.ok(numberedSvg.includes('>done</text>'), 'legend must include every condition')
assert.ok(numberedSvg.includes('>else</text>'), 'legend must explain fallback rows')
assert.ok(numberedSvg.startsWith('<svg') && numberedSvg.endsWith('</svg>'))
assert.ok(!numberedSvg.includes('NaN'))
// The legend grows the viewBox and background rectangle.
const numberedHeight = /viewBox="0 0 \d+ (\d+)"/.exec(numberedSvg)
assert.ok(Number(numberedHeight[1]) > diagram.height, 'legend must extend the document height')
console.log('condition numbering + legend: OK')

// ---------------------------------------------------------------------------
// Rendered panel in table mode, all-diagrams mode, numbered mode
// ---------------------------------------------------------------------------
sessionState.mode = 'table'
sessionState.viewAll = false
sessionState.numbering = false
sessionState.code = ''
let markup = render()
assert.ok(markup.includes('vfsm-table-editor'), 'table editor missing')
assert.ok(markup.includes('vfsm-gen-head'), 'generated Verilog controls missing')
assert.ok(markup.includes('<svg'), 'table mode must render a diagram')
assert.ok(markup.includes('data-state="IDLE"'), 'table diagram states missing')
console.log('table mode SSR: OK')

sessionState.mode = 'code'
sessionState.code = `
module fsm_a (input clk, rst, go, output reg [1:0] s);
  localparam A0 = 2'd0, A1 = 2'd1;
  reg [1:0] sn;
  always @(posedge clk) if (rst) s <= A0; else s <= sn;
  always @(*) begin case (s) A0: sn = go ? A1 : A0; A1: sn = A0; endcase end
endmodule
module fsm_b (input clk, rst, go, output reg [1:0] t);
  localparam B0 = 2'd0, B1 = 2'd1;
  reg [1:0] tn;
  always @(posedge clk) if (rst) t <= B0; else t <= tn;
  always @(*) begin case (t) B0: tn = go ? B1 : B0; B1: tn = B0; endcase end
endmodule
`
sessionState.fsmIndex = 0
sessionState.viewAll = true
markup = render()
assert.ok(markup.includes('vfsm-all-grid'), 'all-diagrams grid missing')
assert.ok(markup.includes('vfsm-mini'), 'mini diagram cards missing')
assert.ok(markup.includes('data-state="A0"') && markup.includes('data-state="B0"'),
  'all-diagrams view must render every FSM')
const miniCount = (markup.match(/class="vfsm-mini"/g) || []).length
assert.equal(miniCount, 2, 'expected two mini diagrams, got ' + miniCount)
console.log('all diagrams SSR: OK')

sessionState.viewAll = false
sessionState.numbering = true
markup = render()
assert.ok(markup.includes('vfsm-legend'), 'numbered mode must render a legend in the SVG')
assert.ok(/aria-pressed="true"/.test(markup), 'numbering toggle must expose its pressed state')
console.log('numbered mode SSR: OK')

// ---------------------------------------------------------------------------
// Multi-FSM recognition regressions
// ---------------------------------------------------------------------------
const multiTwo = parseVerilog(`
module m (input clk, rst, a, output reg [1:0] p, output reg [1:0] q, output reg [1:0] r);
  always @(posedge clk) begin
    if (rst) begin p <= 0; q <= 0; r <= 0; end
    else begin
      case (p) 2'd0: p <= a ? 2'd1 : 2'd0; 2'd1: p <= 2'd0; endcase
      case (q) 2'd0: q <= a ? 2'd1 : 2'd0; 2'd1: q <= 2'd0; endcase
      case (r) 2'd0: r <= a ? 2'd1 : 2'd0; 2'd1: r <= 2'd0; endcase
    end
  end
endmodule
`)
assert.equal(multiTwo.fsms.length, 3, 'three 2-seg FSMs in one always block must all be found')
const literalReset = parseVerilog(`
module m (input clk, rst, a, output reg [1:0] s);
  reg [1:0] sn;
  always @(posedge clk) if (rst) s <= 0; else s <= sn;
  always @(*) case (s) 2'd0: sn = a ? 2'd1 : 2'd0; 2'd1: sn = 2'd0; endcase
endmodule
`)
assert.equal(literalReset.fsms[0].states.length, 2, '0 and 2\'d0 must collapse to one state')
console.log('multi-FSM regressions: OK')


// ---------------------------------------------------------------------------
// Per-edge colours: incident edges differ and the label matches its line
// ---------------------------------------------------------------------------
const colouredDiagram = layoutFsm(fsm)
const incident = new Map()
for (const edge of Array.from(colouredDiagram.edges)) {
  if (edge.colorIndex === undefined) throw new Error('edge has no colour slot')
  for (const node of [edge.from, edge.to]) {
    if (!incident.has(node)) incident.set(node, [])
    incident.get(node).push(edge.colorIndex)
  }
}
for (const [node, slots] of incident) {
  const unique = new Set(slots)
  assert.equal(unique.size, slots.length,
    'incident edges at ' + node + ' reuse a colour slot: ' + JSON.stringify(slots))
}
const customPalette = ['#010101', '#020202', '#030303', '#040404', '#050505', '#060606',
  '#070707', '#080808', '#090909', '#0a0a0a', '#0b0b0b', '#0c0c0c']
const colourSvg = svgDocument(colouredDiagram, {
  colors, selected: '', labels: {}, palette: customPalette,
})
const groups = [...colourSvg.matchAll(/<g class="vfsm-edge[^>]*data-edge="(\d+)"[^>]*>([\s\S]*?)<\/g>/g)]
assert.ok(groups.length >= 3, 'edge groups missing from coloured SVG')
for (const group of groups) {
  const body = group[2]
  const stroke = /stroke:(#[0-9a-f]{6})/.exec(body)
  const fill = /<text class="vfsm-label-text" style="fill:(#[0-9a-f]{6})"/.exec(body)
  if (stroke === null || fill === null) continue
  assert.equal(fill[1], stroke[1], 'edge ' + group[1] + ' label colour differs from its line')
}
assert.ok(!colourSvg.includes('var(--'), 'standalone SVG must not keep palette var() references')
// Numbered labels sit on the edge with a surface-coloured chip (embedded).
const numberedModes = {}
for (const transition of fsm.transitions) numberedModes[transition.from + '\u0000' + transition.to] = 'number'
const embeddedDiagram = layoutFsm(fsm, { labelModes: numberedModes, numberMap: info.numberMap })
const embeddedSvg = svgDocument(embeddedDiagram, {
  colors, selected: '', labels: {}, palette: customPalette, numbered: true,
  numberMap: info.numberMap, edgeModes: numberedModes,
})
assert.ok(embeddedSvg.includes('class="vfsm-label-rect is-number"'), 'numbered chips are not marked as embedded')
assert.ok(!plainSvg.includes('vfsm-label-rect is-number'), 'text chips must keep the bordered style')
console.log('embedded numbering: OK')
// Project file round trip: the project is separate JSON, the Verilog stays pure.
const projectMeta = {
  format: 'dsh-verilog-fsm-project',
  version: 1,
  fileName: 'sample.v',
  mode: 'code',
  numbering: true,
  edgeStyles: { ['IDLE\u0000START']: { color: '#ff0000', dash: 'dashed', width: 2 } },
  nodeOffsets: { ['IDLE']: { x: 20, y: -10 } },
  labelPlacements: { ['IDLE\u0000START']: { percent: 0.3, offset: 12 } },
}
const projectText = serializeProjectFile(generated.code, projectMeta)
assert.ok(projectText.trim().startsWith('{'), 'project file must be separate JSON, not comments in Verilog')
assert.ok(!projectText.includes('@vfsm-project-begin'), 'project file must not use the legacy embedded block')
const projectJson = JSON.parse(projectText)
assert.equal(projectJson.format, 'dsh-verilog-fsm-project')
assert.equal(projectJson.code, generated.code.trim())
assert.equal(projectJson.numbering, true)
assert.equal(projectJson.edgeStyles['IDLE\u0000START'].color, '#ff0000')
const projectRound = parseProjectFile(projectText)
assert.equal(projectRound.kind, 'project')
assert.equal(projectRound.code.trim(), generated.code.trim())
assert.equal(projectRound.metadata.format, 'dsh-verilog-fsm-project')
assert.equal(projectRound.metadata.numbering, true)
assert.equal(projectRound.metadata.nodeOffsets.IDLE.x, 20)
const plainRound = parseProjectFile(generated.code)
assert.equal(plainRound.kind, 'plain')
assert.equal(plainRound.metadata, null)
assert.equal(plainRound.code, generated.code)
// Older `.v` files with an embedded metadata comment remain readable.
const legacyMeta = { ...projectMeta }
const legacyText = generated.code + '\n\n// @vfsm-project-begin\n// '
  + JSON.stringify(legacyMeta, null, 2).split('\n').join('\n// ') + '\n// @vfsm-project-end\n'
const legacyRound = parseProjectFile(legacyText)
assert.equal(legacyRound.kind, 'legacy')
assert.equal(legacyRound.code.trim(), generated.code.trim())
assert.equal(legacyRound.metadata.edgeStyles['IDLE\u0000START'].color, '#ff0000')
console.log('project file round trip: OK')

// Per-edge custom colour / dash / width flow into the SVG and its label.
const styledSvg = svgDocument(diagram, {
  colors, selected: '', labels: {}, palette: customPalette,
  edgeStyles: { ['IDLE\u0000START']: { color: '#ff0000', dash: 'dashed', width: 2 } },
})
assert.ok(styledSvg.includes('stroke:#ff0000;stroke-dasharray:7 5;stroke-width:2'),
  'custom edge style missing from SVG')
const styledGroup = [...styledSvg.matchAll(/<g class="vfsm-edge[^>]*data-edge="(\d+)"[^>]*>([\s\S]*?)<\/g>/g)]
  .find(match => match[2].includes('stroke:#ff0000'))
assert.ok(styledGroup !== undefined, 'styled edge group missing')
assert.ok(styledGroup[2].includes('fill:#ff0000'), 'styled edge label/arrow did not follow the custom colour')
console.log('edge style rendering: OK')
// FSM -> table conversion keeps priority semantics and regenerates the same FSM.
const syncSampleCode = `module sync_demo(input clk, input rst_n, input start, input done, output reg [1:0] state_current);
localparam IDLE = 2'b00, START = 2'b01, RUN = 2'b10, STOP = 2'b11;
reg [1:0] state_next;
always @(posedge clk or negedge rst_n) begin
  if (!rst_n) state_current <= IDLE; else state_current <= state_next;
end
always @(*) begin
  state_next = state_current;
  case (state_current)
    IDLE: if (start) state_next = START;
    START: if (done) state_next = RUN; else state_next = START;
    RUN: if (done) state_next = STOP;
    STOP: state_next = IDLE;
    default: state_next = IDLE;
  endcase
end
endmodule`
const sampleFsm = parseVerilog(syncSampleCode).fsms[0]
const derivedTable = tableFromFsm(sampleFsm)
assert.equal(derivedTable.moduleName, 'sync_demo')
assert.equal(derivedTable.stateVar, 'state_current')
assert.equal(derivedTable.rows.length, 5)
assert.equal(JSON.stringify(derivedTable.rows[1]), JSON.stringify({ from: 'START', cond: 'done', to: 'RUN' }))
assert.equal(JSON.stringify(derivedTable.rows[2]), JSON.stringify({ from: 'START', cond: '', to: 'START' }),
  'inherited else condition should become an empty fallback condition')
const regenerated = generateVerilogFromTable(derivedTable)
const regeneratedFsm = parseVerilog(regenerated.code).fsms[0]
assert.equal(regeneratedFsm.id, sampleFsm.id, 'table round trip must keep the FSM identity so diagram edits survive')
assert.equal(JSON.stringify(tableFromFsm(regeneratedFsm).rows), JSON.stringify(derivedTable.rows),
  'table -> Verilog -> table must be stable')
console.log('fsm/table conversion: OK')
// Repeated negated condition in an if/else chain must not become `x && x`.
const restartCode = `module restart_fsm(input clk, input rst_n, input restart, output reg [1:0] state);
localparam IDLE = 2'd0, RUN = 2'd1, STOP = 2'd2;
reg [1:0] next_state;
always @(posedge clk or negedge rst_n) begin
  if (!rst_n) state <= IDLE; else state <= next_state;
end
always @(*) begin
  next_state = state;
  case (state)
    IDLE: next_state = RUN;
    RUN: next_state = STOP;
    STOP: if (!restart) next_state = IDLE; else if (restart) next_state = RUN;
    default: next_state = IDLE;
  endcase
end
endmodule`
const restartFsm = parseVerilog(restartCode).fsms[0]
const restartLabels = restartFsm.transitions.flatMap(t => Array.from(t.labels))
assert.ok(restartLabels.includes('restart'), 'restart label missing')
assert.ok(restartLabels.includes('!restart'), '!restart label missing')
assert.ok(restartLabels.every(label => !label.includes('restart && restart')),
  'duplicate condition leaked into label: ' + JSON.stringify(restartLabels))
const restartTable = tableFromFsm(restartFsm)
assert.ok(restartTable.rows.every(row => !row.cond.includes('restart && restart')))
console.log('condition dedupe: OK')

// Per-edge shape: straight / rounded / curve.
const shapeKey = 'START\u0000START'
const shapeFsm = parseVerilog(syncSampleCode).fsms[0]
const straightDiagram = layoutFsm(shapeFsm, { edgeShapes: { [shapeKey]: 'straight' } })
const roundedDiagram = layoutFsm(shapeFsm, { edgeShapes: { [shapeKey]: 'rounded' } })
const selfFrom = (diagram) => Array.from(diagram.edges).find(edge => edge.from === 'START' && edge.to === 'START')
assert.ok(selfFrom(straightDiagram).path.includes(' L') && !selfFrom(straightDiagram).path.includes('Q'),
  'straight shape must not use curve commands: ' + selfFrom(straightDiagram).path)
assert.ok(selfFrom(roundedDiagram).path.includes('Q') && selfFrom(roundedDiagram).path.includes('L'),
  'rounded shape must have rounded corners: ' + selfFrom(roundedDiagram).path)
// Switching a multi-segment edge from rounded to curve must regenerate a
// fresh smooth cubic from the anchors instead of smoothing the old corners.
const backKey = 'STOP\u0000IDLE'
const backRounded = layoutFsm(fsm, { edgeShapes: { [backKey]: 'rounded' } })
const backCurve = layoutFsm(fsm, { edgeShapes: { [backKey]: 'curve' } })
const backEdge = (diagram) => Array.from(diagram.edges).find(edge => edge.from === 'STOP' && edge.to === 'IDLE')
const roundedBack = backEdge(backRounded)
const curvedBack = backEdge(backCurve)
assert.ok(roundedBack.points.length >= 4, 'back edge should have multiple rounded segments')
assert.equal((curvedBack.path.match(/C/g) || []).length, 1,
  'curve shape must be one regenerated cubic: ' + curvedBack.path)
assert.ok(curvedBack.points.length > 2 && curvedBack.points.length !== roundedBack.points.length,
  'curve route must be freshly sampled, not the rounded polyline')
assert.deepEqual(curvedBack.startPoint, roundedBack.startPoint)
assert.deepEqual(curvedBack.endPoint, roundedBack.endPoint)
for (const node of backCurve.nodes) {
  if (node.name === 'STOP' || node.name === 'IDLE') continue
  assert.ok(!curvedBack.points.some(point => point.x > node.x + 1 && point.x < node.x + node.width - 1
    && point.y > node.y + 1 && point.y < node.y + node.height - 1),
  'fresh curve crossed state ' + node.name)
}
// Moving a connection point rebuilds the line from the new anchor: rounded
// and straight routes use the fewest bends, curves are freshly generated, and
// none of them may cut through their own endpoint boxes.
const segmentHitsBox = (edge, diagram, name) => {
  const node = diagram.nodes.find(item => item.name === name)
  if (node === undefined) return false
  for (let index = 0; index < edge.points.length - 1; index += 1) {
    const from = edge.points[index]
    const to = edge.points[index + 1]
    for (const ratio of [0.15, 0.35, 0.5, 0.65, 0.85]) {
      const x = from.x + (to.x - from.x) * ratio
      const y = from.y + (to.y - from.y) * ratio
      if (x > node.x + 1 && x < node.x + node.width - 1
        && y > node.y + 1 && y < node.y + node.height - 1) return true
    }
  }
  return false
}
const ownBoxHit = (edge, diagram) => segmentHitsBox(edge, diagram, edge.from) || segmentHitsBox(edge, diagram, edge.to)
const customForward = { IDLE: 0, START: Math.PI / 2 }
for (const shape of ['rounded', 'straight', 'curve']) {
  const moved = layoutFsm(fsm, {
    connectionOffsets: { 'IDLE\u0000START': { fromAngle: customForward.IDLE, toAngle: customForward.START } },
    edgeShapes: { 'IDLE\u0000START': shape },
  })
  const movedEdge = moved.edges.find(edge => edge.from === 'IDLE' && edge.to === 'START')
  assert.equal(ownBoxHit(movedEdge, moved), false, shape + ' route crossed its own endpoint box')
  if (shape === 'rounded') {
    assert.ok(movedEdge.points.length <= 3, 'rounded route from a moved connection point should use minimal bends: ' + movedEdge.points.length)
    assert.ok(movedEdge.path.includes('Q'), 'rounded route should have a rounded corner')
  }
  if (shape === 'curve') {
    assert.ok(movedEdge.path.includes('C') || movedEdge.path.includes('Q'), 'curve route should remain curved')
    assert.ok(!movedEdge.path.includes('L'), 'curve route should not fall back to straight polyline segments: ' + movedEdge.path)
  }
}
for (const shape of ['rounded', 'straight', 'curve']) {
  const moved = layoutFsm(fsm, {
    connectionOffsets: { 'STOP\u0000IDLE': { fromAngle: 0, toAngle: Math.PI } },
    edgeShapes: { 'STOP\u0000IDLE': shape },
  })
  const movedEdge = moved.edges.find(edge => edge.from === 'STOP' && edge.to === 'IDLE')
  assert.equal(ownBoxHit(movedEdge, moved), false, 'back ' + shape + ' route crossed its own endpoint box')
}
console.log('edge shapes: OK')
// Auto layout cleanliness: no edge through a box and no label over another
// edge, another label or a box (including skip/back/self edges).
const cleanRows = [
  { from: 'S0', cond: 'go0', to: 'S2' }, { from: 'S0', cond: 'go1', to: 'S1' },
  { from: 'S1', cond: 'go2', to: 'S4' }, { from: 'S2', cond: 'go3', to: 'S0' },
  { from: 'S2', cond: 'go4', to: 'S5' }, { from: 'S3', cond: 'go5', to: 'S5' },
  { from: 'S4', cond: 'go6', to: 'S3' }, { from: 'S5', cond: 'go7', to: 'S0' },
  { from: 'S5', cond: 'go8', to: 'S2' }, { from: 'S5', cond: 'go9', to: 'S5' },
]
const cleanGenerated = generateVerilogFromTable({ moduleName: 'clean_fsm', stateVar: 'state', clock: 'clk', reset: 'rst_n', rows: cleanRows })
const cleanFsm = parseVerilog(cleanGenerated.code).fsms[0]
const sampleEdgePath = (path) => {
  const tokens = path.match(/[MLQC]|[-\d.]+/g)
  const points = []
  let index = 0
  let cursor = null
  while (index < tokens.length) {
    const command = tokens[index++]
    if (command === 'M' || command === 'L') {
      const x = Number(tokens[index++]); const y = Number(tokens[index++])
      cursor = { x, y }; points.push(cursor)
    } else if (command === 'Q' || command === 'C') {
      const count = command === 'Q' ? 4 : 6
      const numbers = []
      for (let k = 0; k < count; k += 1) numbers.push(Number(tokens[index++]))
      const start = cursor
      const steps = 16
      for (let k = 1; k <= steps; k += 1) {
        const u = k / steps; const v = 1 - u
        if (command === 'Q') {
          points.push({ x: v * v * start.x + 2 * v * u * numbers[0] + u * u * numbers[2],
            y: v * v * start.y + 2 * v * u * numbers[1] + u * u * numbers[3] })
        } else {
          points.push({
            x: v * v * v * start.x + 3 * v * v * u * numbers[0] + 3 * v * u * u * numbers[2] + u * u * u * numbers[4],
            y: v * v * v * start.y + 3 * v * v * u * numbers[1] + 3 * v * u * u * numbers[3] + u * u * u * numbers[5],
          })
        }
      }
      cursor = command === 'Q'
        ? { x: numbers[2], y: numbers[3] }
        : { x: numbers[4], y: numbers[5] }
    } else {
      index += 1
    }
  }
  return points
}
const pathHitsRect = (points, rect, margin) => {
  for (let i = 0; i < points.length; i += 1) {
    const point = points[i]
    if (point.x > rect.x - margin && point.x < rect.x + rect.width + margin
      && point.y > rect.y - margin && point.y < rect.y + rect.height + margin) return true
  }
  return false
}
const nearestPointOnPath = (points, target) => {
  let best = null
  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index]
    const to = points[index + 1]
    const dx = to.x - from.x
    const dy = to.y - from.y
    const lengthSquared = dx * dx + dy * dy || 1
    let ratio = ((target.x - from.x) * dx + (target.y - from.y) * dy) / lengthSquared
    ratio = Math.max(0, Math.min(1, ratio))
    const point = { x: from.x + dx * ratio, y: from.y + dy * ratio }
    const distance = Math.hypot(target.x - point.x, target.y - point.y)
    if (best === null || distance < best.distance) best = { point, distance }
  }
  return best
}
const segmentsCross = (a, b, c, d) => {
  const cross = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x)
  const d1 = cross(c, d, a); const d2 = cross(c, d, b)
  const d3 = cross(a, b, c); const d4 = cross(a, b, d)
  return ((d1 > 0.01 && d2 < -0.01) || (d1 < -0.01 && d2 > 0.01))
    && ((d3 > 0.01 && d4 < -0.01) || (d3 < -0.01 && d4 > 0.01))
}
const layoutLabelIssues = (diagram) => {
  const paths = diagram.edges.map(edge => sampleEdgePath(edge.path))
  const result = { nodeHits: 0, labelNode: 0, labelLabel: 0, labelOtherEdge: 0, labelSeparated: 0, labelOwnLine: 0 }
  diagram.edges.forEach((edge, edgeIndex) => {
    const route = paths[edgeIndex]
    diagram.nodes.forEach((node) => {
      if (edge.from === node.name || edge.to === node.name) return
      const rect = { x: node.x, y: node.y, width: node.width, height: node.height }
      if (pathHitsRect(route, rect, 1)) result.nodeHits += 1
    })
    if (edge.labelRect === null) return
    const label = edge.labelRect
    diagram.nodes.forEach((node) => {
      if (label.x < node.x + node.width && label.x + label.width > node.x
        && label.y < node.y + node.height && label.y + label.height > node.y) result.labelNode += 1
    })
    diagram.edges.forEach((other, otherIndex) => {
      if (otherIndex === edgeIndex) return
      if (otherIndex > edgeIndex && other.labelRect !== null) {
        const b = other.labelRect
        if (label.x < b.x + b.width && label.x + label.width > b.x
          && label.y < b.y + b.height && label.y + label.height > b.y) result.labelLabel += 1
      }
      if (pathHitsRect(paths[otherIndex], label, 1)) result.labelOtherEdge += 1
    })
    if (pathHitsRect(route, label, 1)) result.labelOwnLine += 1
    const center = { x: label.x + label.width / 2, y: label.y + label.height / 2 }
    const nearest = nearestPointOnPath(route, center)
    if (nearest !== null && nearest.distance > 1) {
      const trim = Math.min(6, nearest.distance * 0.5)
      const bridgeEnd = {
        x: nearest.point.x - (nearest.point.x - center.x) / nearest.distance * trim,
        y: nearest.point.y - (nearest.point.y - center.y) / nearest.distance * trim,
      }
      for (let otherIndex = 0; otherIndex < diagram.edges.length; otherIndex += 1) {
        if (otherIndex === edgeIndex) continue
        const otherPath = paths[otherIndex]
        let blocked = false
        for (let index = 0; index < otherPath.length - 1; index += 1) {
          if (segmentsCross(center, bridgeEnd, otherPath[index], otherPath[index + 1])) { blocked = true; break }
        }
        if (blocked) { result.labelSeparated += 1; break }
      }
    }
  })
  return result
}
const assertRoundedCorners = (diagram, label) => {
  for (const edge of diagram.edges) {
    const points = edge.points
    for (let index = 0; index < points.length - 1; index += 1) {
      const dx = Math.abs(points[index + 1].x - points[index].x)
      const dy = Math.abs(points[index + 1].y - points[index].y)
      assert.ok(dx < 0.2 || dy < 0.2,
        `${label}: rounded edge ${edge.from}->${edge.to} has a non-axis segment: ` + JSON.stringify(points))
    }
    for (let index = 1; index < points.length - 1; index += 1) {
      const previous = points[index - 1]
      const corner = points[index]
      const next = points[index + 1]
      const ax = previous.x - corner.x; const ay = previous.y - corner.y
      const bx = next.x - corner.x; const by = next.y - corner.y
      const cosine = (ax * bx + ay * by) / ((Math.hypot(ax, ay) || 1) * (Math.hypot(bx, by) || 1))
      const angle = Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI
      assert.ok(Math.abs(angle - 90) < 1,
        `${label}: corner on ${edge.from}->${edge.to} is ${angle.toFixed(1)} degrees, expected 90`)
    }
  }
}
const cleanDiagram = layoutFsm(cleanFsm)
for (const edge of cleanDiagram.edges) {
  if (edge.from === edge.to || !Array.isArray(edge.points)) continue
  const bends = Math.max(0, edge.points.length - 2)
  assert.ok(bends <= 2, `edge ${edge.from}->${edge.to} has ${bends} bends (limit 2): ` + JSON.stringify(edge.points))
  for (let index = 1; index < edge.points.length - 1; index += 1) {
    const previous = edge.points[index - 1]
    const corner = edge.points[index]
    const next = edge.points[index + 1]
    const ax = previous.x - corner.x; const ay = previous.y - corner.y
    const bx = next.x - corner.x; const by = next.y - corner.y
    const cosine = (ax * bx + ay * by) / ((Math.hypot(ax, ay) || 1) * (Math.hypot(bx, by) || 1))
    const angle = Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI
    assert.ok(angle <= 90.5, `corner on ${edge.from}->${edge.to} is ${angle.toFixed(1)} degrees (limit 90)`)
  }
}
const cleanPaths = cleanDiagram.edges.map(edge => sampleEdgePath(edge.path))
cleanDiagram.edges.forEach((edge, edgeIndex) => {
  cleanDiagram.nodes.forEach((node) => {
    if (edge.from === node.name || edge.to === node.name) return
    assert.ok(!pathHitsRect(cleanPaths[edgeIndex], { x: node.x, y: node.y, width: node.width, height: node.height }, 1),
      `edge ${edge.from}->${edge.to} cuts through box ${node.name}`)
  })
  assert.ok(edge.labelRect !== null, `edge ${edge.from}->${edge.to} lost its label`)
  cleanDiagram.nodes.forEach((node) => {
    assert.ok(!pathHitsRect([{ x: edge.labelRect.x, y: edge.labelRect.y }], { x: node.x, y: node.y, width: node.width, height: node.height }, -edge.labelRect.width),
      'label overlaps a box')
    const rect = { x: node.x, y: node.y, width: node.width, height: node.height }
    assert.ok(!(edge.labelRect.x < rect.x + rect.width && edge.labelRect.x + edge.labelRect.width > rect.x
      && edge.labelRect.y < rect.y + rect.height && edge.labelRect.y + edge.labelRect.height > rect.y),
      `label on ${edge.from}->${edge.to} overlaps box ${node.name}`)
  })
  cleanDiagram.edges.forEach((other, otherIndex) => {
    if (otherIndex === edgeIndex) return
    if (other.labelRect !== null) {
      const a = edge.labelRect; const b = other.labelRect
      assert.ok(!(a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y),
        `labels overlap: ${edge.from}->${edge.to} and ${other.from}->${other.to}`)
    }
    assert.ok(!pathHitsRect(cleanPaths[otherIndex], edge.labelRect, 1),
      `label on ${edge.from}->${edge.to} overlaps edge ${other.from}->${other.to}`)
  })
})
console.log('auto layout cleanliness: OK')

// Star-system layout: the state with the most connections sits at the
// center; states with fewer connections orbit farther out; reset is not
// counted and must not pull a state to the center.
const starFsm = {
  id: 'star:s', moduleName: 'star', stateVar: 's', nextVar: 'sn', style: 'three',
  clock: 'clk', resetSignal: 'rst', resetCondition: 'rst', resetState: 'F',
  states: ['A', 'B', 'C', 'D', 'E', 'F'].map(name => ({ name, encoding: '' })),
  transitions: [
    { from: 'A', to: 'B', labels: [] }, { from: 'A', to: 'C', labels: [] },
    { from: 'A', to: 'D', labels: [] }, { from: 'A', to: 'E', labels: [] },
    { from: 'B', to: 'C', labels: [] }, { from: 'C', to: 'D', labels: [] },
    { from: 'D', to: 'E', labels: [] }, { from: 'E', to: 'F', labels: [] },
    { from: 'F', to: 'B', labels: [] },
  ],
  warnings: [],
}
const starDiagram = layoutFsm(starFsm, { layoutStyle: 'star' })
assert.ok(Number.isFinite(starDiagram.width) && Number.isFinite(starDiagram.height))
assert.ok(starDiagram.nodes.every(node => Number.isFinite(node.x) && Number.isFinite(node.y)))
const starNode = (name) => starDiagram.nodes.find(node => node.name === name)
const starDistance = (name) => {
  const node = starNode(name)
  const center = starNode('A')
  return Math.hypot(node.x + node.width / 2 - center.x - center.width / 2,
    node.y + node.height / 2 - center.y - center.height / 2)
}
assert.ok(starDistance('B') > 200, 'ring states must be placed around the center')
assert.ok(starDistance('F') > starDistance('B') + 100,
  'the lower-degree state must orbit farther out: ' + starDistance('F').toFixed(1) + ' vs ' + starDistance('B').toFixed(1))
for (const name of ['C', 'D', 'E']) {
  assert.ok(Math.abs(starDistance(name) - starDistance('B')) < 2,
    'states with the same degree should share a ring: ' + name)
}
assert.equal(starDiagram.resetNode.name, 'F', 'reset state must not be treated as the center')
// Star layout (and its rounded variant) stays clean.
const starCleanDiagram = layoutFsm(cleanFsm, { layoutStyle: 'star' })
assert.deepEqual(layoutLabelIssues(starCleanDiagram),
  { nodeHits: 0, labelNode: 0, labelLabel: 0, labelOtherEdge: 0, labelSeparated: 0, labelOwnLine: 0 })
const allRoundedShapes = {}
for (const edge of cleanDiagram.edges) allRoundedShapes[edge.from + '\u0000' + edge.to] = 'rounded'
const roundedCleanDiagram = layoutFsm(cleanFsm, { edgeShapes: allRoundedShapes })
assert.deepEqual(layoutLabelIssues(roundedCleanDiagram),
  { nodeHits: 0, labelNode: 0, labelLabel: 0, labelOtherEdge: 0, labelSeparated: 0, labelOwnLine: 0 })
assertRoundedCorners(roundedCleanDiagram, 'layered all-rounded')
const allCurveShapes = {}
for (const edge of cleanDiagram.edges) allCurveShapes[edge.from + '\u0000' + edge.to] = 'curve'
const allCurveDiagram = layoutFsm(cleanFsm, { edgeShapes: allCurveShapes })
for (const edge of allCurveDiagram.edges) {
  assert.equal(edge.path.includes('L'), false, 'all-curve edge contains a straight segment: ' + edge.path)
  assert.ok(edge.path.includes('C') || edge.path.includes('Q'), 'all-curve edge is not curved: ' + edge.path)
}
const starRoundedDiagram = layoutFsm(cleanFsm, { layoutStyle: 'star', edgeShapes: allRoundedShapes })
assert.deepEqual(layoutLabelIssues(starRoundedDiagram),
  { nodeHits: 0, labelNode: 0, labelLabel: 0, labelOtherEdge: 0, labelSeparated: 0, labelOwnLine: 0 })
assertRoundedCorners(starRoundedDiagram, 'star all-rounded')
console.log('star layout + rounded 90-degree corners: OK')

// Automatic connection points must be distinct on every state boundary
// (including the reset arrow's point on the reset state).
const anchorIssues = (diagram) => {
  const seen = new Map()
  const add = (name, point, tag) => {
    const key = name + ':' + point.x.toFixed(1) + ',' + point.y.toFixed(1)
    if (!seen.has(key)) seen.set(key, [])
    seen.get(key).push(tag)
  }
  for (const edge of diagram.edges) {
    add(edge.from, edge.startPoint, edge.from + '->' + edge.to + ' start')
    add(edge.to, edge.endPoint, edge.from + '->' + edge.to + ' end')
  }
  const issues = []
  for (const [key, tags] of seen) {
    if (tags.length > 1) issues.push(key + ' shared by ' + tags.join(' / '))
  }
  if (diagram.resetNode !== null) {
    const node = diagram.resetNode
    const centerX = node.x + node.width / 2
    for (const edge of diagram.edges) {
      for (const [name, point] of [[edge.from, edge.startPoint], [edge.to, edge.endPoint]]) {
        if (name === node.name && Math.abs(point.y - node.y) < 8 && Math.abs(point.x - centerX) < 1) {
          issues.push('reset arrow point overlaps ' + edge.from + '->' + edge.to)
        }
      }
    }
  }
  return issues
}
assert.deepEqual(anchorIssues(cleanDiagram), [])
assert.deepEqual(anchorIssues(starCleanDiagram), [])
assert.deepEqual(anchorIssues(starRoundedDiagram), [])
const fanRows = [
  { from: 'S0', cond: 'c1', to: 'S1' }, { from: 'S0', cond: 'c2', to: 'S2' },
  { from: 'S0', cond: 'c3', to: 'S3' }, { from: 'S0', cond: 'c4', to: 'S4' },
  { from: 'S0', cond: 'c5', to: 'S5' },
]
const fanGenerated = generateVerilogFromTable({
  moduleName: 'fan_out', stateVar: 'state', clock: 'clk', reset: 'rst_n', rows: fanRows,
})
const fanDiagram = layoutFsm(parseVerilog(fanGenerated.code).fsms[0])
assert.deepEqual(anchorIssues(fanDiagram), [])
const fanStarts = fanDiagram.edges.filter(edge => edge.from === 'S0').map(edge => edge.startPoint.x.toFixed(1))
assert.equal(new Set(fanStarts).size, fanStarts.length, 'fan-out edges must leave the box at distinct points: ' + JSON.stringify(fanStarts))
console.log('distinct connection points: OK')

// Back/long routes are distributed over both outside channels instead of
// clustering every automatic detour on one side of a single-column FSM.
const balanceRows = [
  { from: 'S0', cond: 'g0', to: 'S1' }, { from: 'S1', cond: 'g1', to: 'S2' },
  { from: 'S2', cond: 'g2', to: 'S3' }, { from: 'S3', cond: 'g3', to: 'S4' },
  { from: 'S4', cond: 'g4', to: 'S5' },
  { from: 'S4', cond: 'b1', to: 'S0' }, { from: 'S4', cond: 'b2', to: 'S2' },
  { from: 'S5', cond: 'b3', to: 'S0' }, { from: 'S5', cond: 'b4', to: 'S1' },
]
const balanceGenerated = generateVerilogFromTable({ moduleName: 'balance_fsm', stateVar: 'state', clock: 'clk', reset: 'rst_n', rows: balanceRows })
const balanceDiagram = layoutFsm(parseVerilog(balanceGenerated.code).fsms[0])
const balanceMinX = Math.min(...balanceDiagram.nodes.map(node => node.x))
const balanceMaxX = Math.max(...balanceDiagram.nodes.map(node => node.x + node.width))
let usedLeftChannel = false
let usedRightChannel = false
for (const edge of balanceDiagram.edges) {
  const minX = Math.min(...edge.points.map(point => point.x))
  const maxX = Math.max(...edge.points.map(point => point.x))
  if (minX < balanceMinX - 8) usedLeftChannel = true
  if (maxX > balanceMaxX + 8) usedRightChannel = true
}
assert.equal(usedLeftChannel && usedRightChannel, true,
  'automatic detours should be balanced over both sides; left=' + usedLeftChannel + ' right=' + usedRightChannel)
console.log('balanced channel sides: OK')

// if/else branches carry a priority number instead of repeating negations.
const priorityCode = `module prio_fsm(input clk, input rst_n, input a, input b, input c, output reg [1:0] state);
localparam A = 2'd0, B = 2'd1, C = 2'd2;
reg [1:0] next;
always @(posedge clk or negedge rst_n) if (!rst_n) state <= A; else state <= next;
always @(*) begin
  next = state;
  case (state)
    A: begin
      if (a) next = B;
      else if (b) next = C;
      else if (c) next = B;
      else next = A;
    end
    B: next = C;
    C: next = A;
    default: next = A;
  endcase
end
endmodule`
const priorityFsm = parseVerilog(priorityCode).fsms[0]
const priorityEdge = (from, to) => priorityFsm.transitions.find(edge => edge.from === from && edge.to === to)
assert.deepEqual(Array.from(priorityEdge('A', 'B').labels), ['a', 'c'])
assert.deepEqual(Array.from(priorityEdge('A', 'B').labelPriorities), [1, 3])
assert.deepEqual(Array.from(priorityEdge('A', 'C').labels), ['b'])
assert.deepEqual(Array.from(priorityEdge('A', 'C').labelPriorities), [2])
assert.equal(priorityEdge('A', 'A').unconditionalPriority, 4)
assert.deepEqual(Array.from(edgeDisplayLabels(priorityEdge('A', 'B'))), ['a', '3: c'])
assert.deepEqual(Array.from(edgeDisplayLabels(priorityEdge('A', 'A'))), ['4'])
assert.deepEqual(Array.from(edgeDisplayLabels({ labels: ['c'], labelPriorities: [2] }, { numbers: [9] })), ['9: c'],
  'text labels must show the table row index when it differs from the per-state priority')
assert.deepEqual(Array.from(edgeDisplayLabels({ labels: [], unconditionalPriority: 2 }, { fallback: 7 })), ['7'],
  'fallback labels must show the table row index')
const rowProbe = generateVerilogFromTable({
  moduleName: 'row_probe', stateVar: 'state', clock: 'clk', reset: 'rst_n',
  rows: [
    { from: 'A', cond: 'a', to: 'B' },
    { from: 'B', cond: 'x', to: 'C' },
    { from: 'B', cond: '', to: 'B' },
  ],
})
const rowProbeFsm = parseVerilog(rowProbe.code).fsms[0]
const rowProbeInfo = buildConditionNumbering(rowProbeFsm)
assert.equal(rowProbeInfo.fallbackNumbers['B\u0000B'], 3)
assert.equal(rowProbeFsm.transitions.find(edge => edge.from === 'B' && edge.to === 'B').unconditionalPriority, 2)
assert.deepEqual(Array.from(edgeDisplayLabels(
  rowProbeFsm.transitions.find(edge => edge.from === 'B' && edge.to === 'B'),
  { fallback: rowProbeInfo.fallbackNumbers['B\u0000B'] },
)), ['3'], 'lower-priority fallback must display its table row index, not its per-state priority')
const priorityRows = tableFromFsm(priorityFsm).rows
assert.equal(JSON.stringify(priorityRows), JSON.stringify([
  { from: 'A', cond: 'a', to: 'B' },
  { from: 'A', cond: 'b', to: 'C' },
  { from: 'A', cond: 'c', to: 'B' },
  { from: 'A', cond: '', to: 'A' },
  { from: 'B', cond: '', to: 'C' },
  { from: 'C', cond: '', to: 'A' },
]), 'table rows must follow branch priority, not target grouping')
// A new conditional branch added after an existing else must sort ahead of it.
const branchOrder = [
  { from: 'A', to: 'B', labels: ['a'], labelPriorities: [1] },
  { from: 'A', to: 'C', labels: [], unconditionalPriority: 2 },
  { from: 'A', to: 'D', labels: ['b'], labelPriorities: [3] },
]
normalizeTransitionPriorities(branchOrder)
assert.equal(branchOrder[0].labelPriorities[0], 1)
assert.equal(branchOrder[2].labelPriorities[0], 2)
assert.equal(branchOrder[1].unconditionalPriority, 3, 'else must stay the final branch')
const branchFsm = {
  id: 't:A', moduleName: 't', stateVar: 'state',
  states: ['A', 'B', 'C', 'D'].map(name => ({ name, encoding: '' })),
  transitions: branchOrder,
}
assert.equal(JSON.stringify(Array.from(tableFromFsm(branchFsm).rows, row => row.cond + ':' + row.to)), JSON.stringify(['a:B', 'b:D', ':C']),
  'table order must put a newly added conditional branch ahead of the fallback')
const priorityInfo = buildConditionNumbering(priorityFsm)
assert.deepEqual(Array.from(priorityInfo.legend, item => item.number + ':' + item.label),
  ['1:a', '2:b', '3:c', '4:else', '5:else', '6:else'])
assert.deepEqual(JSON.parse(JSON.stringify(priorityInfo.edgeNumbers)), {
  'A\u0000B': [1, 3],
  'A\u0000C': [2],
})
assert.equal(priorityInfo.fallbackNumbers['A\u0000A'], 4)
const priorityGenerated = generateVerilogFromTable({
  ...tableFromFsm(priorityFsm),
  states: ['A', 'B', 'C'],
})
assert.ok(priorityGenerated.code.includes('if (a) state_next = B;'))
assert.ok(priorityGenerated.code.includes('else if (b) state_next = C;'))
assert.ok(priorityGenerated.code.includes('else if (c) state_next = B;'))
assert.ok(priorityGenerated.code.includes('else state_next = A;'))
const priorityRoundtrip = parseVerilog(priorityGenerated.code).fsms[0]
assert.equal(JSON.stringify(tableFromFsm(priorityRoundtrip).rows), JSON.stringify(priorityRows),
  'priority-ordered table must survive Verilog regeneration')
console.log('branch priorities + table indexes: OK')

// A top-level if around the state case is a reset-priority override and is
// drawn with the same start arrow / reset styling as an asynchronous reset.
const guardCode = `module guard_fsm (input clk, input rst_n, input a, input start, input done, output reg [1:0] state_current);
  localparam [1:0] IDLE = 2'b00, START = 2'b01, RUN = 2'b10, STOP = 2'b11;
  reg [1:0] state_next;
  always @(posedge clk or negedge rst_n) if (!rst_n) state_current <= IDLE; else state_current <= state_next;
  always @(*) begin
    if (a)
      state_next = RUN;
    else begin
      case (state_current)
        IDLE: begin if (start) state_next = START; end
        START: begin if (done) state_next = RUN; else state_next = START; end
        RUN: begin if (done) state_next = STOP; end
        STOP: begin state_next = IDLE; end
        default: state_next = IDLE;
      endcase
    end
  end
endmodule`
const guardFsm = parseVerilog(guardCode).fsms[0]
assert.equal(JSON.stringify(guardFsm.priorityResets), JSON.stringify([{ condition: 'a', state: 'RUN' }]))
assert.equal(guardFsm.resetState, 'IDLE')
assert.equal(guardFsm.resetSignal, 'rst_n')
const guardDiagram = layoutFsm(guardFsm)
assert.equal(JSON.stringify(Array.from(guardDiagram.resetNodes, node => node.name)), JSON.stringify(['IDLE', 'RUN']))
assert.equal(guardDiagram.nodes.find(node => node.name === 'RUN').reset, true)
assert.equal(guardDiagram.nodes.find(node => node.name === 'IDLE').reset, true)
const guardSvg = svgDocument(guardDiagram, { colors, selected: '', labels: { reset: 'reset', diagram: 'diagram' } })
assert.equal((guardSvg.match(/<circle class="vfsm-start-dot"/g) || []).length, 2,
  'async reset and priority override should each draw a start arrow')
assert.equal((guardSvg.match(/class="vfsm-node is-reset"/g) || []).length, 2,
  'both reset-priority targets should use reset styling')
assert.ok(guardSvg.includes('vfsm-guard-label-text'), 'reset/set arrows should carry visible names')
const visibleGuardLabels = Array.from(
  guardSvg.matchAll(/<text class="vfsm-guard-label-text"[^>]*>([^<]*)<\/text>/g),
  match => match[1],
)
assert.equal(JSON.stringify(visibleGuardLabels), JSON.stringify([
  guardFsm.resetCondition || guardFsm.resetSignal || '',
  ...guardFsm.priorityResets.map(guard => guard.condition),
]), 'reset/set labels should show only the if-condition names')
// Guard-only FSM: the priority target becomes the layout root exactly as if it
// were the reset state.
const guardOnlyCode = guardCode.replace(
  'always @(posedge clk or negedge rst_n) if (!rst_n) state_current <= IDLE; else state_current <= state_next;',
  'always @(posedge clk) state_current <= state_next;')
const guardOnlyFsm = parseVerilog(guardOnlyCode).fsms[0]
assert.equal(guardOnlyFsm.resetState, null)
assert.equal(JSON.stringify(guardOnlyFsm.priorityResets), JSON.stringify([{ condition: 'a', state: 'RUN' }]))
const guardOnlyDiagram = layoutFsm(guardOnlyFsm)
assert.equal(guardOnlyDiagram.resetNode.name, 'RUN')
assert.equal(guardOnlyDiagram.resetNodes.length, 1)
assert.equal(guardOnlyDiagram.nodes.find(node => node.name === 'RUN').rank, 0,
  'priority override target should be laid out as the root, like an async reset')
// Two-segment style: a top-level if inside the clocked case block is also a
// reset-priority override.
const twoGuardCode = `module two_guard (input clk, input a, input go, output reg [1:0] s);
  localparam S0 = 2'd0, S1 = 2'd1, S2 = 2'd2;
  always @(posedge clk) begin
    if (a) s <= S2;
    else begin
      case (s)
        S0: if (go) s <= S1;
        S1: s <= S2;
        S2: s <= S0;
        default: s <= S0;
      endcase
    end
  end
endmodule`
const twoGuardFsm = parseVerilog(twoGuardCode).fsms[0]
assert.equal(twoGuardFsm.style, 'two')
assert.equal(JSON.stringify(twoGuardFsm.priorityResets), JSON.stringify([{ condition: 'a', state: 'S2' }]))
assert.equal(layoutFsm(twoGuardFsm).resetNode.name, 'S2')
// Three-segment clocked synchronous set with a non-reset signal name.
const clockSetCode = `module clock_set (input clk, input a, input start, input done, output reg [1:0] state_current);
  localparam [1:0] IDLE = 2'b00, START = 2'b01, RUN = 2'b10, STOP = 2'b11;
  reg [1:0] state_next;
  always @(posedge clk) begin
    if (a) state_current <= RUN;
    else state_current <= state_next;
  end
  always @(*) begin
    state_next = state_current;
    case (state_current)
      IDLE: if (start) state_next = START;
      START: begin if (done) state_next = RUN; else state_next = START; end
      RUN: if (done) state_next = STOP;
      STOP: state_next = IDLE;
      default: state_next = IDLE;
    endcase
  end
endmodule`
const clockSetFsm = parseVerilog(clockSetCode).fsms[0]
assert.equal(clockSetFsm.resetState, null)
assert.equal(JSON.stringify(clockSetFsm.priorityResets), JSON.stringify([{ condition: 'a', state: 'RUN' }]))
const clockSetDiagram = layoutFsm(clockSetFsm)
assert.equal(clockSetDiagram.resetNode.name, 'RUN')
assert.equal(clockSetDiagram.resetNodes.length, 1)
assert.equal(clockSetDiagram.nodes.find(node => node.name === 'RUN').rank, 0)
// A reset followed by an else-if set in the clocked block keeps both arrows.
const chainGuardCode = `module chain_guard (input clk, input rst, input set, input start, input done, output reg [1:0] s);
  localparam [1:0] IDLE = 2'b00, START = 2'b01, RUN = 2'b10, STOP = 2'b11;
  reg [1:0] sn;
  always @(posedge clk) begin
    if (rst) s <= IDLE;
    else if (set) s <= RUN;
    else s <= sn;
  end
  always @(*) begin
    sn = s;
    case (s)
      IDLE: if (start) sn = START;
      START: begin if (done) sn = RUN; else sn = START; end
      RUN: if (done) sn = STOP;
      STOP: sn = IDLE;
      default: sn = IDLE;
    endcase
  end
endmodule`
const chainGuardFsm = parseVerilog(chainGuardCode).fsms[0]
assert.equal(chainGuardFsm.resetState, 'IDLE')
assert.equal(JSON.stringify(chainGuardFsm.priorityResets), JSON.stringify([{ condition: 'set', state: 'RUN' }]))
assert.equal(JSON.stringify(Array.from(layoutFsm(chainGuardFsm).resetNodes, node => node.name)), JSON.stringify(['IDLE', 'RUN']))
// A reset-less FSM that only has a priority branch must round-trip through the
// table model without inventing an async reset port or reset arrow.
const guardOnlyTable = tableFromFsm(guardOnlyFsm)
assert.equal(guardOnlyTable.resetEnabled, false)
assert.equal(JSON.stringify(guardOnlyTable.priorityResets), JSON.stringify([{ condition: 'a', state: 'RUN' }]))
const guardOnlyGenerated = generateVerilogFromTable(guardOnlyTable)
assert.equal(guardOnlyGenerated.code.includes('negedge'), false, 'guard-only FSM should not get an async reset port')
assert.equal(guardOnlyGenerated.code.includes('if (a) state_next = RUN;'), true)
const guardOnlyRoundtrip = parseVerilog(guardOnlyGenerated.code).fsms[0]
assert.equal(guardOnlyRoundtrip.resetState, null)
assert.equal(JSON.stringify(guardOnlyRoundtrip.priorityResets), JSON.stringify([{ condition: 'a', state: 'RUN' }]))
// Editing a guard target/condition in the table model must emit the new guard.
const movedGuardGenerated = generateVerilogFromTable({
  ...guardOnlyTable,
  priorityResets: [{ condition: 'set', state: 'STOP' }],
})
assert.equal(movedGuardGenerated.code.includes('input  wire set'), true, 'guard condition signal missing from ports')
assert.equal(movedGuardGenerated.code.includes('if (set) state_next = STOP;'), true)
const movedGuardFsm = parseVerilog(movedGuardGenerated.code).fsms[0]
assert.equal(movedGuardFsm.resetState, null)
assert.equal(JSON.stringify(movedGuardFsm.priorityResets), JSON.stringify([{ condition: 'set', state: 'STOP' }]))
// Async reset and priority guard survive together through table generation.
const asyncGuardTable = tableFromFsm(guardFsm)
assert.equal(asyncGuardTable.resetEnabled, true)
const asyncGuardGenerated = generateVerilogFromTable(asyncGuardTable)
const asyncGuardRoundtrip = parseVerilog(asyncGuardGenerated.code).fsms[0]
assert.equal(asyncGuardRoundtrip.resetState, 'IDLE')
assert.equal(JSON.stringify(asyncGuardRoundtrip.priorityResets), JSON.stringify([{ condition: 'a', state: 'RUN' }]))
assert.equal(asyncGuardGenerated.code.includes('always @(posedge clk or negedge rst_n)'), true)
assert.equal(asyncGuardGenerated.code.includes('if (a) state_next = RUN;'), true)
// Reset/set arrows have editable geometry: target connection angle, start
// anchor offset and shaft bend; defaults stay centered above the target box.
const movedGuards = layoutFsm(guardFsm, {
  guardLayouts: {
    reset: { toAngle: 0, startOffset: { x: 20, y: 10 }, routeOffset: { x: 10, y: 6 } },
    p0: { toAngle: Math.PI / 2 },
  },
})
const movedResetGuard = movedGuards.startGuards.find(guard => guard.kind === 'reset')
const movedPriorityGuard = movedGuards.startGuards.find(guard => guard.kind === 'priority')
const movedIdle = movedGuards.nodes.find(node => node.name === 'IDLE')
const movedRun = movedGuards.nodes.find(node => node.name === 'RUN')
assert.ok(movedResetGuard.start.x > movedIdle.x + movedIdle.width / 2 + 15,
  'custom reset start anchor should move relative to the default dot')
assert.ok(Math.abs(movedResetGuard.start.y - (movedIdle.y - 24)) < 1)
assert.ok(Math.abs(movedResetGuard.end.x - (movedIdle.x + movedIdle.width + 5)) < 1,
  'custom reset connection angle should attach to the right side of the box')
assert.ok(Math.abs(movedResetGuard.end.y - (movedIdle.y + movedIdle.height / 2)) < 1)
assert.ok(movedResetGuard.path.includes('Q'), 'custom shaft bend should generate a curved reset line')
assert.ok(Math.abs(movedPriorityGuard.end.x - (movedRun.x + movedRun.width / 2)) < 1)
assert.ok(Math.abs(movedPriorityGuard.end.y - (movedRun.y + movedRun.height + 5)) < 1,
  'priority guard connection point should attach to the chosen side')
const defaultGuards = layoutFsm(guardFsm)
const defaultResetGuard = defaultGuards.startGuards.find(guard => guard.kind === 'reset')
const defaultIdle = defaultGuards.nodes.find(node => node.name === 'IDLE')
assert.ok(Math.abs(defaultResetGuard.start.x - (defaultIdle.x + defaultIdle.width / 2)) < 1)
assert.ok(Math.abs(defaultResetGuard.start.y - (defaultIdle.y - 34)) < 1)
assert.ok(Math.abs(defaultResetGuard.end.y - (defaultIdle.y - 3)) < 1)
assert.equal(defaultResetGuard.path.includes('Q'), false)
const defaultStartGuardGeometry = defaultGuards.startGuards.every(guard => guard.path.startsWith('M'))
assert.equal(defaultStartGuardGeometry, true)
for (const guard of defaultGuards.startGuards) {
  if (guard.label === null || guard.label === undefined) continue
  for (const node of defaultGuards.nodes) {
    assert.equal(guard.label.x >= node.x && guard.label.x <= node.x + node.width
      && guard.label.y >= node.y && guard.label.y <= node.y + node.height, false,
    'reset/set label should not sit inside a state box')
  }
}
const namedGuards = layoutFsm(guardFsm)
const namedPriorityGuard = namedGuards.startGuards.find(guard => guard.kind === 'priority')
const namedResetGuard = namedGuards.startGuards.find(guard => guard.kind === 'reset')
assert.equal(namedPriorityGuard.labelText, 'a')
assert.equal(namedResetGuard.labelText, guardFsm.resetCondition || guardFsm.resetSignal || '')
assert.equal(namedGuards.startGuards.every(guard => guard.labelText === '' || !/^(reset|Priority|复位|优先)\b/.test(guard.labelText)), true,
  'reset/set labels must not add extra type words')
console.log('priority reset guard: OK')

// Long condition text defaults to its table row number; short labels stay text.
const longNumberCode = `module long_number_fsm(input clk, input rst_n, input very_long_condition_alpha, input very_long_condition_beta, output reg [1:0] state);
localparam A = 2'd0, B = 2'd1;
reg [1:0] next;
always @(posedge clk or negedge rst_n) if (!rst_n) state <= A; else state <= next;
always @(*) begin
  next = state;
  case (state)
    A: if (very_long_condition_alpha && very_long_condition_beta) next = B; else next = A;
    B: next = A;
  endcase
end
endmodule`
const longNumberFsm = parseVerilog(longNumberCode).fsms[0]
const autoModes = edgeModeMap(longNumberFsm, false, {})
assert.equal(autoModes['A\u0000B'], 'number', 'long condition text should default to a number')
assert.equal(autoModes['A\u0000A'], 'text')
assert.equal(autoModes['B\u0000A'], 'text')
const longNumberInfo = buildConditionNumbering(longNumberFsm)
const autoLegend = legendForEdgeModes(longNumberFsm, longNumberInfo, autoModes)
assert.deepEqual(Array.from(autoLegend, item => item.number), [1])
const autoDiagram = layoutFsm(longNumberFsm, {
  labelModes: autoModes,
  edgeNumbers: longNumberInfo.edgeNumbers,
  fallbackNumbers: longNumberInfo.fallbackNumbers,
})
const autoSvg = svgDocument(autoDiagram, {
  colors, selected: '', labels: { reset: 'reset', diagram: 'diagram', legend: 'Conditions' },
  edgeModes: autoModes, edgeNumbers: longNumberInfo.edgeNumbers,
  fallbackNumbers: longNumberInfo.fallbackNumbers, legend: autoLegend,
})
assert.ok(autoSvg.includes('class="vfsm-legend"'), 'auto-numbered edges must show the legend')
const autoEdgeLabels = [...autoSvg.matchAll(/<text class="vfsm-label-text"[^>]*>([^<]*)</g)].map(match => match[1])
assert.ok(autoEdgeLabels.includes('1'), 'long edge should display row number 1: ' + JSON.stringify(autoEdgeLabels))
assert.ok(autoEdgeLabels.every(label => !label.includes('very_long')), 'edge itself must not repeat the long text')
console.log('auto number for long conditions: OK')

// Full condition text: nothing is truncated with an ellipsis.
const longCondition = 'very_long_condition_alpha && very_long_condition_beta && very_long_condition_gamma'
const longRows = [
  { from: 'IDLE', cond: longCondition, to: 'RUN' },
  { from: 'RUN', cond: 'done', to: 'IDLE' },
]
const longGenerated = generateVerilogFromTable({
  moduleName: 'long_label_fsm', stateVar: 'state', clock: 'clk', reset: 'rst_n', rows: longRows,
})
const longFsm = parseVerilog(longGenerated.code).fsms[0]
const longDiagram = layoutFsm(longFsm)
const longEdge = longDiagram.edges.find(edge => edge.from === 'IDLE' && edge.to === 'RUN')
assert.equal(longEdge.label, longCondition, 'edge label lost condition text')
assert.ok(longEdge.labelRect.height > 20, 'long condition should wrap into several lines')
const longSvg = svgDocument(longDiagram, { colors, selected: '', labels: { reset: 'reset', diagram: 'diagram', legend: 'Conditions' } })
assert.ok(!longSvg.includes('…'), 'condition text must not be truncated with an ellipsis')
for (const piece of ['very_long_condition_alpha', 'very_long_condition_beta', 'very_long_condition_gamma']) {
  assert.ok(longSvg.includes(piece), 'rendered SVG lost part of the condition: ' + piece)
}
const wrappedChunks = internals.wrapLabel('x'.repeat(60), 10)
assert.equal(wrappedChunks.join(''), 'x'.repeat(60), 'wrapLabel must keep every character')
assert.ok(!wrappedChunks.some(line => line.includes('…')), 'wrapLabel must not insert an ellipsis')
const selfRoundedPoints = selfFrom(roundedDiagram).points
for (let index = 0; index < selfRoundedPoints.length - 1; index += 1) {
  const dx = Math.abs(selfRoundedPoints[index + 1].x - selfRoundedPoints[index].x)
  const dy = Math.abs(selfRoundedPoints[index + 1].y - selfRoundedPoints[index].y)
  assert.ok(dx < 0.2 || dy < 0.2, 'rounded self-loop must only use 90-degree corners')
}
// Switching a straight edge to "curve" makes it actually curve.
const starSample = layoutFsm(cleanFsm, { layoutStyle: 'star' })
const straightStarEdge = starSample.edges.find(edge => edge.from === 'S0' && edge.to === 'S1')
assert.ok(straightStarEdge !== undefined)
assert.ok(!straightStarEdge.path.includes('Q') && !straightStarEdge.path.includes('C'),
  'default star edge should be straight: ' + straightStarEdge.path)
const curvedStar = layoutFsm(cleanFsm, { layoutStyle: 'star', edgeShapes: { 'S0\u0000S1': 'curve' } })
const curvedStarEdge = curvedStar.edges.find(edge => edge.from === 'S0' && edge.to === 'S1')
assert.ok(curvedStarEdge.path.includes(' Q'), 'curve shape must ignore the straight geometry: ' + curvedStarEdge.path)
assert.ok(curvedStarEdge.points.length > 2, 'curve shape should sample a curved route')
console.log('full labels + curve shape: OK')
console.log('edge colours: OK')
console.log('ALL FEATURE TESTS PASSED (incl. edge colours)')

// ---------------------------------------------------------------------------
// Review round 2 defect regressions
// ---------------------------------------------------------------------------
// A. bit-select on the next-state left-hand side must not lose transitions.
const bitLhs = parseVerilog(`
module bl (input clk, rst, a, output reg [3:0] s);
  reg [3:0] sn;
  always @(posedge clk) if (rst) s <= 0; else s <= sn;
  always @(*) begin case (s[1:0])
    2'd0: sn[1:0] = a ? 2'd1 : 2'd0;
    2'd1: sn[1:0] = 2'd0;
  endcase end
endmodule
`)
assert.equal(bitLhs.fsms.length, 1, 'bit-select LHS must still find the FSM')
assert.equal(bitLhs.fsms[0].transitions.length, 3, 'bit-select LHS must not lose transitions')

// B. Keyword / leading-$ names are escaped.
assert.ok(sanitizeIdentifier('default', 'S') !== 'default', 'keyword must be escaped')
assert.ok(!sanitizeIdentifier('$foo', 'S').startsWith('$'), 'leading $ must not survive')
const keywordStates = generateVerilogFromTable({
  moduleName: 'kw', stateVar: 's', clock: 'clk', reset: 'rst_n',
  rows: [{ from: 'default', cond: 'a', to: 'casez' }, { from: 'casez', cond: '', to: 'default' }],
})
assert.ok(keywordStates.code.includes('default_'), 'keyword state must be escaped in generated code')
assert.ok(keywordStates.code.includes('casez_'), 'keyword state must be escaped in generated code')

// C. Name collisions are resolved with a warning.
const collided = generateVerilogFromTable({
  moduleName: 'm', stateVar: 'clk', clock: 'clk', reset: 'rst_n',
  rows: [{ from: 'A', cond: '', to: 'B' }, { from: 'B', cond: '', to: 'A' }],
})
assert.ok(collided.warnings.some((warning) => warning.code === 'warnRenamed'), 'collision must be reported')

// D. Inline comments are stripped by the importer and the generator.
const commentedRows = parseTransitionTableText('A -> B : go // start now\nB -> A : done # note')
assert.deepEqual(Array.from(commentedRows, (row) => ({ from: row.from, cond: row.cond, to: row.to })), [
  { from: 'A', cond: 'go', to: 'B' }, { from: 'B', cond: 'done', to: 'A' },
])

// E. Condition widths are inferred and undeclared calls become input ports.
const inferred = generateVerilogFromTable({
  moduleName: 'inf', stateVar: 's', clock: 'clk', reset: 'rst_n',
  rows: [{ from: 'A', cond: "x[1] && count == 4'd3", to: 'B' }, { from: 'B', cond: '', to: 'A' }],
})
assert.ok(inferred.code.includes('input  wire [1:0] x'), 'bit-select width not inferred')
assert.ok(inferred.code.includes('input  wire [3:0] count'), 'comparison width not inferred')
const call = generateVerilogFromTable({
  moduleName: 'fn', stateVar: 's', clock: 'clk', reset: 'rst_n',
  rows: [{ from: 'A', cond: 'is_go(x)', to: 'B' }, { from: 'B', cond: '', to: 'A' }],
})
assert.ok(!call.code.includes('is_go(x)'), 'undeclared function call survived in generated RTL')
assert.ok(call.code.includes('input  wire is_go'), 'function call was not replaced by an input')
assert.ok(call.warnings.some((warning) => warning.code === 'warnConditionFunction'))
console.log('review round 2 regressions: OK')
console.log('ALL FEATURE TESTS PASSED (incl. review round 2)')
