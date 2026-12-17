// jsdom interaction tests for the new features: table mode, condition
// numbering and the all-diagrams view.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import vm from 'node:vm'

const nodeRequire = createRequire(import.meta.url)
const { JSDOM, VirtualConsole } = nodeRequire((process.env.DSH_CHECKOUT || '/root/dsh') + '/node_modules/jsdom')
const React = nodeRequire((process.env.DSH_CHECKOUT || '/root/dsh') + '/node_modules/.pnpm/react@18.3.1/node_modules/react')
const ReactDOMClient = nodeRequire((process.env.DSH_CHECKOUT || '/root/dsh') + '/node_modules/.pnpm/react-dom@18.3.1_react@18.3.1/node_modules/react-dom/client')
const ReactDOM = nodeRequire((process.env.DSH_CHECKOUT || '/root/dsh') + '/node_modules/.pnpm/react-dom@18.3.1_react@18.3.1/node_modules/react-dom')
const TestUtils = nodeRequire((process.env.DSH_CHECKOUT || '/root/dsh') + '/node_modules/.pnpm/react-dom@18.3.1_react@18.3.1/node_modules/react-dom/test-utils')
const act = React.act ?? TestUtils.act

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
  virtualConsole: new VirtualConsole(),
})
const win = dom.window
globalThis.window = win
globalThis.document = win.document
Object.defineProperty(globalThis, 'navigator', { value: win.navigator, configurable: true })
for (const name of ['HTMLElement', 'Element', 'Node', 'SVGElement', 'Event', 'MouseEvent', 'KeyboardEvent', 'PointerEvent', 'Blob', 'File', 'getComputedStyle']) {
  globalThis[name] = win[name]
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
let captured = null
win.__ModuleLoader__ = { load(entry) { captured = entry } }
const sandbox = {
  window: win,
  console,
  document: win.document,
  navigator: win.navigator,
  Blob: win.Blob,
  File: win.File,
  URL: win.URL,
  setTimeout: win.setTimeout,
  clearTimeout: win.clearTimeout,
}
vm.runInNewContext(source, sandbox)
const module = captured.factory((spec) => {
  if (spec === 'react') return React
  if (spec === 'react-dom') return ReactDOM
  throw new Error('unexpected require: ' + spec)
})
const registrations = []
module.apply({
  effect(fn) { fn(); return () => {} },
  locale: { register() { return () => {} }, bind() { return key => key } },
  slots: {
    inject(owner, callback) { callback() },
    register(options, Component) { registrations.push({ options, Component }); return () => {} },
  },
})
const Page = registrations.find((entry) => entry.options.name === 'main').Component
const internals = module.__internals
const SAMPLE = internals.sessionState.code
let hit = null
win.document.elementFromPoint = () => hit
const container = win.document.createElement('div')
win.document.body.appendChild(container)
let root = null
const mount = () => {
  root = ReactDOMClient.createRoot(container)
  act(() => { root.render(React.createElement(Page, { t: (key) => key })) })
}
const q = (selector) => container.querySelector(selector)
const qa = (selector) => [...container.querySelectorAll(selector)]
const byText = (selector, label) => qa(selector).find((element) => element.textContent.trim() === label)
const click = (element) => act(() => { element.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true })) })
// The shipped React build in this jsdom environment does not run the native
// input change plugin; Simulate drives the same onChange handlers.
const setInput = (element, value) => {
  act(() => { TestUtils.Simulate.change(element, { target: { value } }) })
}
const setTextarea = (element, value) => {
  act(() => { TestUtils.Simulate.change(element, { target: { value } }) })
}
const setSelect = (element, value) => {
  act(() => { TestUtils.Simulate.change(element, { target: { value } }) })
}
const svgMarkup = () => (q('.vfsm-canvas-inner') === null ? '' : q('.vfsm-canvas-inner').innerHTML)
const allSvgMarkup = () => qa('.vfsm-mini-canvas').map((element) => element.innerHTML).join('\n')
const pointer = (type, element, coords, modifiers) => act(() => {
  element.dispatchEvent(new win.PointerEvent(type, {
    bubbles: true, cancelable: true,
    clientX: coords === undefined ? 10 : coords.x,
    clientY: coords === undefined ? 10 : coords.y,
    pointerId: 1, button: 0,
    shiftKey: modifiers !== undefined && modifiers.shiftKey === true,
  }))
})
const viewTransform = () => {
  const inner = q('.vfsm-canvas-inner')
  const style = inner === null ? '' : inner.style.transform
  const translate = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)/.exec(style)
  const scale = /scale\(([-\d.]+)\)/.exec(style)
  return {
    x: translate === null ? 0 : Number(translate[1]),
    y: translate === null ? 0 : Number(translate[2]),
    scale: scale === null ? 1 : Number(scale[1]),
  }
}
const svgToClient = (point) => {
  const transform = viewTransform()
  return { x: transform.x + point.x * transform.scale, y: transform.y + point.y * transform.scale }
}
const guardGroup = (state, kind) => q('.vfsm-start-guard[data-start-state="' + state + '"]'
  + (kind === undefined ? '' : '[data-start-kind="' + kind + '"]'))
const guardPart = (group, part) => (group === null ? null : group.querySelector('[data-start-part="' + part + '"]'))

// ---------------------------------------------------------------------------
// Table mode
// ---------------------------------------------------------------------------
mount()
click(byText('.vfsm-seg-btn', 'modeTable'))
assert.ok(q('.vfsm-table-editor') !== null, 'table editor did not open')
assert.ok(svgMarkup().includes('data-state="IDLE"'), 'table diagram missing')
const rows = qa('.vfsm-rows .vfsm-row').filter((row) => !row.classList.contains('vfsm-row-head'))
assert.equal(rows.length, 5, 'table should show the transitions of the imported code')
const inputs = rows[0].querySelectorAll('input')
assert.equal(inputs.length, 3)
setInput(inputs[2], 'DONE')
assert.ok(svgMarkup().includes('data-state="DONE"'), 'editing a row did not regenerate the diagram')
assert.ok(q('.vfsm-gen-code') !== null, 'generated Verilog panel should be open by default')
assert.ok(q('.vfsm-gen-code').textContent.includes('DONE'), 'generated Verilog did not pick up the edit')
assert.ok(q('.vfsm-gen-code').textContent.includes('input  wire start'), 'generated Verilog missing inferred condition port')

// add a row and import text
const before = qa('.vfsm-rows .vfsm-row').length
click(byText('.vfsm-row-actions .vfsm-btn', '+ addTransition'))
assert.equal(qa('.vfsm-rows .vfsm-row').length, before + 1, 'add transition did not append a row')
click(byText('.vfsm-row-actions .vfsm-btn', 'importText'))
setTextarea(q('.vfsm-import-text'), 'A -> B : go\nB -> C\nC,ready,B')
click(byText('.vfsm-import .vfsm-btn', 'importAction'))
assert.ok(svgMarkup().includes('data-state="A"'), 'imported state A missing')
assert.ok(svgMarkup().includes('data-state="C"'), 'imported state C missing')

// copy Verilog
let copiedText = null
Object.defineProperty(win.navigator, 'clipboard', {
  value: { writeText: async (value) => { copiedText = value } },
  configurable: true,
})
click(byText('.vfsm-gen-head .vfsm-btn', 'copyVerilog'))
await new Promise((resolve) => win.setTimeout(resolve, 0))
assert.ok(copiedText !== null && copiedText.includes('module fsm_demo'), 'copy did not write the generated Verilog')

// numbering toggle on the table diagram
click(byText('.vfsm-tools .vfsm-btn', 'labelNumber'))
assert.ok(svgMarkup().includes('class="vfsm-legend"'), 'numbering did not add a legend')
assert.ok(svgMarkup().includes('>1</text>'), 'numbering did not number the edges')
click(byText('.vfsm-tools .vfsm-btn', 'labelNumber'))
assert.ok(!svgMarkup().includes('class="vfsm-legend"'), 'legend must disappear when numbering is off')
console.log('table mode interaction: OK')

// ---------------------------------------------------------------------------
// All-diagrams view
// ---------------------------------------------------------------------------
click(byText('.vfsm-seg-btn', 'modeCode'))
setTextarea(q('.vfsm-code'), `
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
`)
assert.equal(qa('.vfsm-tab').length, 2, 'expected one tab per FSM')
const allButton = byText('.vfsm-tools .vfsm-btn', 'viewAll')
assert.ok(allButton !== undefined, 'all-diagrams button missing for multiple FSMs')
click(allButton)
assert.ok(q('.vfsm-all-grid') !== null, 'all-diagrams grid missing')
assert.equal(qa('.vfsm-mini').length, 2, 'expected two mini diagrams')
assert.ok(allSvgMarkup().includes('data-state="A0"') && allSvgMarkup().includes('data-state="B0"'), 'mini diagrams incomplete')
const cardButtons = qa('.vfsm-mini-tools .vfsm-btn')
click(cardButtons.find((button) => button.textContent.trim() === 'fsmView'))
assert.ok(q('.vfsm-canvas-inner') !== null, 'view button did not return to the single diagram')
console.log('all-diagrams interaction: OK')

// ---------------------------------------------------------------------------
// Single-FSM mode hides the all button
// ---------------------------------------------------------------------------
setTextarea(q('.vfsm-code'), `
module only (input clk, rst, go, output reg [1:0] s);
  localparam A0 = 2'd0, A1 = 2'd1;
  reg [1:0] sn;
  always @(posedge clk) if (rst) s <= A0; else s <= sn;
  always @(*) begin case (s) A0: sn = go ? A1 : A0; A1: sn = A0; endcase end
endmodule
`)
assert.equal(byText('.vfsm-tools .vfsm-btn', 'viewAll'), undefined, 'all button must hide for a single FSM')
assert.equal(qa('.vfsm-tab').length, 0, 'no tabs for a single FSM')
console.log('single FSM mode: OK')

// ---------------------------------------------------------------------------
// Clicking one edge switches only that line between text and number
// ---------------------------------------------------------------------------
click(byText('.vfsm-seg-btn', 'modeCode'))
setTextarea(q('.vfsm-code'), SAMPLE)
const toolbarButton = (label) => qa('.vfsm-tools .vfsm-btn').find((button) => button.textContent.trim() === label)
const findStartEdge = () => qa('.vfsm-edge').find((edge) => edge.textContent.includes('start'))
const first = findStartEdge()
assert.ok(first !== undefined, 'sample diagram missing the start edge')
hit = first
const transformBefore = q('.vfsm-canvas-inner').style.transform
pointer('pointerdown', q('.vfsm-canvas'))
pointer('pointerup', q('.vfsm-canvas'))
assert.equal(q('.vfsm-canvas-inner').style.transform, transformBefore,
  'switching one edge must keep the current zoom/pan')
let startEdge = findStartEdge()
assert.ok(startEdge !== undefined)
assert.ok(startEdge.textContent.includes('1'), 'clicking the edge did not switch it to its number')
assert.ok(q('.vfsm-legend') !== null, 'numbered edge should add a legend')
hit = startEdge
pointer('pointerdown', q('.vfsm-canvas'))
pointer('pointerup', q('.vfsm-canvas'))
startEdge = findStartEdge()
assert.ok(startEdge !== undefined && startEdge.textContent.includes('start'), 'second click did not restore the text')
assert.equal(q('.vfsm-legend'), null, 'legend should disappear when no edge is numbered')
// The global switch still works and resets the per-edge override.
const transformBeforeGlobal = q('.vfsm-canvas-inner').style.transform
click(toolbarButton('labelNumber'))
assert.equal(q('.vfsm-canvas-inner').style.transform, transformBeforeGlobal,
  'global label switch must keep the current zoom/pan')
assert.ok(q('.vfsm-legend') !== null, 'global numbering did not switch every edge')
assert.ok(findStartEdge().textContent.includes('1'), 'global numbering did not number the edge')
click(toolbarButton('labelNumber'))
assert.equal(q('.vfsm-legend'), null)
console.log('edge label toggle interaction: OK')

// ---------------------------------------------------------------------------
// Dragging an edge bends its route without changing the zoom; reset restores it
// ---------------------------------------------------------------------------
const dragEdgeGroup = findStartEdge()
const dragLine = () => {
  const group = findStartEdge()
  return group === undefined ? null : group.querySelector('.vfsm-edge-line')
}
assert.ok(dragLine() !== null)
const pathBefore = dragLine().getAttribute('d')
const transformBeforeDrag = q('.vfsm-canvas-inner').style.transform
hit = dragEdgeGroup
pointer('pointerdown', q('.vfsm-canvas'), { x: 60, y: 120 })
pointer('pointermove', q('.vfsm-canvas'), { x: 120, y: 190 })
pointer('pointerup', q('.vfsm-canvas'), { x: 120, y: 190 })
assert.notEqual(dragLine().getAttribute('d'), pathBefore, 'dragging an edge did not move its route')
assert.equal(q('.vfsm-canvas-inner').style.transform, transformBeforeDrag, 'edge drag changed the zoom')
assert.ok(findStartEdge().textContent.includes('start'), 'edge drag must not toggle the label')
click(toolbarButton('resetRoutes'))
assert.equal(dragLine().getAttribute('d'), pathBefore, 'reset edge routes did not restore the path')
console.log('edge route drag interaction: OK')

// ---------------------------------------------------------------------------
// Undo restores only the most recently dragged edge
// ---------------------------------------------------------------------------
const edgeGroups = () => qa('.vfsm-edge')
const edgeLineAt = (index) => {
  const group = edgeGroups()[index]
  return group === undefined ? null : group.querySelector('.vfsm-edge-line')
}
const pathsBeforeUndo = [edgeLineAt(0).getAttribute('d'), edgeLineAt(1).getAttribute('d')]
hit = edgeGroups()[0]
pointer('pointerdown', q('.vfsm-canvas'), { x: 60, y: 60 })
pointer('pointermove', q('.vfsm-canvas'), { x: 120, y: 110 })
pointer('pointerup', q('.vfsm-canvas'), { x: 120, y: 110 })
const pathAfterFirst = edgeLineAt(0).getAttribute('d')
assert.notEqual(pathAfterFirst, pathsBeforeUndo[0])
const secondBeforeUndo = edgeLineAt(1).getAttribute('d')
hit = edgeGroups()[1]
pointer('pointerdown', q('.vfsm-canvas'), { x: 70, y: 70 })
pointer('pointermove', q('.vfsm-canvas'), { x: 30, y: 100 })
pointer('pointerup', q('.vfsm-canvas'), { x: 30, y: 100 })
assert.notEqual(edgeLineAt(1).getAttribute('d'), pathsBeforeUndo[1])
click(toolbarButton('undoRoute'))
assert.equal(edgeLineAt(1).getAttribute('d'), secondBeforeUndo, 'undo did not restore the last edge')
assert.equal(edgeLineAt(0).getAttribute('d'), pathAfterFirst, 'undo restored an older edge as well')
click(toolbarButton('undoRoute'))
assert.equal(edgeLineAt(0).getAttribute('d'), pathsBeforeUndo[0], 'second undo did not restore the first edge')
assert.equal(toolbarButton('undoRoute').disabled, true, 'undo should be disabled after all edits are undone')
console.log('undo last edge interaction: OK')

// ---------------------------------------------------------------------------
// Dragging a state box moves it, and undo restores only the last moved box
// ---------------------------------------------------------------------------
const nodeGroup = (name) => q('[data-state="' + name + '"]')
const nodeRect = (name) => {
  const rect = nodeGroup(name).querySelector('.vfsm-node-rect')
  return {
    x: Number(rect.getAttribute('x')),
    y: Number(rect.getAttribute('y')),
    width: Number(rect.getAttribute('width')),
    height: Number(rect.getAttribute('height')),
  }
}
const idleRectBefore = nodeRect('IDLE')
hit = nodeGroup('IDLE')
pointer('pointerdown', q('.vfsm-canvas'), { x: 50, y: 50 })
pointer('pointermove', q('.vfsm-canvas'), { x: 110, y: 90 })
pointer('pointerup', q('.vfsm-canvas'), { x: 110, y: 90 })
assert.ok(nodeRect('IDLE').x !== idleRectBefore.x || nodeRect('IDLE').y !== idleRectBefore.y,
  'dragging a state box did not move it')
const startRectAfter = nodeRect('START')
hit = nodeGroup('START')
pointer('pointerdown', q('.vfsm-canvas'), { x: 50, y: 50 })
pointer('pointermove', q('.vfsm-canvas'), { x: 30, y: 100 })
pointer('pointerup', q('.vfsm-canvas'), { x: 30, y: 100 })
assert.ok(nodeRect('START').y !== startRectAfter.y, 'dragging the second box did not move it')
click(toolbarButton('undoNode'))
assert.equal(nodeRect('START').y, startRectAfter.y, 'undo did not restore the last box')
assert.ok(nodeRect('IDLE').x !== idleRectBefore.x, 'undo restored an older box as well')
click(toolbarButton('undoNode'))
assert.equal(nodeRect('IDLE').x, idleRectBefore.x, 'second undo did not restore the first box')
assert.equal(nodeRect('IDLE').y, idleRectBefore.y)
console.log('state box drag + undo: OK')

// ---------------------------------------------------------------------------
// Dragging an edge endpoint moves the connection point, which stays on the box
// ---------------------------------------------------------------------------
const pathStartPoint = (path) => {
  const match = /^M([-\d.]+),([-\d.]+)/.exec(path)
  return { x: Number(match[1]), y: Number(match[2]) }
}
const startEdgeGroup = findStartEdge()
const sourceNode = nodeRect('IDLE')
const edgePathBefore = startEdgeGroup.querySelector('.vfsm-edge-line').getAttribute('d')
const startBefore = pathStartPoint(edgePathBefore)
hit = startEdgeGroup
pointer('pointerdown', q('.vfsm-canvas'), { x: startBefore.x, y: startBefore.y })
pointer('pointermove', q('.vfsm-canvas'), { x: sourceNode.x + 8, y: sourceNode.y + sourceNode.height / 2 })
pointer('pointerup', q('.vfsm-canvas'), { x: sourceNode.x + 8, y: sourceNode.y + sourceNode.height / 2 })
const edgePathAfter = findStartEdge().querySelector('.vfsm-edge-line').getAttribute('d')
assert.notEqual(edgePathAfter, edgePathBefore, 'dragging an edge endpoint did not move the connection point')
const startAfter = pathStartPoint(edgePathAfter)
// Label placement can change the automatic origin shift while dragging, so
// compare the endpoint with the box position after the layout settles.
const sourceAfter = nodeRect('IDLE')
const left = sourceAfter.x
const right = sourceAfter.x + sourceAfter.width
const top = sourceAfter.y
const bottom = sourceAfter.y + sourceAfter.height
const onBoundary = Math.min(
  Math.abs(startAfter.x - left), Math.abs(startAfter.x - right),
  Math.abs(startAfter.y - top), Math.abs(startAfter.y - bottom),
)
assert.ok(onBoundary <= 6, 'connection point left the box boundary: ' + JSON.stringify(startAfter))
assert.ok(startAfter.x >= left - 6 && startAfter.x <= right + 6
  && startAfter.y >= top - 6 && startAfter.y <= bottom + 6,
'dragged connection point is outside the box')
console.log('connection point drag: OK')

// ---------------------------------------------------------------------------
// Dragging a label slides it along its edge; reset restores the auto position
// ---------------------------------------------------------------------------
click(toolbarButton('resetRoutes'))
const labelRectAttrs = () => {
  const rect = findStartEdge().querySelector('.vfsm-label-rect')
  return {
    x: Number(rect.getAttribute('x')),
    y: Number(rect.getAttribute('y')),
    width: Number(rect.getAttribute('width')),
    height: Number(rect.getAttribute('height')),
  }
}
const labelBefore = labelRectAttrs()
hit = findStartEdge().querySelector('.vfsm-label-rect')
const labelCenter = { x: labelBefore.x + labelBefore.width / 2, y: labelBefore.y + labelBefore.height / 2 }
pointer('pointerdown', q('.vfsm-canvas'), labelCenter)
pointer('pointermove', q('.vfsm-canvas'), { x: labelCenter.x + 24, y: labelCenter.y + 50 })
pointer('pointerup', q('.vfsm-canvas'), { x: labelCenter.x + 24, y: labelCenter.y + 50 })
const labelAfter = labelRectAttrs()
assert.ok(Math.abs(labelAfter.y - labelBefore.y) > 1 || Math.abs(labelAfter.x - labelBefore.x) > 1,
  'dragging a label did not move it along the edge')
assert.ok(findStartEdge().textContent.includes('start'), 'label drag must not toggle the label style')
assert.equal(toolbarButton('resetRoutes').disabled, false, 'label edits should enable reset')
click(toolbarButton('resetRoutes'))
const labelReset = labelRectAttrs()
assert.ok(Math.abs(labelReset.x - labelBefore.x) < 0.6 && Math.abs(labelReset.y - labelBefore.y) < 0.6,
  'reset did not restore the automatic label position')
console.log('label position drag: OK')

// ---------------------------------------------------------------------------
// Clicking an edge opens the style panel; colour / dash / width apply
// ---------------------------------------------------------------------------
hit = findStartEdge()
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
assert.ok(q('.vfsm-edge-style') !== null, 'clicking an edge did not open the style panel')
const firstSwatch = q('.vfsm-edge-style .vfsm-swatch')
const customColor = firstSwatch.getAttribute('title')
click(firstSwatch)
const styledLineStyle = () => findStartEdge().querySelector('.vfsm-edge-line').getAttribute('style')
assert.ok(styledLineStyle().includes('stroke:' + customColor), 'swatch colour was not applied: ' + styledLineStyle())
const styledLabelFill = findStartEdge().querySelector('.vfsm-label-text').getAttribute('style')
assert.ok(styledLabelFill.includes('fill:' + customColor), 'edge label did not follow the custom colour')
click(byText('.vfsm-edge-style .vfsm-seg-btn', 'edgeDashed'))
assert.ok(styledLineStyle().includes('stroke-dasharray:7 5'), 'dashed style missing: ' + styledLineStyle())
click(byText('.vfsm-edge-style .vfsm-seg-btn', '2'))
assert.ok(styledLineStyle().includes('stroke-width:2'), 'line width missing: ' + styledLineStyle())
// Edge shapes: curve / straight / rounded, demonstrated on the self-loop.
const selfLoopEdge = () => qa('.vfsm-edge').find((edge) => {
  const title = edge.querySelector('title')
  return title !== null && title.textContent.startsWith('START → START')
})
hit = selfLoopEdge()
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
const selfPath = () => selfLoopEdge().querySelector('.vfsm-edge-line').getAttribute('d')
const curvePath = selfPath()
assert.ok(curvePath.includes(' Q'), 'default self-loop should be a curve: ' + curvePath)
click(byText('.vfsm-edge-style .vfsm-seg-btn', 'edgeShapeStraight'))
assert.ok(!selfPath().includes('Q') && selfPath().includes('L'), 'straight shape not applied: ' + selfPath())
click(byText('.vfsm-edge-style .vfsm-seg-btn', 'edgeShapeRounded'))
assert.ok(selfPath().includes('Q') && selfPath().includes('L'), 'rounded shape not applied: ' + selfPath())
click(byText('.vfsm-edge-style .vfsm-seg-btn', 'edgeShapeCurve'))
assert.ok(selfPath().includes(' Q') && !selfPath().includes('L'), 'curve shape not applied: ' + selfPath())
assert.equal(selfPath(), curvePath)
click(byText('.vfsm-edge-style .vfsm-btn', 'edgeStyleClear'))
console.log('edge style panel: OK')

// ---------------------------------------------------------------------------
// Save produces a project file; opening it restores the custom edge style
// ---------------------------------------------------------------------------
const blobText = (blob) => new Promise((resolve, reject) => {
  const reader = new win.FileReader()
  reader.onload = () => resolve(reader.result)
  reader.onerror = () => reject(reader.error)
  reader.readAsText(blob)
})
let savedBlob = null
let capturedDownload = ''
const originalCreate = win.URL.createObjectURL
const originalRevoke = win.URL.revokeObjectURL
const originalAnchorClick = win.HTMLAnchorElement.prototype.click
win.URL.createObjectURL = (blob) => { savedBlob = blob; return 'blob:mock' }
win.URL.revokeObjectURL = () => {}
win.HTMLAnchorElement.prototype.click = function captureDownload() { capturedDownload = this.download }
try {
  // The star-system layout toggle moves the state with the most connections
  // to the center and is stored in the project metadata.
  const startRectAt = () => {
    const rect = nodeGroup('START').querySelector('.vfsm-node-rect')
    return rect.getAttribute('x') + ',' + rect.getAttribute('y')
  }
  const layeredStartRect = startRectAt()
  const starButton = toolbarButton('starLayout')
  assert.ok(starButton !== undefined, 'star layout button missing')
  assert.equal(starButton.getAttribute('aria-pressed'), 'false')
  click(starButton)
  assert.equal(starButton.getAttribute('aria-pressed'), 'true', 'star layout button did not turn on')
  assert.notEqual(startRectAt(), layeredStartRect, 'star layout did not move the state boxes')
  click(byText('.vfsm-actions .vfsm-btn', 'saveProject'))
  assert.ok(savedBlob !== null, 'save did not produce a file')
  assert.ok(capturedDownload.endsWith('.vfsm.json'), 'project file must be a separate .vfsm.json: ' + capturedDownload)
  const projectText = await blobText(savedBlob)
  assert.ok(projectText.trim().startsWith('{'), 'project file must be plain JSON, not Verilog with comments')
  assert.ok(!projectText.includes('@vfsm-project-begin'), 'project file must not embed metadata into Verilog')
  const projectJson = JSON.parse(projectText)
  assert.ok(/module\s+\w+/.test(projectJson.code), 'saved project must carry the Verilog source')
  assert.equal(projectJson.layoutStyle, 'star', 'saved project must remember the star layout')
  assert.equal(projectJson.edgeStyles[Object.keys(projectJson.edgeStyles)[0]].dash, 'dashed')
  const loaded = internals.parseProjectFile(projectText)
  assert.equal(loaded.kind, 'project')
  const fileInput = q('.vfsm-actions input[type="file"]')
  await act(async () => {
    TestUtils.Simulate.change(fileInput, { target: { files: [{ name: 'saved.vfsm.json', text: async () => projectText }] } })
    await new Promise(resolve => win.setTimeout(resolve, 30))
  })
  assert.ok(findStartEdge() !== undefined, 'reopened project lost the diagram')
  assert.ok(styledLineStyle().includes('stroke-dasharray:7 5'),
    'reopened project did not restore the custom style: ' + styledLineStyle())
  assert.equal(toolbarButton('starLayout').getAttribute('aria-pressed'), 'true',
    'reopened project did not restore the star layout')
  // Back to the layered layout for the remaining tests.
  click(toolbarButton('starLayout'))
  assert.equal(toolbarButton('starLayout').getAttribute('aria-pressed'), 'false')
  // Saving the reopened project again keeps a sane project file name.
  click(byText('.vfsm-actions .vfsm-btn', 'saveProject'))
  assert.ok(capturedDownload.endsWith('.vfsm.json') && !capturedDownload.includes('.vfsm.vfsm.json'),
    'project file name got duplicated: ' + capturedDownload)
  // Exporting Verilog stays clean: pure source, no diagram metadata.
  savedBlob = null
  click(byText('.vfsm-actions .vfsm-btn', 'exportVerilog'))
  assert.ok(savedBlob !== null, 'export did not produce a file')
  assert.ok(/\.(v|sv)$/.test(capturedDownload), 'exported design file must be .v/.sv: ' + capturedDownload)
  const exportedText = await blobText(savedBlob)
  assert.ok(!exportedText.includes('@vfsm-project-begin') && !exportedText.includes('"format"'),
    'exported Verilog must not contain project metadata')
  assert.equal(exportedText.trim(), loaded.code.trim())
  console.log('project save/open + separate Verilog export: OK')
} finally {
  win.URL.createObjectURL = originalCreate
  win.URL.revokeObjectURL = originalRevoke
  win.HTMLAnchorElement.prototype.click = originalAnchorClick
}

// ---------------------------------------------------------------------------
// Code and table stay in sync; diagram customizations survive mode switches
// ---------------------------------------------------------------------------
click(byText('.vfsm-seg-btn', 'modeCode'))
setTextarea(q('.vfsm-code'), SAMPLE)
const idStartEdge = () => qa('.vfsm-edge').find((edge) => {
  const title = edge.querySelector('title')
  return title !== null && title.textContent.startsWith('IDLE → START')
})
const idStartStyle = () => idStartEdge().querySelector('.vfsm-edge-line').getAttribute('style')
assert.ok(idStartStyle().includes('stroke-dasharray:7 5'), 'custom style missing before mode switch')
click(byText('.vfsm-seg-btn', 'modeTable'))
const syncedRows = qa('.vfsm-rows .vfsm-row').filter((row) => !row.classList.contains('vfsm-row-head'))
assert.equal(syncedRows.length, 5, 'table did not follow the imported Verilog')
const syncedInputs = syncedRows[0].querySelectorAll('input')
assert.equal(syncedInputs[0].value, 'IDLE')
assert.equal(syncedInputs[1].value, 'start')
assert.equal(syncedInputs[2].value, 'START')
assert.ok(idStartStyle().includes('stroke-dasharray:7 5'),
  'diagram customization disappeared after switching to the table')
setInput(syncedInputs[1], 'begin')
click(byText('.vfsm-seg-btn', 'modeCode'))
assert.ok(q('.vfsm-code').value.includes('if (begin)'), 'table edit did not reach the Verilog code')
assert.ok(idStartStyle().includes('stroke-dasharray:7 5'),
  'diagram customization disappeared after a table edit')
setTextarea(q('.vfsm-code'), q('.vfsm-code').value.replace('if (begin)', 'if (launch)'))
click(byText('.vfsm-seg-btn', 'modeTable'))
const codeEditedRows = qa('.vfsm-rows .vfsm-row').filter((row) => !row.classList.contains('vfsm-row-head'))
assert.equal(codeEditedRows[0].querySelectorAll('input')[1].value, 'launch',
  'code edit did not reach the table')
assert.ok(idStartStyle().includes('stroke-dasharray:7 5'),
  'diagram customization disappeared after editing the code')

// Multi-module file: viewing the table must not rewrite the design, and an
// edited table only replaces the module it came from.
const twoModules = `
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
endmodule`
click(byText('.vfsm-seg-btn', 'modeCode'))
setTextarea(q('.vfsm-code'), twoModules)
click(byText('.vfsm-seg-btn', 'modeTable'))
const multiRows = qa('.vfsm-rows .vfsm-row').filter((row) => !row.classList.contains('vfsm-row-head'))
assert.ok(multiRows.length > 0, 'table missing for multi-module file')
click(byText('.vfsm-seg-btn', 'modeCode'))
assert.equal(q('.vfsm-code').value.trim(), twoModules.trim(),
  'viewing the table without edits must not rewrite the design file')
click(byText('.vfsm-seg-btn', 'modeTable'))
const multiInputs = qa('.vfsm-rows .vfsm-row').filter((row) => !row.classList.contains('vfsm-row-head'))[0].querySelectorAll('input')
setInput(multiInputs[2], 'DONE_TARGET')
click(byText('.vfsm-seg-btn', 'modeCode'))
const mergedCode = q('.vfsm-code').value
assert.ok(mergedCode.includes('module fsm_a') && mergedCode.includes('module fsm_b'),
  'editing the table dropped another module from the file')
assert.ok(mergedCode.includes('DONE_TARGET'), 'table edit missing from the merged design')
console.log('code/table sync: OK')

// ---------------------------------------------------------------------------
// Holding Shift locks a dragged box or edge to the dominant X/Y axis
// ---------------------------------------------------------------------------
click(byText('.vfsm-seg-btn', 'modeCode'))
setTextarea(q('.vfsm-code'), SAMPLE)
click(toolbarButton('resetRoutes'))
hit = nodeGroup('IDLE')
pointer('pointerdown', q('.vfsm-canvas'), { x: 40, y: 40 })
pointer('pointermove', q('.vfsm-canvas'), { x: 100, y: 60 }, { shiftKey: true })
pointer('pointerup', q('.vfsm-canvas'), { x: 100, y: 60 })
const shiftNodeEntry = Object.entries(internals.sessionState.nodeOffsets)
  .find(([key]) => key.endsWith('\u0000IDLE'))
assert.ok(shiftNodeEntry !== undefined, 'shift node drag was not recorded')
assert.ok(shiftNodeEntry[1].y === 0 && shiftNodeEntry[1].x > 0,
  'shift node drag should lock to X: ' + JSON.stringify(shiftNodeEntry[1]))
click(toolbarButton('undoNode'))
hit = findStartEdge()
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointermove', q('.vfsm-canvas'), { x: 90, y: 30 }, { shiftKey: true })
pointer('pointerup', q('.vfsm-canvas'), { x: 90, y: 30 })
const shiftEdgeEntry = Object.entries(internals.sessionState.routeOffsets)
  .find(([key]) => key.endsWith('IDLE\u0000START'))
assert.ok(shiftEdgeEntry !== undefined, 'shift edge drag was not recorded')
assert.ok(shiftEdgeEntry[1].y === 0 && shiftEdgeEntry[1].x > 0,
  'shift edge drag should lock to X: ' + JSON.stringify(shiftEdgeEntry[1]))
click(toolbarButton('undoRoute'))
console.log('shift axis lock: OK')

// ---------------------------------------------------------------------------
// Fullscreen toggle keeps the diagram usable and Escape exits the overlay
// ---------------------------------------------------------------------------
click(toolbarButton('fullscreen'))
let viewPane = q('.vfsm-view')
assert.ok(viewPane.classList.contains('is-fullscreen'), 'fullscreen fallback did not activate')
assert.equal(win.document.body.style.overflow, 'hidden')
act(() => {
  win.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
})
viewPane = q('.vfsm-view')
assert.ok(!viewPane.classList.contains('is-fullscreen'), 'Escape did not leave fullscreen')
assert.equal(win.document.body.style.overflow, '')
console.log('fullscreen interaction: OK')

// ---------------------------------------------------------------------------
// Opening in an independent window moves the panel there; closing brings it back
// ---------------------------------------------------------------------------
const popupDom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/popup' })
const popupDocument = popupDom.window.document
const popupHandlers = {}
const popup = {
  document: popupDocument,
  closed: false,
  focus() {},
  addEventListener(type, handler) { popupHandlers[type] = handler },
  close() { this.closed = true },
}
const originalWindowOpen = win.open
win.open = () => popup
try {
  click(toolbarButton('openInWindow'))
  assert.ok(q('.vfsm-standalone-away') !== null, 'main panel did not show the standalone placeholder')
  assert.ok(popupDocument.querySelector('.vfsm-header') !== null, 'standalone window did not render the panel')
  assert.ok(popupDocument.querySelector('.vfsm-canvas-inner svg') !== null, 'standalone window has no diagram')
  act(() => { if (typeof popupHandlers.beforeunload === 'function') popupHandlers.beforeunload() })
  assert.equal(q('.vfsm-standalone-away'), null, 'main panel did not return after closing the window')
  assert.ok(q('.vfsm-header') !== null, 'main panel content missing after returning')
  console.log('standalone window portal: OK')
} finally {
  win.open = originalWindowOpen
}

// ---------------------------------------------------------------------------
// Diagram editing: add/delete states, edit text, U/C reconnect, Delete edge
// ---------------------------------------------------------------------------
const nodeNamesNow = () => qa('[data-state]').map((element) => element.getAttribute('data-state'))
const edgeByTitle = (prefix) => qa('.vfsm-edge').find((edge) => {
  const title = edge.querySelector('title')
  return title !== null && title.textContent.startsWith(prefix)
})
const clickCanvasKey = (key) => {
  act(() => {
    q('.vfsm-canvas').dispatchEvent(new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  })
}
const selectEdgeByTitle = (prefix) => {
  const group = edgeByTitle(prefix)
  assert.ok(group !== undefined, 'edge not found: ' + prefix)
  hit = group
  pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
  pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
  return group
}
click(byText('.vfsm-seg-btn', 'modeCode'))
setTextarea(q('.vfsm-code'), SAMPLE)
const sampleSelfEdge = edgeByTitle('START → START')
assert.ok(sampleSelfEdge !== undefined)
assert.equal(sampleSelfEdge.querySelector('.vfsm-label-text').textContent, '3',
  'lower-priority fallback should display its table row index (START else = row 3)')
assert.equal(q('.vfsm-table-wrap'), null, 'the state transition table under the diagram must be gone')
assert.equal(byText('.vfsm-tools .vfsm-btn', 'table'), undefined, 'the state-table toggle should be gone')

// Add a state, rename it, then delete it; code/table follow each change.
const baseStateCount = nodeNamesNow().length
click(toolbarButton('addState'))
assert.ok(q('.vfsm-state-input') !== null, 'state editor missing after adding a state')
assert.equal(nodeNamesNow().length, baseStateCount + 1, 'new state box missing')
assert.ok(q('.vfsm-code').value.includes('S0'), 'new state missing from Verilog')
const stateInput = q('.vfsm-state-input')
setInput(stateInput, 'FOO')
act(() => { TestUtils.Simulate.keyDown(stateInput, { key: 'Enter' }) })
assert.ok(q('.vfsm-code').value.includes('FOO'), 'renamed state missing from Verilog')
assert.ok(nodeNamesNow().includes('FOO'), 'renamed state box missing')
click(byText('.vfsm-state-edit .vfsm-btn', 'deleteState'))
assert.ok(!q('.vfsm-code').value.includes('FOO'), 'deleted state still in Verilog')
assert.equal(nodeNamesNow().length, baseStateCount, 'deleted state box still shown')
console.log('diagram state add/rename/delete: OK')

// Deleting a connected state removes its incoming and outgoing transitions.
setTextarea(q('.vfsm-code'), SAMPLE)
hit = q('[data-state="RUN"]')
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
assert.ok(q('.vfsm-state-edit') !== null, 'state editor missing after clicking RUN')
click(byText('.vfsm-state-edit .vfsm-btn', 'deleteState'))
assert.ok(!nodeNamesNow().includes('RUN'), 'connected state was not deleted')
assert.ok(!q('.vfsm-code').value.includes('if (done) state_next = RUN'), 'incoming transition to deleted state remains')
assert.ok(!q('.vfsm-code').value.includes('if (done) state_next = STOP'), 'outgoing transition from deleted state remains')
click(byText('.vfsm-seg-btn', 'modeTable'))
assert.ok(!qa('.vfsm-table-editor .vfsm-row').slice(1).some((row) => [...row.querySelectorAll('input')].some((input) => input.value === 'RUN')),
  'deleted state still appears in the table')
click(byText('.vfsm-seg-btn', 'modeCode'))
console.log('connected state deletion: OK')

// Edit an edge condition; the table follows the diagram.
setTextarea(q('.vfsm-code'), SAMPLE)
selectEdgeByTitle('IDLE → START')
assert.ok(q('.vfsm-edge-input') !== null, 'edge condition editor missing')
assert.ok(q('.vfsm-edges-top .vfsm-edge') !== null, 'selected edge must be painted on the top layer')
const edgeInput = q('.vfsm-edge-input')
setInput(edgeInput, 'go')
act(() => { TestUtils.Simulate.keyDown(edgeInput, { key: 'Enter' }) })
assert.ok(q('.vfsm-code').value.includes('if (go)'), 'edited condition did not reach Verilog')
click(byText('.vfsm-seg-btn', 'modeTable'))
assert.equal(qa('.vfsm-table-editor .vfsm-row').slice(1)[0].querySelectorAll('input')[1].value, 'go',
  'edited condition did not reach the transition table')
click(byText('.vfsm-seg-btn', 'modeCode'))
console.log('diagram edge text edit + table sync: OK')

// U detaches the selected edge; clicking a new target previews it; C connects.
setTextarea(q('.vfsm-code'), SAMPLE)
selectEdgeByTitle('IDLE → START')
clickCanvasKey('u')
assert.ok(q('.vfsm-link-edit') !== null, 'link panel missing after U')
assert.equal(edgeByTitle('IDLE → START'), undefined, 'old edge should be hidden while relinking')
const stopTarget = q('[data-state="STOP"]')
hit = stopTarget
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
assert.ok(q('.vfsm-link-path').textContent.includes('STOP'), 'target state was not picked')
assert.ok(q('.vfsm-preview-line') !== null, 'pending connection preview missing')
clickCanvasKey('c')
assert.equal(q('.vfsm-link-edit'), null, 'link panel did not close after C')
assert.ok(/IDLE:[\s\S]*?if \(start\) state_next = STOP;/.test(q('.vfsm-code').value),
  'reconnected transition missing from Verilog')
assert.equal(edgeByTitle('IDLE → STOP') !== undefined, true, 'reconnected edge missing from the diagram')
console.log('U/C disconnect + reconnect: OK')

// Reconnecting an else branch to a target with conditional branches makes
// those conditions redundant (all unmatched paths now reach the target).
setTextarea(q('.vfsm-code'), SAMPLE)
selectEdgeByTitle('START → START')
clickCanvasKey('u')
hit = q('[data-state="RUN"]')
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
clickCanvasKey('c')
assert.ok(/START: begin\s+state_next = RUN;\s+end/.test(q('.vfsm-code').value),
  'reconnected else branch should make the target transition unconditional: ' + q('.vfsm-code').value.slice(-500))
console.log('else branch reconnect collapse: OK')

// New connection: pick source and target, press C to establish it.
setTextarea(q('.vfsm-code'), SAMPLE)
click(toolbarButton('addLink'))
assert.ok(q('.vfsm-link-edit') !== null, 'new link panel missing')
assert.equal(q('.vfsm-link-edit .vfsm-edge-input'), null, 'condition box must wait for both endpoints')
hit = q('[data-state="IDLE"]')
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
assert.equal(q('.vfsm-link-edit .vfsm-edge-input'), null, 'condition box must wait for the target too')
hit = q('[data-state="STOP"]')
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
assert.ok(q('.vfsm-link-path').textContent.includes('IDLE') && q('.vfsm-link-path').textContent.includes('STOP'))
const newLinkInput = q('.vfsm-link-edit .vfsm-edge-input')
assert.ok(newLinkInput !== null, 'condition box must appear after both endpoints are picked')
assert.equal(win.document.activeElement, newLinkInput, 'condition box should take focus')
assert.ok(q('.vfsm-link-edit .vfsm-hint').textContent.includes('newLinkConditionHint'), 'condition hint missing')
setInput(newLinkInput, 'go')
act(() => { TestUtils.Simulate.keyDown(newLinkInput, { key: 'Enter' }) })
assert.equal(q('.vfsm-link-edit'), null)
assert.ok(/IDLE:[\s\S]*?if \(go\) state_next = STOP;/.test(q('.vfsm-code').value),
  'new conditional connection missing from Verilog')
click(byText('.vfsm-seg-btn', 'modeTable'))
const newRows = qa('.vfsm-table-editor .vfsm-row').slice(1).map((row) => [...row.querySelectorAll('input')].map((input) => input.value))
assert.ok(newRows.some((row) => row[0] === 'IDLE' && row[1] === 'go' && row[2] === 'STOP'),
  'new connection missing from the transition table: ' + JSON.stringify(newRows))
click(byText('.vfsm-seg-btn', 'modeCode'))
console.log('new connection + condition box + table sync: OK')

// Delete an edge from the edge panel.
setTextarea(q('.vfsm-code'), SAMPLE)
selectEdgeByTitle('RUN → STOP')
click(byText('.vfsm-edge-style .vfsm-btn', 'deleteEdge'))
assert.equal(edgeByTitle('RUN → STOP'), undefined, 'deleted edge still shown')
assert.ok(!q('.vfsm-code').value.includes('if (done) state_next = STOP'), 'deleted edge still in Verilog')
click(byText('.vfsm-seg-btn', 'modeTable'))
assert.ok(!qa('.vfsm-table-editor .vfsm-row').slice(1).some((row) => {
  const inputs = [...row.querySelectorAll('input')]
  return inputs[0].value === 'RUN' && inputs[2].value === 'STOP'
}), 'deleted edge still in the table')
click(byText('.vfsm-seg-btn', 'modeCode'))
console.log('diagram edge deletion: OK')

// Switching a multi-segment back edge from rounded to curve regenerates a
// single fresh smooth cubic rather than reusing the rounded segments.
setTextarea(q('.vfsm-code'), SAMPLE)
selectEdgeByTitle('STOP → IDLE')
const backEdgePath = () => edgeByTitle('STOP → IDLE').querySelector('.vfsm-edge-line').getAttribute('d')
click(byText('.vfsm-edge-style .vfsm-seg-btn', 'edgeShapeRounded'))
const roundedBackPath = backEdgePath()
assert.ok(roundedBackPath.includes('L'), 'rounded shape should use straight segments: ' + roundedBackPath)
click(byText('.vfsm-edge-style .vfsm-seg-btn', 'edgeShapeCurve'))
const curveBackPath = backEdgePath()
assert.equal((curveBackPath.match(/C/g) || []).length, 1,
  'curve shape should be one regenerated cubic: ' + curveBackPath)
assert.ok(!curveBackPath.includes('L') && !curveBackPath.includes('Q'), 'curve shape reused old line segments: ' + curveBackPath)
assert.notEqual(curveBackPath, roundedBackPath)
click(byText('.vfsm-edge-style .vfsm-btn', 'edgeStyleClear'))
console.log('back edge rounded→curve regeneration: OK')

// Moving an endpoint rebuilds the line and drops an old manual bend; the
// explicit regenerate button clears a bend without touching the connection point.
setTextarea(q('.vfsm-code'), SAMPLE)
const resetForRoute = toolbarButton('resetRoutes')
if (resetForRoute !== undefined && !resetForRoute.disabled) click(resetForRoute)
selectEdgeByTitle('RUN → STOP')
const runStopPath = () => edgeByTitle('RUN → STOP').querySelector('.vfsm-edge-line').getAttribute('d')
const routeBaseline = runStopPath()
hit = edgeByTitle('RUN → STOP')
pointer('pointerdown', q('.vfsm-canvas'), { x: 60, y: 60 })
pointer('pointermove', q('.vfsm-canvas'), { x: 120, y: 110 })
pointer('pointerup', q('.vfsm-canvas'), { x: 120, y: 110 })
const bentPath = runStopPath()
assert.notEqual(bentPath, routeBaseline, 'route drag did not bend the line')
const runRect = nodeRect('RUN')
const oldStart = pathStartPoint(bentPath)
hit = edgeByTitle('RUN → STOP')
pointer('pointerdown', q('.vfsm-canvas'), { x: oldStart.x, y: oldStart.y })
pointer('pointermove', q('.vfsm-canvas'), { x: runRect.x + runRect.width, y: runRect.y + runRect.height / 2 })
pointer('pointerup', q('.vfsm-canvas'), { x: runRect.x + runRect.width, y: runRect.y + runRect.height / 2 })
const endpointPath = runStopPath()
assert.notEqual(endpointPath, bentPath, 'dragging the endpoint did not regenerate the line')
assert.ok(q('.vfsm-edge-style') !== null, 'edge panel should stay open after the endpoint drag')
click(byText('.vfsm-edge-style .vfsm-btn', 'regenerateEdge'))
assert.equal(runStopPath(), endpointPath, 'regenerate after an endpoint change brought back the old bend')
hit = edgeByTitle('RUN → STOP')
pointer('pointerdown', q('.vfsm-canvas'), { x: 60, y: 60 })
pointer('pointermove', q('.vfsm-canvas'), { x: 130, y: 115 })
pointer('pointerup', q('.vfsm-canvas'), { x: 130, y: 115 })
const bentAgainPath = runStopPath()
assert.notEqual(bentAgainPath, endpointPath, 'second route drag did not bend the line')
click(byText('.vfsm-edge-style .vfsm-btn', 'regenerateEdge'))
assert.equal(runStopPath(), endpointPath, 'regenerate button did not remove the manual bend')
hit = q('.vfsm-canvas')
pointer('pointerdown', q('.vfsm-canvas'), { x: 5, y: 5 })
pointer('pointerup', q('.vfsm-canvas'), { x: 5, y: 5 })
console.log('endpoint route regeneration: OK')

// Only one unconditional else branch may leave a state.
setTextarea(q('.vfsm-code'), SAMPLE)
click(toolbarButton('addLink'))
hit = q('[data-state="IDLE"]')
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
hit = q('[data-state="STOP"]')
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
const emptyLinkInput = q('.vfsm-link-edit .vfsm-edge-input')
assert.ok(emptyLinkInput !== null, 'condition box missing for the first new connection')
act(() => { TestUtils.Simulate.keyDown(emptyLinkInput, { key: 'Enter' }) })
assert.ok(/IDLE:[\s\S]*?else state_next = STOP;/.test(q('.vfsm-code').value), 'precondition: IDLE now has an else branch')
// A new conditional branch is inserted ahead of the existing else branch.
click(toolbarButton('addLink'))
hit = q('[data-state="IDLE"]')
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
hit = q('[data-state="RUN"]')
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
const lateLinkInput = q('.vfsm-link-edit .vfsm-edge-input')
assert.ok(lateLinkInput !== null)
setInput(lateLinkInput, 'late')
act(() => { TestUtils.Simulate.keyDown(lateLinkInput, { key: 'Enter' }) })
assert.ok(/IDLE:[\s\S]*?if \(start\) state_next = START;[\s\S]*?else if \(late\) state_next = RUN;[\s\S]*?else state_next = STOP;/.test(q('.vfsm-code').value),
  'new conditional branch must precede the else: ' + q('.vfsm-code').value.slice(-500))
const conflictBeforeCode = q('.vfsm-code').value
click(toolbarButton('addLink'))
hit = q('[data-state="IDLE"]')
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
hit = q('[data-state="IDLE"]')
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
const conflictInput = q('.vfsm-link-edit .vfsm-edge-input')
assert.ok(conflictInput !== null, 'condition box missing for the conflicting new connection')
act(() => { TestUtils.Simulate.keyDown(conflictInput, { key: 'Enter' }) })
assert.equal(q('.vfsm-code').value, conflictBeforeCode, 'a second else branch must not change the Verilog')
assert.ok(q('.vfsm-edit-note') !== null && q('.vfsm-edit-note').textContent === 'fallbackConflict',
  'second else branch should be rejected with a hint')
assert.ok(q('.vfsm-link-edit') !== null, 'pending connection should stay open for another target')
act(() => { TestUtils.Simulate.keyDown(conflictInput, { key: 'Escape' }) })
assert.equal(q('.vfsm-link-edit'), null, 'Escape did not cancel the pending connection')
// Clearing the only conditional edge must not create a second else branch.
setTextarea(q('.vfsm-code'), SAMPLE)
selectEdgeByTitle('START → RUN')
const conditionalInput = q('.vfsm-edge-input')
setInput(conditionalInput, '')
act(() => { TestUtils.Simulate.blur(conditionalInput) })
assert.ok(q('.vfsm-edit-note') !== null && q('.vfsm-edit-note').textContent === 'fallbackConflict',
  'clearing a conditional branch next to an existing else should be rejected')
assert.ok(q('.vfsm-code').value.includes('if (done)'), 'existing conditional edge was lost')
assert.equal(edgeByTitle('START → RUN') !== undefined, true)
console.log('single else branch guard: OK')

// Long condition text defaults to its table row number and shows the legend.
setTextarea(q('.vfsm-code'), `module long_ui_fsm(input clk, input rst_n, input very_long_condition_alpha, input very_long_condition_beta, output reg [1:0] state);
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
endmodule`)
assert.ok(q('.vfsm-legend') !== null, 'long condition should auto-number and show the legend')
const longUiEdge = edgeByTitle('A → B')
assert.ok(longUiEdge !== undefined)
assert.equal(longUiEdge.querySelector('.vfsm-label-text').textContent, '1', 'long condition should display table row 1')
console.log('auto number for long condition (UI): OK')

// A top-level priority if is shown with the same reset arrow/node styling as
// an asynchronous reset, plus a priority tag in the meta bar.
setTextarea(q('.vfsm-code'), `module guard_ui_fsm(input clk, input rst_n, input a, input start, input done, output reg [1:0] state_current);
  localparam [1:0] IDLE = 2'b00, START = 2'b01, RUN = 2'b10, STOP = 2'b11;
  reg [1:0] state_next;
  always @(posedge clk or negedge rst_n) if (!rst_n) state_current <= IDLE; else state_current <= state_next;
  always @(*) begin
    if (a) state_next = RUN;
    else begin
      case (state_current)
        IDLE: if (start) state_next = START;
        START: begin if (done) state_next = RUN; else state_next = START; end
        RUN: if (done) state_next = STOP;
        STOP: state_next = IDLE;
        default: state_next = IDLE;
      endcase
    end
  end
endmodule`)
assert.ok(q('.vfsm-meta').textContent.includes('priorityLabel'), 'priority reset tag missing')
assert.ok(q('.vfsm-meta').textContent.includes('RUN'), 'priority reset target missing from the meta tag')
assert.equal(qa('.vfsm-start-dot').length, 2, 'async reset and priority guard should both draw start dots')
assert.equal(JSON.stringify(qa('.vfsm-node.is-reset').map((node) => node.getAttribute('data-state')).sort()),
  JSON.stringify(['IDLE', 'RUN']), 'both reset-priority targets need reset styling')
const guardLabelTexts = qa('.vfsm-guard-label-text').map((label) => label.textContent)
assert.ok(guardLabelTexts.includes('!rst_n'), 'reset arrow condition name is not visible: ' + JSON.stringify(guardLabelTexts))
assert.ok(guardLabelTexts.includes('a'), 'priority arrow condition name is not visible: ' + JSON.stringify(guardLabelTexts))
assert.equal(guardLabelTexts.some((text) => text.startsWith('resetTag') || text.startsWith('priorityLabel')), false,
  'reset/set labels should not contain extra type words')
console.log('priority reset guard (UI): OK')
setTextarea(q('.vfsm-code'), SAMPLE)

// ---------------------------------------------------------------------------
// Reset/set arrows are editable: move the async reset, add a priority branch,
// move it by drag and by target select, edit its condition and delete it.
// ---------------------------------------------------------------------------
const clearSelection = () => {
  hit = q('.vfsm-canvas')
  pointer('pointerdown', q('.vfsm-canvas'), { x: 5, y: 5 })
  pointer('pointerup', q('.vfsm-canvas'), { x: 5, y: 5 })
}
const clickGuardArrow = (state, kind) => {
  const selector = '.vfsm-start-guard[data-start-state="' + state + '"]'
    + (kind === undefined ? '' : '[data-start-kind="' + kind + '"]')
  const group = q(selector)
  assert.ok(group !== null, 'reset/set arrow not found: ' + selector)
  hit = group
  pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
  pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
  return group
}
const resetUi = toolbarButton('resetRoutes')
if (resetUi !== undefined && !resetUi.disabled) click(resetUi)
clearSelection()
// Move the async reset arrow by choosing another target state.
clickGuardArrow('IDLE', 'reset')
assert.ok(q('.vfsm-guard-edit') !== null, 'clicking the reset arrow did not open its editor')
assert.equal(q('.vfsm-guard-target').value, 'IDLE')
setSelect(q('.vfsm-guard-target'), 'RUN')
assert.ok(q('.vfsm-start-guard[data-start-state="RUN"][data-start-kind="reset"]') !== null, 'reset arrow did not move to RUN')
assert.ok(q('[data-state="RUN"]').classList.contains('is-reset'), 'moved reset state should get reset styling')
assert.equal(q('[data-state="IDLE"]').classList.contains('is-reset'), false, 'old reset state should lose reset styling')
assert.ok(/if \(!rst_n\) begin\s+state_current <= RUN;/.test(q('.vfsm-code').value.slice(q('.vfsm-code').value.indexOf('always @(posedge clk'))),
  'generated reset branch should target the moved state')
assert.equal(q('.vfsm-guard-target').value, 'RUN', 'reset editor should show the new target')
setSelect(q('.vfsm-guard-target'), 'IDLE')
assert.ok(q('.vfsm-start-guard[data-start-state="IDLE"][data-start-kind="reset"]') !== null, 'reset arrow did not move back')
clearSelection()

// The reset line itself now behaves like a normal edge: drag its attachment
// point around the target box, bend the shaft, and move the start anchor.
const resetGroup = () => guardGroup('IDLE', 'reset')
const resetNode = () => nodeRect('IDLE')
let endHit = guardPart(resetGroup(), 'end')
assert.ok(endHit !== null, 'reset arrow has no draggable target connection point')
const idleForEnd = resetNode()
hit = endHit
pointer('pointerdown', q('.vfsm-canvas'), svgToClient({
  x: Number(endHit.getAttribute('cx')),
  y: Number(endHit.getAttribute('cy')),
}))
pointer('pointermove', q('.vfsm-canvas'), svgToClient({
  x: idleForEnd.x + idleForEnd.width,
  y: idleForEnd.y + idleForEnd.height / 2,
}))
pointer('pointerup', q('.vfsm-canvas'), svgToClient({
  x: idleForEnd.x + idleForEnd.width,
  y: idleForEnd.y + idleForEnd.height / 2,
}))
const idleAfterEnd = resetNode()
const endAfter = guardPart(resetGroup(), 'end')
assert.ok(Math.abs(Number(endAfter.getAttribute('cx')) - (idleAfterEnd.x + idleAfterEnd.width + 5)) < 2,
  'target connection point did not move to the right side of the box: ' + endAfter.getAttribute('cx'))
assert.ok(Math.abs(Number(endAfter.getAttribute('cy')) - (idleAfterEnd.y + idleAfterEnd.height / 2)) < 2,
  'target connection point is not vertically centered on the right side')
// Bend the shaft; it becomes a smooth curve through the dragged midpoint.
let layoutScale = viewTransform().scale
hit = guardPart(resetGroup(), 'line')
pointer('pointerdown', q('.vfsm-canvas'), { x: 100, y: 100 })
pointer('pointermove', q('.vfsm-canvas'), { x: 100 + 20 * layoutScale, y: 100 + 10 * layoutScale })
pointer('pointerup', q('.vfsm-canvas'), { x: 100 + 20 * layoutScale, y: 100 + 10 * layoutScale })
assert.ok(guardPart(resetGroup(), 'line').getAttribute('d').includes('Q'), 'dragging the line did not bend it')
// Move the start dot.
const guardStartBefore = guardPart(resetGroup(), 'start')
const guardStartBeforeX = Number(guardStartBefore.getAttribute('cx'))
const guardStartBeforeY = Number(guardStartBefore.getAttribute('cy'))
const guardStartClient = svgToClient({ x: guardStartBeforeX, y: guardStartBeforeY })
layoutScale = viewTransform().scale
hit = guardStartBefore
pointer('pointerdown', q('.vfsm-canvas'), guardStartClient)
pointer('pointermove', q('.vfsm-canvas'), { x: guardStartClient.x + 30 * layoutScale, y: guardStartClient.y + 12 * layoutScale })
pointer('pointerup', q('.vfsm-canvas'), { x: guardStartClient.x + 30 * layoutScale, y: guardStartClient.y + 12 * layoutScale })
const resetLayoutKey = () => Object.keys(internals.sessionState.guardLayouts).find(key => key.endsWith('\u0000reset'))
const resetStartOffset = () => {
  const key = resetLayoutKey()
  return key === undefined ? null : (internals.sessionState.guardLayouts[key].startOffset || null)
}
const endIsOnRight = () => {
  const target = resetNode()
  const endPart = guardPart(resetGroup(), 'end')
  return Math.abs(Number(endPart.getAttribute('cx')) - (target.x + target.width + 5)) < 2
    && Math.abs(Number(endPart.getAttribute('cy')) - (target.y + target.height / 2)) < 2
}
const startOffsetAfterDrag = resetStartOffset()
assert.ok(startOffsetAfterDrag !== null
  && Math.abs(startOffsetAfterDrag.x - 30) < 1
  && Math.abs(startOffsetAfterDrag.y - 12) < 1,
  'dragging the start dot did not record its start offset: ' + JSON.stringify(startOffsetAfterDrag))
// Each geometry edit is undoable with the existing undo route control.
click(toolbarButton('undoRoute'))
assert.equal(resetStartOffset(), null, 'undo did not restore the start dot')
assert.ok(guardPart(resetGroup(), 'line').getAttribute('d').includes('Q'), 'undo removed the shaft bend too early')
assert.equal(endIsOnRight(), true, 'undo removed the target connection point too early')
click(toolbarButton('undoRoute'))
assert.equal(guardPart(resetGroup(), 'line').getAttribute('d').includes('Q'), false, 'undo did not restore the straight shaft')
assert.equal(endIsOnRight(), true, 'undo removed the target connection point too early')
click(toolbarButton('undoRoute'))
const endRestored = guardPart(resetGroup(), 'end')
const idleRestored = resetNode()
assert.ok(Math.abs(Number(endRestored.getAttribute('cx')) - (idleRestored.x + idleRestored.width / 2)) < 2,
  'undo did not restore the top connection point')
assert.ok(Math.abs(Number(endRestored.getAttribute('cy')) - (idleRestored.y - 3)) < 2)
assert.equal(toolbarButton('undoRoute').disabled, true, 'all reset arrow geometry edits should be undone')
clearSelection()

// Add a new priority branch by picking a target state, entering a condition
// and pressing Add.
click(toolbarButton('addPriorityReset'))
assert.ok(q('.vfsm-link-edit.vfsm-guard-pending') !== null, 'add reset/set did not open the target picker')
hit = q('[data-state="RUN"]')
pointer('pointerdown', q('.vfsm-canvas'), { x: 10, y: 10 })
pointer('pointerup', q('.vfsm-canvas'), { x: 10, y: 10 })
assert.ok(q('.vfsm-link-edit .vfsm-guard-input') !== null, 'condition box did not open after picking the target')
setInput(q('.vfsm-link-edit .vfsm-guard-input'), 'set')
click(byText('.vfsm-link-edit .vfsm-btn', 'addPriorityReset'))
assert.equal(q('.vfsm-link-edit'), null, 'add reset/set should close after adding')
assert.ok(q('.vfsm-start-guard[data-start-state="RUN"][data-start-kind="priority"]') !== null, 'new priority arrow missing')
assert.ok(q('.vfsm-meta').textContent.includes('set'), 'priority tag should show the new condition')
assert.ok(q('.vfsm-code').value.includes('if (set) state_next = RUN;'), 'generated Verilog missing the new priority branch')
assert.ok(qa('.vfsm-guard-label-text').map((label) => label.textContent).includes('set'),
  'new priority arrow condition name is not visible')
assert.equal(qa('.vfsm-start-guard').length, 2, 'reset and priority arrows should both exist')
assert.ok(q('.vfsm-guard-edit') !== null, 'newly added guard should be selected')
// The priority arrow shares the same connection/shaft editing behavior.
layoutScale = viewTransform().scale
hit = guardPart(guardGroup('RUN', 'priority'), 'line')
pointer('pointerdown', q('.vfsm-canvas'), { x: 100, y: 100 })
pointer('pointermove', q('.vfsm-canvas'), { x: 100 + 20 * layoutScale, y: 100 + 10 * layoutScale })
pointer('pointerup', q('.vfsm-canvas'), { x: 100 + 20 * layoutScale, y: 100 + 10 * layoutScale })
assert.ok(guardPart(guardGroup('RUN', 'priority'), 'line').getAttribute('d').includes('Q'), 'priority arrow line did not bend')

// Move the priority guard with the target-state select.
setSelect(q('.vfsm-guard-edit .vfsm-guard-target'), 'STOP')
assert.ok(q('.vfsm-start-guard[data-start-state="STOP"][data-start-kind="priority"]') !== null, 'target select did not move the guard')
assert.equal(q('.vfsm-start-guard[data-start-state="RUN"][data-start-kind="priority"]'), null)
assert.ok(q('.vfsm-code').value.includes('if (set) state_next = STOP;'), 'generated guard target was not updated')
assert.ok(guardPart(guardGroup('STOP', 'priority'), 'line').getAttribute('d').includes('Q'),
  'moving the guard target should keep its custom line geometry')
// Edit the condition.
setInput(q('.vfsm-guard-edit .vfsm-guard-input'), 'force_run')
click(byText('.vfsm-guard-edit .vfsm-btn', 'applyCondition'))
assert.ok(q('.vfsm-code').value.includes('if (force_run) state_next = STOP;'), 'condition edit was not written to Verilog')
assert.ok(q('.vfsm-meta').textContent.includes('force_run'), 'condition edit did not refresh the priority tag')
// Delete the priority guard (the hardware reset arrow stays).
click(byText('.vfsm-guard-edit .vfsm-btn', 'priorityDelete'))
assert.equal(q('.vfsm-start-guard[data-start-kind="priority"]'), null, 'priority guard was not deleted')
assert.equal(qa('.vfsm-start-guard').length, 1, 'hardware reset arrow should remain')
assert.equal(q('.vfsm-code').value.includes('if (force_run)'), false, 'deleted guard lingers in generated Verilog')
assert.equal(q('.vfsm-meta').textContent.includes('priorityLabel'), false, 'deleted guard lingers in the meta bar')
assert.equal(Object.keys(internals.sessionState.guardLayouts).filter(key => key.includes('\u0000p')).length, 0,
  'deleted priority guard left stale line geometry metadata')
console.log('editable reset/set arrows: OK')

// ---------------------------------------------------------------------------
// One-click all-edge shape change re-layouts and re-routes the whole file.
// ---------------------------------------------------------------------------
setTextarea(q('.vfsm-code'), SAMPLE)
const resetBeforeShapes = toolbarButton('resetRoutes')
if (resetBeforeShapes !== undefined && !resetBeforeShapes.disabled) click(resetBeforeShapes)
clearSelection()
const runBeforeShapes = nodeRect('RUN')
// Manual box + route edits should both be wiped by the global shape change.
hit = nodeGroup('RUN')
pointer('pointerdown', q('.vfsm-canvas'), { x: 50, y: 50 })
pointer('pointermove', q('.vfsm-canvas'), { x: 110, y: 90 })
pointer('pointerup', q('.vfsm-canvas'), { x: 110, y: 90 })
assert.ok(nodeRect('RUN').x !== runBeforeShapes.x || nodeRect('RUN').y !== runBeforeShapes.y,
  'box drag did not create a manual position to clear')
hit = edgeByTitle('IDLE → START')
pointer('pointerdown', q('.vfsm-canvas'), { x: 60, y: 60 })
pointer('pointermove', q('.vfsm-canvas'), { x: 130, y: 115 })
pointer('pointerup', q('.vfsm-canvas'), { x: 130, y: 115 })
assert.equal(toolbarButton('resetRoutes').disabled, false, 'route drag should enable reset')
// A manual reset-arrow bend should also be wiped by the global re-layout.
layoutScale = viewTransform().scale
hit = guardPart(guardGroup('IDLE', 'reset'), 'line')
pointer('pointerdown', q('.vfsm-canvas'), { x: 100, y: 100 })
pointer('pointermove', q('.vfsm-canvas'), { x: 100 + 20 * layoutScale, y: 100 + 10 * layoutScale })
pointer('pointerup', q('.vfsm-canvas'), { x: 100 + 20 * layoutScale, y: 100 + 10 * layoutScale })
assert.ok(guardPart(guardGroup('IDLE', 'reset'), 'line').getAttribute('d').includes('Q'),
  'reset arrow line drag did not bend before the global shape change')
setSelect(q('.vfsm-all-shapes-select'), 'curve')
assert.equal(q('.vfsm-all-shapes-select').value, 'curve')
assert.equal(nodeRect('RUN').x, runBeforeShapes.x, 'global shape change should restore automatic node layout (x)')
assert.equal(nodeRect('RUN').y, runBeforeShapes.y, 'global shape change should restore automatic node layout (y)')
assert.equal(toolbarButton('resetRoutes').disabled, true, 'global shape change should clear route/connection/label edits')
assert.equal(toolbarButton('undoNode').disabled, true, 'global shape change should clear box undo history')
assert.equal(toolbarButton('undoRoute').disabled, true, 'global shape change should clear route undo history')
assert.equal(Object.keys(internals.sessionState.guardLayouts).length, 0,
  'global shape change should clear custom reset/set arrow geometry')
assert.equal(guardPart(guardGroup('IDLE', 'reset'), 'line').getAttribute('d').includes('Q'), false,
  'global shape change should restore the straight reset arrow line')
const curveEdges = qa('.vfsm-edge-line').map((path) => path.getAttribute('d'))
assert.ok(curveEdges.length > 0)
for (const path of curveEdges) {
  assert.ok(path.includes('C') || path.includes('Q'), 'all-curve shape left a non-curved edge: ' + path)
  assert.equal(path.includes('L'), false, 'all-curve shape left straight segments: ' + path)
}
// Selecting auto again removes the per-edge shape overrides.
setSelect(q('.vfsm-all-shapes-select'), 'auto')
assert.equal(q('.vfsm-all-shapes-select').value, 'auto')
console.log('all edge shapes + full re-layout: OK')

// ---------------------------------------------------------------------------
// Generated Verilog round trip from the imported table
// ---------------------------------------------------------------------------
const tableModel = internals.createDefaultTable()
const generated = internals.generateVerilogFromTable(tableModel)
assert.ok(generated.code.includes('input  wire start'))
console.log('ALL DOM FEATURE TESTS PASSED')
